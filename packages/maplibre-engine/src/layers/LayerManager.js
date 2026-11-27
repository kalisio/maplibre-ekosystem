/**
 * @file LayerManager.js
 * @description Registry of the business layers of one map.
 *
 * For each `add()`, the definition is validated and normalized (see
 * `./definition.js`), the `LayerRegistry` resolves its layer type, the
 * renderer drawing it and its data provider; `LayerManager` then builds the
 * `Layer` and keeps it by id.
 *
 * `LayerManager` also owns the **business layer order** (`getLayersOrder()`,
 * bottom to top): a layer is inserted in it when `add()` is called — not when
 * its (asynchronous) initialization completes — and each adapter inserts its
 * MapLibre style layers right before the bottom-most style layer of the
 * first initialized layer above it (`LayerContext.getBeforeId()`).
 *
 * Layer types, renderers, providers and shared services (Three.js scene,
 * deck.gl overlay...) come from plugins. Only the core plugin (what MapLibre
 * renders natively) is installed by default — see `./LayerRegistry.js`.
 */

import { Layer } from './Layer.js'
import { LayerRegistry } from './LayerRegistry.js'
import { LAYER_ID_SEPARATOR } from '../renderers/LayerAdapter.js'
import { corePlugin } from './corePlugin.js'
import { normalizeLayerDefinition } from './definition.js'

/**
 * Plain, serializable GeoJSON copy of a feature returned by
 * `queryRenderedFeatures()` (which carries internal MapLibre state).
 * @param {Object} feature - a `MapGeoJSONFeature`
 * @returns {{ type: 'Feature', id?: string | number, geometry: Object, properties: Object }}
 */
function toGeoJSONFeature (feature) {
  const geojson = { type: 'Feature', geometry: feature.geometry, properties: { ...feature.properties } }
  if (feature.id !== undefined) geojson.id = feature.id
  return geojson
}

/**
 * @typedef {Object} EngineContext
 * @property {import('maplibre-gl').Map} map
 * @property {() => Date | null} getTime
 * @property {() => Object} getAppDefaultStyle
 *
 * @typedef {'top' | 'bottom' | { above: string } | { below: string }} LayerPosition
 */

export class LayerManager {
  /** @type {EngineContext} */
  _engineContext

  /** @type {LayerRegistry} */
  _registry

  /** @type {import('./Layer.js').LayerContext} */
  _layerContext

  /** @type {Map<string, Object>} instantiated shared services, by name */
  _services = new Map()

  /**
   * Registry of all managed layers, indexed by business identifier.
   * @type {Map<string, Layer>}
   */
  _layerRegistry = new Map()

  /** @type {string[]} business layer ids, bottom to top */
  _order = []

  /** @type {string | undefined} style layer every business layer stays below (e.g. the base map labels) */
  _baseBeforeId

  /**
   * @param {EngineContext} engineContext - read-only view of the engine state
   * @param {Object} [options]
   * @param {import('./LayerRegistry.js').LayerPlugin[]} [options.plugins]
   * @param {LayerRegistry} [options.registry]
   * @param {(definition: Object) => Object | null} [options.resolveConnection] - the
   *   connection (`HttpClient`) a layer's requests go through, `null` for none,
   *   given `{ id, connection, url }`; may throw (e.g. unknown connection name), which fails `add()`
   * @param {string} [options.beforeId] - id of a style layer of the base map that every
   *   business layer must stay below (e.g. its first label layer); by default they go on top
   * @param {(layerId: string, error: Error) => void} [options.onLayerError] - called when a
   *   fire-and-forget update fails (e.g. a layer added hidden that fails to initialize when shown)
   * @param {import('../data/transform.js').ValueTransformFactory} [options.transformValues] - the
   *   application's transformation of the data values (see `./transform.js`), applied by the
   *   layers and the data providers
   */
  constructor (engineContext, { plugins = [], registry = new LayerRegistry(), resolveConnection = () => null, beforeId, onLayerError, transformValues } = {}) {
    this._engineContext = engineContext
    this._transformValues = typeof transformValues === 'function' ? transformValues : undefined
    this._resolveConnection = resolveConnection
    this._onLayerError = onLayerError
    this._registry = registry
    this._baseBeforeId = beforeId
    registry.use(corePlugin())
    for (const plugin of plugins) registry.use(plugin)

    this._layerContext = Object.freeze({
      map: engineContext.map,
      getTime: () => engineContext.getTime(),
      getAppDefaultStyle: () => engineContext.getAppDefaultStyle() ?? null,
      getGlobalState: () => engineContext.getGlobalState?.(),
      getService: (name) => this._getService(name),
      getBeforeId: (layerId) => this._beforeIdFor(layerId),
      transformValues: this._transformValues
    })
  }

  /** @returns {LayerRegistry} */
  getRegistry () {
    return this._registry
  }

  /** @returns {import('maplibre-gl').Map} */
  get _map () {
    return this._engineContext.map
  }

  // ── Layer Addition / Removal ───────────────────────────────────────────────

  /**
   * Validates the definition, builds the layer, registers it right away at
   * its place in the layer order (so that visibility, time, filter or style
   * calls made while it initializes are not lost — they are stored on the
   * `Layer` and applied once its adapter is ready), then initializes it.
   *
   * @param {Object} definition - see `./definition.js`
   * @param {{ position?: LayerPosition }} [options] - where to insert the layer (default: on top)
   * @returns {Promise<Layer>}
   * @throws {Error} if the definition is invalid, the id already used, or the
   *   type/renderer/format isn't supported
   */
  async add (definition, { position = 'top' } = {}) {
    const layer = this._create(definition)
    const id = layer.id
    this._layerRegistry.set(id, layer)
    this._insert(id, position)
    try {
      await layer.initialize()
    } catch (error) {
      if (this._layerRegistry.get(id) === layer) {
        this._layerRegistry.delete(id)
        this._order = this._order.filter(layerId => layerId !== id)
      }
      layer.destroy()
      throw error
    }
    // Renderings anchored to style layers (deck.gl layer groups) follow the new layer
    if (this._layerRegistry.get(id) === layer) this._restack()
    return layer
  }

  /**
   * @param {string} id
   */
  remove (id) {
    const layer = this._layerRegistry.get(id)
    if (!layer) {
      console.warn(`[LayerManager] Cannot remove: layer "${id}" not found in registry.`)
      return
    }
    layer.destroy()
    this._layerRegistry.delete(id)
    this._order = this._order.filter(layerId => layerId !== id)
    this._restack()
  }

  /** @param {string} id */
  has (id) {
    return this._layerRegistry.has(id)
  }

  /**
   * @param {string} id
   * @returns {Layer | undefined}
   */
  getLayer (id) {
    return this._layerRegistry.get(id)
  }

  /**
   * Destroys every layer and shared service.
   */
  destroy () {
    for (const layer of this._layerRegistry.values()) layer.destroy()
    this._layerRegistry.clear()
    this._order = []
    for (const service of this._services.values()) service.destroy?.()
    this._services.clear()
  }

  // ── Visibility ─────────────────────────────────────────────────────────────

  /**
   * @param {string} id
   * @param {boolean} visible
   * @returns {Promise<void> | undefined} rejects if the layer fails to initialize or
   *   load its data (also reported through `onLayerError`)
   */
  setVisibility (id, visible) {
    const layer = this._get(id, 'set visibility')
    if (!layer) return
    // A layer added hidden is initialized when first shown: renderings
    // anchored to style layers (deck.gl layer groups) then follow it
    return this._report(layer, layer.setVisible(visible).then(() => {
      if (visible && this._layerRegistry.get(id) === layer) this._restack()
    }))
  }

  // ── Styling & filters ──────────────────────────────────────────────────────

  /**
   * @param {string} id
   * @param {Object} style
   * @param {string} [filterId]
   * @returns {Promise<void>} resolved once the rendering is restyled (failures
   *   are also reported through `onLayerError`)
   * @throws {Error} if the style isn't valid for the layer
   */
  applyStyle (id, style, filterId = null) {
    const layer = this._get(id, 'apply style')
    return layer ? this._report(layer, layer.applyStyle(style, filterId)) : Promise.resolve()
  }

  /**
   * @param {string} id
   * @param {string} [filterId]
   * @returns {Promise<void>} resolved once the rendering is restyled
   */
  resetStyle (id, filterId = null) {
    const layer = this._get(id, 'reset style')
    return layer ? this._report(layer, layer.resetStyle(filterId)) : Promise.resolve()
  }

  /**
   * @param {string} layerId
   * @param {string} filterId
   * @param {boolean} active
   */
  setFilterActive (layerId, filterId, active) {
    this._get(layerId, 'set filter active')?.setFilterActive(filterId, active)
  }

  /**
   * @param {string} layerId
   * @param {Object} filter - `{ id, name?, expression, active?, style? }`
   * @param {{ position?: number }} [options]
   * @returns {Promise<void>} resolved once the rendering is updated
   * @throws {import('./definition.js').LayerDefinitionError} if the filter is invalid
   */
  addFilter (layerId, filter, options) {
    const layer = this._get(layerId, 'add filter')
    return layer ? this._report(layer, layer.addFilter(filter, options)) : Promise.resolve()
  }

  /**
   * @param {string} layerId
   * @param {string} filterId
   * @returns {Promise<void>} resolved once the rendering is updated
   */
  removeFilter (layerId, filterId) {
    const layer = this._get(layerId, 'remove filter')
    return layer ? this._report(layer, layer.removeFilter(filterId)) : Promise.resolve()
  }

  /**
   * @param {string} layerId
   * @param {string} filterId
   * @param {Object} changes - `{ name?, expression?, active?, style? }`
   * @returns {Promise<void>} resolved once the rendering is updated
   * @throws {Error} if the filter doesn't exist or the changed filter is invalid
   */
  updateFilter (layerId, filterId, changes) {
    const layer = this._get(layerId, 'update filter')
    return layer ? this._report(layer, layer.updateFilter(filterId, changes)) : Promise.resolve()
  }

  // ── Temporal Update ────────────────────────────────────────────────────────

  /**
   * @param {Date} time
   * @param {string[]} [ids] - defaults to every layer
   * @returns {Promise<void>}
   */
  async setTime (time, ids = null) {
    const layers = (ids ?? Array.from(this._layerRegistry.keys()))
      .map(id => this._get(id, 'set time'))
      .filter(Boolean)
    await Promise.all(layers.map(layer => layer.setTime(time)))
  }

  // ── Global state ───────────────────────────────────────────────────────────

  /**
   * Global state variables changed (already set on the map): the layers
   * reading them are restyled where they are rendered in JavaScript.
   * @param {string[]} names
   * @returns {Promise<string[]>} the ids of the layers reading them
   */
  async globalStateChanged (names) {
    const layers = [...this._layerRegistry.values()]
    const reads = await Promise.all(layers.map(layer => this._report(layer, layer.globalStateChanged(names)).catch(() => true)))
    return layers.filter((_, index) => reads[index]).map(layer => layer.id)
  }

  // ── Multi-dimensional ──────────────────────────────────────────────────────

  /**
   * @param {string} id
   * @param {*} level
   * @returns {Promise<void> | undefined}
   */
  setLayerLevel (id, level) {
    return this._get(id, 'set level')?.setLevel(level)
  }

  /** @param {string} id */
  async getCoordinates (id) {
    return this._get(id, 'get coordinates')?.getCoordinates()
  }

  /** @param {string} id */
  async getVariables (id) {
    return this._get(id, 'get variables')?.getVariables()
  }

  /** @param {string} id */
  async getTimeBounds (id) {
    return (await this._get(id, 'get time bounds')?.getTimeBounds()) ?? null
  }

  /**
   * @param {string} id
   * @param {string} coordinateName
   */
  async getCoordinate (id, coordinateName) {
    return this._get(id, `get coordinate ${coordinateName}`)?.getCoordinate(coordinateName)
  }

  // ── Bounds & legend ───────────────────────────────────────────────────────

  /**
   * @param {string} id
   * @returns {[[number, number], [number, number]] | null | undefined}
   */
  getLayerBounds (id) {
    return this._get(id, 'get bounds')?.getBounds()
  }

  /**
   * Legends of the layers, top-most layer first (see `./legend/index.js`).
   * @param {{ scope?: 'all' | 'screen' }} [options] - `'screen'`: only what is displayed
   * @returns {Promise<import('../legend/index.js').LayerLegend[]>}
   */
  async getLegend ({ scope = 'all' } = {}) {
    const zoom = this._map.getZoom()
    const legends = await Promise.all([...this._order].reverse().map(id =>
      this._layerRegistry.get(id).getLegend({ scope, zoom }).catch(error => {
        console.error(`[LayerManager] Cannot build the legend of layer "${id}":`, error)
        return null
      })))
    return legends.filter(Boolean)
  }

  /**
   * @param {string} id
   * @param {{ scope?: 'all' | 'screen' }} [options]
   * @returns {Promise<import('../legend/index.js').LayerLegend | null>} `null` if the layer
   *   doesn't exist or has no legend (nothing displayed, for the screen scope)
   */
  async getLayerLegend (id, { scope = 'all' } = {}) {
    const layer = this._get(id, 'get legend')
    return layer ? layer.getLegend({ scope, zoom: this._map.getZoom() }) : null
  }

  // ── Picking ───────────────────────────────────────────────────────────────

  /**
   * Returns the features of the visible clickable layers (see
   * `Layer.isClickable()`) rendered under a screen position, top-most
   * first. MapLibre-rendered features come from a single
   * `queryRenderedFeatures()` call (so the stacking order across layers is
   * kept); adapters implementing `pick()` (custom renderings) come first.
   * A feature drawn by several sub-layers (e.g. polygon fill + outline) is
   * only returned once.
   * @param {{ x: number, y: number } | [number, number]} point - relative to the map container
   * @returns {{ layerId: string, feature: Object, source?: string }[]}
   */
  pickFeatures (point) {
    const [x, y] = Array.isArray(point) ? point : [point.x, point.y]
    const hits = []
    const owners = new Map() // MapLibre layer id → business layer id
    for (const id of [...this._order].reverse()) {
      const layer = this._layerRegistry.get(id)
      if (!layer.isPickable()) continue
      const adapter = layer.getAdapter()
      const picked = adapter.pick({ x, y })
      if (picked) {
        for (const feature of picked) hits.push({ layerId: id, feature })
        continue
      }
      for (const styleLayerId of adapter.getQueryableLayerIds()) {
        if (this._map.getLayer(styleLayerId)) owners.set(styleLayerId, id)
      }
    }
    if (owners.size === 0) return hits

    const seen = new Set()
    const rendered = this._map.queryRenderedFeatures([x, y], { layers: Array.from(owners.keys()) })
    for (const feature of rendered) {
      const layerId = owners.get(feature.layer.id)
      if (feature.id !== undefined) {
        const key = `${layerId}${LAYER_ID_SEPARATOR}${feature.source}${LAYER_ID_SEPARATOR}${feature.sourceLayer ?? ''}${LAYER_ID_SEPARATOR}${feature.id}`
        if (seen.has(key)) continue
        seen.add(key)
      }
      const hit = { layerId, feature: toGeoJSONFeature(feature), source: feature.source }
      // Vector tiles: the feature state of a feature is set per layer of the tiles
      if (feature.sourceLayer !== undefined) hit.sourceLayer = feature.sourceLayer
      hits.push(hit)
    }
    return hits
  }

  /**
   * @param {string} id
   * @param {[number, number]} lngLat
   * @param {Object} [options]
   * @param {{ signal?: AbortSignal }} [requestOptions]
   * @returns {Promise<Object>} see `Layer.probe()`
   * @throws {Error} if the layer doesn't exist or can't be probed
   */
  async probe (id, lngLat, options = {}, requestOptions = {}) {
    const layer = this._layerRegistry.get(id)
    if (!layer) throw new Error(`[LayerManager] Cannot probe: layer "${id}" not found.`)
    return layer.probe(lngLat, options, requestOptions)
  }

  /**
   * @returns {string[]} ids of the layers whose data provider supports probing
   */
  getProbeableLayerIds () {
    return this._order.filter(id => this._layerRegistry.get(id).canProbe())
  }

  /**
   * @param {string} id
   * @param {boolean} clickable
   */
  setClickable (id, clickable) {
    this._get(id, 'set clickable')?.setClickable(clickable)
  }

  // ── Layer Ordering ─────────────────────────────────────────────────────────

  /**
   * @returns {string[]} business layer ids, bottom to top
   */
  getLayersOrder () {
    return [...this._order]
  }

  /**
   * Moves a layer in the business layer order.
   * @param {string} id
   * @param {LayerPosition} position - `'top'`, `'bottom'`, `{ above: otherId }` or `{ below: otherId }`
   * @returns {boolean} `false` if a layer isn't found or the position is invalid
   */
  moveLayer (id, position) {
    if (!this._layerRegistry.has(id)) {
      console.warn(`[LayerManager] Cannot move layer: layer "${id}" not found.`)
      return false
    }
    const previous = this._order
    this._order = this._order.filter(layerId => layerId !== id)
    if (!this._insert(id, position)) {
      this._order = previous
      return false
    }
    this._restack()
    return true
  }

  /**
   * Reorders every layer at once.
   * @param {string[]} ids - every business layer id, bottom to top
   * @throws {Error} if `ids` isn't a permutation of the current layer ids
   */
  setLayersOrder (ids) {
    const current = new Set(this._order)
    if (ids.length !== current.size || new Set(ids).size !== ids.length || ids.some(id => !current.has(id))) {
      throw new Error('[LayerManager] setLayersOrder() expects every layer id exactly once.')
    }
    this._order = [...ids]
    this._restack()
  }

  // ── Private Methods ────────────────────────────────────────────────────────

  /**
   * Validates and normalizes the definition, then resolves everything the
   * layer needs (type, renderer, connection, provider).
   * @param {Object} definition
   * @returns {Layer}
   */
  _create (definition) {
    const typeName = definition?.type
    const type = this._registry.getLayerType(typeName)
    // An unknown type: explain which plugin provides it
    if (!type && definition && typeof definition === 'object') {
      this._registry.resolveLayerType(definition)
    }
    const normalized = normalizeLayerDefinition(definition, type ? { typeKeys: type.keys, validate: type.validate, inferFormat: type.inferFormat, styleTypes: type.styleTypes } : {})
    const id = normalized.id
    if (this._layerRegistry.has(id)) {
      throw new Error(`[LayerManager] A layer with id "${id}" already exists.`)
    }

    const renderer = this._registry.resolveRenderer(type, normalized)
    const { source } = normalized
    const client = this._resolveConnection({
      id,
      connection: source.connection,
      url: source.url ?? source.tiles?.[0] ?? source.wms?.url
    }) ?? null
    const needsProvider = type.data === 'stream' ||
      (type.data === 'dataset' && (source.url !== undefined || typeof source.data === 'string'))
    const provider = needsProvider ? this._registry.createProvider(normalized, { client, transformValues: this._transformValues }) : undefined
    return new Layer(normalized, this._layerContext, { type, renderer, provider, client })
  }

  /**
   * Inserts an id in `_order`.
   * @param {string} id
   * @param {LayerPosition} position
   * @returns {boolean} `false` if the position is invalid
   */
  _insert (id, position) {
    let index
    if (position === 'top' || position === undefined) index = this._order.length
    else if (position === 'bottom') index = 0
    else if (position?.above || position?.below) {
      const reference = position.above ?? position.below
      const referenceIndex = this._order.indexOf(reference)
      if (referenceIndex === -1) {
        console.warn(`[LayerManager] Unknown reference layer "${reference}", "${id}" is put on top.`)
        index = this._order.length
      } else {
        index = position.above ? referenceIndex + 1 : referenceIndex
      }
    } else {
      console.warn(`[LayerManager] Invalid layer position ${JSON.stringify(position)}, use 'top', 'bottom', { above } or { below }.`)
      return false
    }
    this._order.splice(index, 0, id)
    return true
  }

  /**
   * @returns {string[]} ids of the MapLibre style layers, bottom to top
   */
  _styleLayersOrder () {
    const map = this._map
    if (typeof map.getLayersOrder === 'function') return map.getLayersOrder()
    return (map.getStyle()?.layers ?? []).map(layer => layer.id)
  }

  /**
   * @param {string} id - business layer id
   * @returns {string | undefined} the bottom-most style layer of the first layer above
   *   `id` that is rendered by style layers, else the base `beforeId` (if it exists), else
   *   `undefined` (on top of everything)
   */
  _beforeIdFor (id) {
    const index = this._order.indexOf(id)
    if (index !== -1) {
      let styleOrder = null
      for (const aboveId of this._order.slice(index + 1)) {
        const styleLayerIds = this._layerRegistry.get(aboveId).getStyleLayerIds()
        if (styleLayerIds.length === 0) continue
        styleOrder ??= this._styleLayersOrder()
        const positions = styleLayerIds.map(styleLayerId => styleOrder.indexOf(styleLayerId)).filter(i => i !== -1)
        if (positions.length > 0) return styleOrder[Math.min(...positions)]
      }
    }
    return this._baseBeforeId && this._map.getLayer(this._baseBeforeId) ? this._baseBeforeId : undefined
  }

  /**
   * Re-applies the business order to the style: from top to bottom, each
   * layer moves its rendering right below the layer above it (adapters skip
   * the move when already in place).
   */
  _restack () {
    for (const id of [...this._order].reverse()) {
      this._layerRegistry.get(id).moveBefore(this._beforeIdFor(id))
    }
  }

  /**
   * @param {string} id
   * @param {string} action - used in the warning when the layer is not found
   * @returns {Layer | undefined}
   */
  _get (id, action) {
    const layer = this._layerRegistry.get(id)
    if (!layer) console.warn(`[LayerManager] Cannot ${action}: layer "${id}" not found.`)
    return layer
  }

  /**
   * Reports the failure of a layer update (`onLayerError`, else the console)
   * — callers often don't await it — and still rejects for those who do.
   * @param {Layer} layer
   * @param {Promise<void>} promise
   * @returns {Promise<void>}
   */
  _report (layer, promise) {
    return promise.catch(error => {
      if (this._onLayerError) this._onLayerError(layer.id, error)
      else console.error(`[LayerManager] Update of layer "${layer.id}" failed:`, error)
      throw error
    })
  }

  /**
   * @param {string} name
   * @returns {Object} the shared service instance, created on first access
   */
  _getService (name) {
    if (!this._services.has(name)) {
      const create = this._registry.getServiceFactory(name)
      if (!create) throw new Error(`[LayerManager] Unknown service "${name}" — is the plugin providing it registered?`)
      this._services.set(name, create(this._map))
    }
    return this._services.get(name)
  }
}
