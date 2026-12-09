/**
 * @file Layer.js
 * @description Business layer: one instance per `definition.id`.
 *
 * `Layer` owns the whole business state of a layer — its (normalized)
 * definition, data provider and data, filters, current time, style
 * overrides, visibility — and draws it through exactly one `LayerAdapter`,
 * the one of its renderer (`definition.renderer`, else the default renderer
 * of its type, see `LayerRegistry.resolveRenderer()`).
 *
 * The adapter is a pure renderer: every state change goes through `Layer`,
 * which forwards it, and the state set before the adapter is ready is pushed
 * to it right after its initialization.
 */

import { INTERNAL_EVENTS } from './InternalEvents.js'
import { buildLayerLegend } from '../legend/index.js'
import { resolveValueTransform, transformGeoJSON } from '../data/transform.js'
import { mergeStyleLayers, readStyleModel, validateStyleLayers, globalStateRefs } from '../style/model.js'
import { normalizeFilter, LayerDefinitionError } from './definition.js'

/**
 * Read-only context shared by every layer of a `LayerManager`.
 * @typedef {Object} LayerContext
 * @property {import('maplibre-gl').Map} map
 * @property {() => Date | null} getTime - engine global time
 * @property {() => Object} getAppDefaultStyle - application default style
 * @property {(name: string) => Object} getService - shared per-map service contributed by a plugin
 *   (e.g. `'threejs'`, `'deckgl'`), created on first access
 * @property {() => Object} [getGlobalState] - the values of the map's global state
 *   (`['global-state', name]`), the live object (not a copy)
 * @property {(layerId: string) => string | undefined} getBeforeId - MapLibre style layer the
 *   given layer's style layers must be inserted before, to respect the business layer order
 * @property {import('../data/transform.js').ValueTransformFactory} [transformValues] - the application's
 *   transformation of the data values (see `./transform.js`)
 */

/** Global state of a layer outside an engine (no `getGlobalState` in its context) */
const NO_GLOBAL_STATE = Object.freeze({})

export class Layer {
  /** @type {Object} normalized definition, see `../definition.js` */
  _definition

  /** @type {LayerContext} */
  _context

  /** @type {import('./LayerRegistry.js').LayerTypeDescriptor} */
  _type

  /** @type {string} name of the renderer drawing the layer */
  _renderer

  /** @type {import('../renderers/LayerAdapter.js').LayerAdapter} */
  _adapter

  /** @type {Promise<void> | null} resolved once the adapter is initialized AND synchronized */
  _adapterReady = null

  /** @type {Object | undefined} */
  _provider

  /** @type {Object | null} connection (`HttpClient`) of the layer's service, if any */
  _client = null

  _visible = true

  // ── Business state ─────────────────────────────────────────────────────────

  /** @type {Object | null} current data (inline `source.data` or last provider response) */
  _data = null

  /** @type {Object} provider options accumulated across `loadData()` calls (e.g. `level`) */
  _dataOptions = {}

  /** @type {boolean} whether the provider data still has to be (re)loaded, e.g. skipped while hidden */
  _dataStale = false

  /** @type {number} id of the latest provider request, older responses are discarded */
  _dataRequest = 0

  /** @type {Date | null} time last applied to this layer (falls back to the engine global time) */
  _time = null

  /** @type {Map<string, { id: string, name?: string, active: boolean, expression: Array, style?: Object }>} */
  _filters = new Map()

  /** @type {Object | null} style override applied to the whole layer */
  _style = null

  /** @type {Map<string, Object>} style overrides applied to one filter */
  _filterStyles = new Map()

  _destroyed = false

  /** @type {boolean} whether clicks on the layer's features are reported */
  _clickable = false

  /**
   * @param {Object} definition - normalized business layer definition
   * @param {LayerContext} context
   * @param {{ type: import('./LayerRegistry.js').LayerTypeDescriptor, renderer: { name: string, create: Function },
   *   provider?: Object, client?: Object | null }} options
   */
  constructor (definition, context, { type, renderer, provider, client = null }) {
    this._definition = definition
    this._context = context
    this._type = type
    this._provider = provider
    this._client = client
    this._visible = definition.visible
    this._clickable = definition.interaction.clickable

    if (this._fetchesData()) this._dataStale = true
    else if (type.data === 'dataset') this._data = this._transformData(definition.source.data ?? null)

    for (const filter of definition.filters) this._filters.set(filter.id, { ...filter })

    this._renderer = renderer.name
    this._adapter = renderer.create(this)
  }

  // ── Accessors ─────────────────────────────────────────────────────────────

  get id () { return this._definition.id }

  /** @returns {Object} the normalized business layer definition (frozen) */
  get definition () { return this._definition }

  /** @returns {import('maplibre-gl').Map} */
  get map () { return this._context.map }

  /** @returns {LayerContext} */
  get context () { return this._context }

  /** @returns {string} name of the renderer drawing the layer (e.g. `'maplibre'`) */
  get renderer () { return this._renderer }

  /** @returns {Object | undefined} the data provider */
  get provider () { return this._provider }

  /**
   * @returns {Object | null} the connection (`HttpClient`) authenticating the
   *   requests of this layer's service — for adapters whose rendering library
   *   fetches data itself (e.g. deck.gl loaders)
   */
  get client () { return this._client }

  /** @returns {Object | null} */
  getData () { return this._data }

  /** @returns {Date | null} time applied to this layer, or else the engine global time */
  getTime () {
    return this._time ?? this._context.getTime?.() ?? null
  }

  isVisible () { return this._visible }

  /** @returns {boolean} whether clicks on this layer's features are reported */
  isClickable () { return this._clickable }

  /** @param {boolean} clickable */
  setClickable (clickable) { this._clickable = !!clickable }

  /** @returns {import('../renderers/LayerAdapter.js').LayerAdapter} */
  getAdapter () { return this._adapter }

  /** @returns {boolean} whether the layer's features can currently be picked */
  isPickable () {
    return this._clickable && this._visible && this._adapter.isInitialized()
  }

  /** @returns {{ id: string, name?: string, active: boolean, expression: Array, style?: Object }[]} the current filters, in order */
  getFilters () { return Array.from(this._filters.values()) }

  /** @param {string} filterId */
  isFilterActive (filterId) {
    return this._filters.get(filterId)?.active !== false
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  /**
   * Initializes the adapter, then loads the provider data — if the layer is
   * visible, otherwise both happen when it is first shown.
   * @returns {Promise<void>}
   */
  initialize () {
    return this._refresh()
  }

  /**
   * Releases the adapter's resources. Called by `LayerManager.remove()`.
   */
  destroy () {
    this._destroyed = true
    this._dataRequest++ // discard any in-flight provider response
    if (this._adapter.isInitialized()) this._adapter.destroy()
  }

  // ── Visibility ─────────────────────────────────────────────────────────────

  /**
   * @param {boolean} visible
   * @returns {Promise<void>}
   */
  setVisible (visible) {
    this._visible = !!visible
    return this._refresh()
  }

  // ── Ordering ───────────────────────────────────────────────────────────────

  /** @returns {string | undefined} see `LayerContext.getBeforeId()` */
  getBeforeId () {
    return this._context.getBeforeId?.(this.id)
  }

  /** @returns {string[]} MapLibre style layers currently drawing this layer */
  getStyleLayerIds () {
    return this._adapter.isInitialized() ? this._adapter.getStyleLayerIds() : []
  }

  /**
   * Moves the layer's rendering right before a MapLibre style layer (on top if undefined).
   * @param {string | undefined} beforeId
   */
  moveBefore (beforeId) {
    if (this._adapter.isInitialized()) this._adapter.moveBefore(beforeId)
  }

  // ── Data ───────────────────────────────────────────────────────────────────

  /**
   * Fetches the dataset from the provider and pushes it to the adapter.
   * Options are merged with the ones of previous calls, so e.g. a `level` set
   * by `setLevel()` is kept by a later time change. Skipped (and marked stale)
   * while the layer is hidden, unless `force` is set.
   * @param {Object} [options] - provider options (e.g. `{ level }`)
   * @param {{ force?: boolean }} [flags]
   * @returns {Promise<void>}
   */
  async loadData (options = {}, { force = false } = {}) {
    if (!this._fetchesData()) return
    const { time, ...persistentOptions } = options ?? {}
    this._dataOptions = { ...this._dataOptions, ...persistentOptions }

    if (!force && !this._visible) {
      this._dataStale = true
      return
    }

    const request = ++this._dataRequest
    const query = { ...this._dataOptions, time: time ?? this.getTime() ?? new Date() }
    if (this._type.datasetFormat) query.format = this._type.datasetFormat
    const data = await this._provider.get(query)
    if (request !== this._dataRequest || this._destroyed) return // superseded by a newer request

    this._data = this._transformData(data)
    this._dataStale = false
    if (this._adapter.isInitialized()) this._adapter.setData(this._data)
    this.map.fire(INTERNAL_EVENTS.LAYER_DATA_UPDATED, { layerId: this.id })
  }

  // ── Time ──────────────────────────────────────────────────────────────────

  /** @returns {boolean} */
  isTemporal () {
    return this._definition.time !== null
  }

  /**
   * @returns {'reload' | 'filter' | 'renderer'} how a time change is applied:
   * - `'reload'`: the provider is queried again for the new time (`loadData()`)
   * - `'filter'`: the data is already loaded, the adapter filters it client-side (`refreshFilters()`)
   * - `'renderer'`: the adapter requests the data of the new time itself (`LayerAdapter.setTime()`)
   */
  getTemporalStrategy () {
    if (this._definition.time?.strategy) return this._definition.time.strategy
    const strategy = this._type.temporalStrategy
    if (typeof strategy === 'function') return strategy(this._definition, this._provider)
    return strategy ?? 'filter'
  }

  /**
   * @returns {Array | null} MapLibre expression selecting the features of the
   *   current temporal window, for the `'filter'` temporal strategy
   *   (`definition.time = { field, step }`), `null` otherwise.
   */
  getTemporalFilter () {
    const temporal = this._definition.time
    const time = this.getTime()
    if (!time || !temporal?.field || this.getTemporalStrategy() !== 'filter') return null
    const timeMs = time.getTime()
    return [
      'all',
      ['>=', ['get', temporal.field], timeMs],
      ['<', ['get', temporal.field], timeMs + (temporal.step ?? 0)]
    ]
  }

  /**
   * @param {Date} time
   * @returns {Promise<void>}
   */
  async setTime (time) {
    this._time = time
    if (!this.isTemporal()) return

    switch (this.getTemporalStrategy()) {
      case 'reload':
        await this.loadData()
        break
      case 'filter':
        if (this._adapter.isInitialized()) this._adapter.refreshFilters()
        break
      case 'renderer':
        if (this._adapter.isInitialized()) await this._adapter.setTime(time)
        break
    }
  }

  // ── Filters & style ────────────────────────────────────────────────────────

  /**
   * @param {string} filterId
   * @param {boolean} active
   */
  setFilterActive (filterId, active) {
    const filter = this._filters.get(filterId)
    if (!filter) {
      console.warn(`[Layer] Filter "${filterId}" not found on layer "${this.id}".`)
      return
    }
    filter.active = !!active
    if (this._adapter.isInitialized()) this._adapter.refreshFilters()
  }

  /**
   * Adds a business filter, drawn with the layer style merged with its own.
   * @param {{ id: string, name?: string, expression: Array, active?: boolean, style?: Object[] }} filter
   * @param {{ position?: number }} [options] - index among the filters (default: last). The
   *   order matters: the filters are drawn in order, and a renderer drawing each feature
   *   once (Three.js) uses the first active filter it matches
   * @returns {Promise<void>} resolved once the rendering is updated
   * @throws {LayerDefinitionError} if the filter is invalid or its id already used
   */
  addFilter (filter, { position } = {}) {
    const normalized = this._checkFilter(filter)
    if (this._filters.has(normalized.id)) {
      throw new LayerDefinitionError(this.id, [`duplicate filter id "${normalized.id}"`])
    }
    const filters = this.getFilters()
    const index = Number.isInteger(position) ? Math.max(0, Math.min(position, filters.length)) : filters.length
    filters.splice(index, 0, normalized)
    this._filters = new Map(filters.map(item => [item.id, item]))
    return this._filtersChanged()
  }

  /**
   * Removes a business filter, and the style applied to it. Without filters
   * left, every feature is drawn with the layer style.
   * @param {string} filterId
   * @returns {Promise<void>} resolved once the rendering is updated
   */
  removeFilter (filterId) {
    if (!this._filters.has(filterId)) {
      console.warn(`[Layer] Filter "${filterId}" not found on layer "${this.id}".`)
      return Promise.resolve()
    }
    this._filters.delete(filterId)
    this._filterStyles.delete(filterId)
    return this._filtersChanged()
  }

  /**
   * Changes a business filter, keeping its place.
   * @param {string} filterId
   * @param {{ name?: string, expression?: Array, active?: boolean, style?: Object[] }} changes - `style`:
   *   the filter's own style (a style applied with `applyStyle()` keeps priority until `resetStyle()`)
   * @returns {Promise<void>} resolved once the rendering is updated
   * @throws {Error} if the filter doesn't exist
   * @throws {LayerDefinitionError} if the changed filter is invalid
   */
  updateFilter (filterId, changes = {}) {
    const current = this._filters.get(filterId)
    if (!current) throw new Error(`[Layer] Filter "${filterId}" not found on layer "${this.id}".`)
    if (changes !== null && typeof changes === 'object' && 'id' in changes && changes.id !== filterId) {
      throw new LayerDefinitionError(this.id, ['the id of a filter can\'t be changed (remove it and add a new one)'])
    }
    const normalized = this._checkFilter({ ...current, ...changes })
    this._filters.set(filterId, normalized)
    return this._filtersChanged()
  }

  /**
   * @param {Object} filter
   * @returns {Object} the normalized filter
   * @throws {LayerDefinitionError}
   */
  _checkFilter (filter) {
    const problems = []
    const normalized = normalizeFilter(filter, { styleTypes: this._type.styleTypes, problems })
    if (problems.length > 0) throw new LayerDefinitionError(this.id, problems)
    return normalized
  }

  /**
   * The filters changed: the renderer redraws the layer (as for a new style,
   * the MapLibre layers of each filter are rebuilt from `getFilters()`).
   * @returns {Promise<void>}
   */
  _filtersChanged () {
    return this._restyleAdapter(this.getStyle(), null)
  }

  /**
   * @param {string} [filterId]
   * @returns {Object[] | undefined} the style (MapLibre style layers) of the layer —
   *   `applyStyle()` override, else the definition's — or of one of its filters
   */
  getStyle (filterId = null) {
    if (filterId) return this._filterStyles.get(filterId) ?? this._filters.get(filterId)?.style
    return this._style ?? this._definition.style
  }

  /**
   * The style layers drawing the layer (see `./style/model.js`): its style,
   * else the application default style (layer types drawing features), else
   * its type's default; for the features of a filter, the filter style is
   * merged over it, by layer type.
   * @param {string} [filterId]
   * @returns {Object[]} (shared: not to be modified)
   */
  getStyleLayers (filterId = null) {
    const own = this.getStyle()
    const defaults = this._type.defaultStyle
    const appDefault = defaults === undefined || !this._type.styleTypes?.includes('circle') ? undefined : this._context.getAppDefaultStyle?.()
    const base = own ?? (appDefault?.length ? appDefault : undefined) ?? defaults ?? []
    const filterStyle = filterId ? this.getStyle(filterId) : undefined
    if (!filterStyle) return base
    // One merged list per (base, filter style) pair
    this._mergedStyles ??= new WeakMap()
    let byFilter = this._mergedStyles.get(base)
    if (!byFilter) this._mergedStyles.set(base, (byFilter = new WeakMap()))
    let merged = byFilter.get(filterStyle)
    if (!merged) byFilter.set(filterStyle, (merged = mergeStyleLayers(base, filterStyle)))
    return merged
  }

  /**
   * The renderer-neutral view of the style (see `readStyleModel()` in
   * `./style/model.js`), for the renderers that are not MapLibre and the legend.
   * @param {string} [filterId]
   * @returns {Object}
   */
  getStyleModel (filterId = null) {
    return readStyleModel(this.getStyleLayers(filterId))
  }

  /**
   * Overrides the style of the layer, or of one of its filters (merged over
   * the layer style, by layer type).
   * @param {Object[]} style - MapLibre style layers
   * @param {string} [filterId] - restricts the style to one filter's features
   * @returns {Promise<void>} resolved once the rendering is restyled
   * @throws {Error} if the style isn't MapLibre style layers this layer can draw
   */
  applyStyle (style, filterId = null) {
    const problems = validateStyleLayers(style, filterId ? `style of filter "${filterId}"` : 'style', this._type.styleTypes ? { types: this._type.styleTypes } : {})
    if (problems.length > 0) throw new Error(`[Layer] Invalid style for layer "${this.id}": ${problems.join('; ')}`)
    if (filterId) this._filterStyles.set(filterId, style)
    else this._style = style
    return this._restyleAdapter(style, filterId)
  }

  /**
   * Drops the style override and re-applies the definition's own style.
   * @param {string} [filterId]
   * @returns {Promise<void>} resolved once the rendering is restyled
   */
  resetStyle (filterId = null) {
    if (filterId) this._filterStyles.delete(filterId)
    else this._style = null
    return this._restyleAdapter(this.getStyle(filterId), filterId)
  }

  // ── Global state ───────────────────────────────────────────────────────────

  /**
   * @returns {Object} the values of the map's global state (`['global-state', name]`),
   *   to compile the style expressions evaluated in JavaScript with (see `../style/evaluator.js`).
   *   The live object: not to be modified.
   */
  getGlobalState () {
    return this._context.getGlobalState?.() ?? NO_GLOBAL_STATE
  }

  /**
   * @returns {Set<string>} the global state variables the layer reads: in its
   *   style and its filters' (expressions and styles), and its legend
   */
  getGlobalStateRefs () {
    const refs = globalStateRefs(this.getStyleLayers())
    for (const filter of this.getFilters()) {
      globalStateRefs(filter.expression, refs)
      globalStateRefs(this.getStyleLayers(filter.id), refs)
    }
    globalStateRefs(this._definition.legend, refs)
    return refs
  }

  /**
   * Global state variables changed: MapLibre redraws its layers itself, the
   * renderers evaluating the style in JavaScript (see
   * `LayerAdapter.evaluatesGlobalState`) are restyled, as for a new style.
   * @param {string[]} names - the variables that changed
   * @returns {Promise<boolean>} whether the layer reads one of them (its legend may change)
   */
  async globalStateChanged (names) {
    const refs = this.getGlobalStateRefs()
    if (!names.some(name => refs.has(name))) return false
    if (this._adapter.evaluatesGlobalState) await this._restyleAdapter(this.getStyle(), null)
    return true
  }

  /**
   * Passes a style to the adapter, if initialized (otherwise it gets it from
   * `_syncAdapter()`). The adapter may restyle asynchronously.
   * @returns {Promise<void>}
   */
  async _restyleAdapter (style, filterId) {
    if (this._adapter.isInitialized()) await this._adapter.applyStyle(style, filterId)
  }

  // ── Multi-dimensional data (providers such as Kazarr) ──────────────────────

  /**
   * Reloads the data at another level of a multi-dimensional dataset: through
   * `loadData()` when the layer loads the dataset itself, otherwise through
   * the adapter, for renderings requesting their data themselves (gridded fields).
   * @param {*} level
   * @returns {Promise<void>}
   */
  async setLevel (level) {
    if (this._fetchesData()) return this.loadData({ level })
    if (!this._provider) {
      console.warn(`[Layer] Cannot set level: layer "${this.id}" does not load a dataset from a provider.`)
      return
    }
    const previous = this._dataOptions.level
    this._dataOptions = { ...this._dataOptions, level }
    // Not initialized yet: the adapter reads the level when it first requests data
    if (!this._adapter.isInitialized()) return
    if (await this._adapter.setLevel(level) === false) {
      this._dataOptions = { ...this._dataOptions, level: previous }
      console.warn(`[Layer] Cannot set level: the rendering of layer "${this.id}" does not support it.`)
    }
  }

  /** @returns {* | undefined} the level set by `setLevel()`, if any (otherwise the provider's default applies) */
  getLevel () {
    return this._dataOptions.level
  }

  /** @returns {Promise<string[]>} */
  async getVariables () {
    return (await this._provider?.getVariables?.()) ?? []
  }

  /** @returns {Promise<Object>} */
  async getCoordinates () {
    return (await this._provider?.getCoordinates?.()) ?? {}
  }

  /** @returns {Promise<{ min: Date, max: Date } | null>} time extent of the dataset, if the provider knows it */
  async getTimeBounds () {
    return (await this._provider?.getTimeBounds?.()) ?? null
  }

  /**
   * @param {string} coordinateName
   * @returns {Promise<{ values: Array, metadata: Object } | null>}
   */
  async getCoordinate (coordinateName) {
    return (await this._provider?.getCoordinate?.(coordinateName)) ?? null
  }

  /** @returns {boolean} whether the layer's provider supports `probe()` */
  canProbe () {
    return typeof this._provider?.probe === 'function'
  }

  /**
   * Values of the layer's dataset at a geographic position, for the layer's
   * current time and level (unless overridden in `options`).
   * @param {[number, number]} lngLat
   * @param {Object} [options] - provider probe options (e.g. `variable`, `level`, `time`)
   * @param {{ signal?: AbortSignal }} [requestOptions]
   * @returns {Promise<Object>} the provider's probe result
   * @throws {Error} if the layer's provider doesn't support probing
   */
  async probe ([longitude, latitude], options = {}, requestOptions = {}) {
    if (!this.canProbe()) {
      throw new Error(`[Layer] Layer "${this.id}" cannot be probed: its data provider doesn't support it.`)
    }
    const { time: _time, ...dataOptions } = this._dataOptions
    const result = await this._provider.probe({
      ...dataOptions,
      time: this.getTime() ?? new Date(),
      ...options,
      longitude,
      latitude
    }, requestOptions)
    return result
  }

  // ── Misc ───────────────────────────────────────────────────────────────────

  /**
   * @returns {[[number, number], [number, number]] | null}
   */
  getBounds () {
    return this._adapter.isInitialized() ? this._adapter.getBounds() : null
  }

  /**
   * The legend of the layer: its definition's `legend`, or derived from its
   * style for the types drawn from the style model (see `./legend/index.js`).
   * @param {{ scope?: 'all' | 'screen', zoom?: number }} [options] - `scope: 'screen'`: only what
   *   is displayed (visible, within the zoom range, active filters, items rendered in the view)
   * @returns {Promise<import('../legend/index.js').LayerLegend | null>} `null` without a legend
   *   (or nothing displayed, for the screen scope)
   */
  getLegend (options = {}) {
    return buildLayerLegend(this, { ...options, auto: this._type.legend === 'style' })
  }

  // ── Private ────────────────────────────────────────────────────────────────

  /**
   * Transforms the numeric properties of GeoJSON data with the application's
   * `transformValues` (see `./transform.js`), unless the provider already did
   * (e.g. Kazarr, which knows the units). The input is left untouched.
   * @param {Object | null} data
   * @returns {Object | null}
   */
  _transformData (data) {
    const factory = this._context.transformValues
    if (!factory || !data || typeof data !== 'object' || this._provider?.transformsValues) return data
    this._valueTransforms ??= new Map()
    return transformGeoJSON(data, (property) => {
      if (!this._valueTransforms.has(property)) {
        const { transform } = resolveValueTransform(factory, { layerId: this.id, definition: this._definition, variable: property, units: null })
        this._valueTransforms.set(property, transform)
      }
      return this._valueTransforms.get(property)
    })
  }

  /** @returns {boolean} whether `Layer` itself loads the dataset through the provider */
  _fetchesData () {
    return !!this._provider && this._type.data === 'dataset'
  }

  /**
   * Applies the current visibility once the adapter is ready, and catches up
   * the data load skipped while hidden. A layer added hidden is only
   * initialized when first shown: until then it costs nothing (no MapLibre
   * source, no request), and it then takes its place in the layer order.
   */
  async _refresh () {
    if (!this._visible && this._adapterReady === null) return
    await this._ensureAdapter()
    if (this._destroyed) return
    this._adapter.setVisibility(this._visible)
    if (this._visible && this._dataStale) await this.loadData()
  }

  /**
   * Initializes the adapter once, then pushes the current state to it.
   * @returns {Promise<void>}
   */
  _ensureAdapter () {
    if (this._adapterReady === null) {
      const adapter = this._adapter
      this._adapterReady = adapter.initialize().then(() => {
        if (this._destroyed) {
          adapter.destroy()
          return
        }
        return this._syncAdapter()
      })
      this._adapterReady.catch(() => { this._adapterReady = null }) // allow a later retry
    }
    return this._adapterReady
  }

  /**
   * Pushes the current business state to the freshly initialized adapter.
   * @returns {Promise<void>} resolved once the styles are applied
   */
  async _syncAdapter () {
    const adapter = this._adapter
    if (this._data) adapter.setData(this._data)
    adapter.refreshFilters()
    const styles = [...(this._style ? [[this._style, null]] : []), ...this._filterStyles]
    // `applyStyle()` may be synchronous (`void`): each result is made a promise
    await Promise.all(styles.map(([style, filterId]) => Promise.resolve(adapter.applyStyle(style, filterId ?? undefined))))
  }
}
