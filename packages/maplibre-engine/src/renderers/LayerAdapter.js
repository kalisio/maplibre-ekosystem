/**
 * @file LayerAdapter.js
 * @description Base class for "render one business `Layer` with one specific
 * rendering engine" (MapLibre native, Three.js, deck.gl...) — a renderer.
 *
 * An adapter is a pure renderer: it owns no business state. The definition,
 * the data (and the provider fetching it), the filters, the current time,
 * style and visibility all live on the owning `Layer` (see `../Layer.js`),
 * which pushes them to its adapter.
 *
 * Every hook below has a no-op default, so an adapter only implements what
 * its rendering engine supports.
 */

export const LAYER_ID_SEPARATOR = '~'

export class LayerAdapter {
  /** @type {import('../layers/Layer.js').Layer} */
  _layer

  _initialized = false

  /** @type {string | undefined} style layer to insert the adapter's style layers before, set by `initialize()` */
  _insertBeforeId

  /** @type {Promise<void> | null} */
  _initializing = null

  /**
   * @param {import('../layers/Layer.js').Layer} layer - owning layer
   */
  constructor (layer) {
    this._layer = layer
  }

  // ── Shortcuts to the owning layer ──────────────────────────────────────────

  /** @returns {string} business layer id */
  get _id () { return this._layer.id }

  /** @returns {Object} business layer definition */
  get _definition () { return this._layer.definition }

  /** @returns {import('maplibre-gl').Map} */
  get _map () { return this._layer.map }

  /** @returns {import('../layers/Layer.js').LayerContext} */
  get _context () { return this._layer.context }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  /**
   * Creates the engine-specific resources (idempotent, concurrent calls share
   * the same promise). Subclasses implement `_initialize()`, inserting their
   * MapLibre style layers before `this._insertBeforeId` (see `_addStyleLayer()`).
   * @returns {Promise<void>}
   */
  initialize () {
    if (this._initializing === null) {
      this._initializing = Promise.resolve()
        .then(() => {
          this._insertBeforeId = this._layer.getBeforeId?.()
          return this._initialize()
        })
        .then(() => { this._initialized = true })
        .catch((error) => {
          this._initializing = null // allow a later retry
          throw error
        })
    }
    return this._initializing
  }

  /** @returns {boolean} */
  isInitialized () {
    return this._initialized
  }

  /**
   * Subclass hook: create sources/layers/scene objects. Data may not be
   * available yet — it is pushed later through `setData()`.
   * @returns {void | Promise<void>}
   */
  _initialize () {}

  /**
   * Releases every resource acquired in `_initialize()`.
   */
  destroy () {}

  // ── Hooks called by the owning Layer ───────────────────────────────────────

  /** @param {boolean} visible */
  setVisibility (visible) {}

  /**
   * New data for the layer (GeoJSON, mesh...), fetched once by the `Layer`.
   * @param {Object} data
   */
  setData (data) {}

  /**
   * Re-applies the layer's filters (business sub-filters active state and,
   * for the `'filter'` temporal strategy, the temporal window), read from
   * `this._layer`.
   */
  refreshFilters () {}

  /**
   * Temporal update for adapters rendering the `'url'` temporal strategy.
   * @param {Date} time
   * @returns {void | Promise<void>}
   */
  setTime (time) {}

  /**
   * Vertical level update, for adapters that request their data themselves
   * (e.g. gridded fields). Returns `false` if the adapter cannot change level.
   * @param {*} level
   * @returns {boolean | void | Promise<void>}
   */
  setLevel (level) { return false }

  /**
   * Whether the rendering evaluates the style in JavaScript (Three.js,
   * deck.gl, color ramps...): restyled when a global state variable it reads
   * changes (see `Layer.globalStateChanged()`). The MapLibre layers are
   * redrawn by MapLibre itself.
   * @returns {boolean}
   */
  get evaluatesGlobalState () {
    return true
  }

  /**
   * The layer's style changed. May be asynchronous (e.g. a color ramp to
   * load): the `Layer` waits for it and reports its failure.
   * @param {Object} style
   * @param {string} [filterId]
   * @returns {void | Promise<void>}
   */
  applyStyle (style, filterId = null) {}

  /**
   * @returns {[[number, number], [number, number]] | null} bounds suitable for `map.fitBounds()`
   */
  getBounds () {
    return null
  }

  // ── Ordering ───────────────────────────────────────────────────────────────

  /**
   * MapLibre style layers currently drawing the layer, used by `LayerManager`
   * to place the layers below this one. Renderings without style layers of
   * their own (e.g. the shared Three.js scene) return none.
   * @returns {string[]}
   */
  getStyleLayerIds () {
    return []
  }

  /**
   * Moves the rendering right before a MapLibre style layer (on top of
   * everything if `beforeId` is undefined), keeping the relative order of its
   * own style layers. Should be a no-op when already in place.
   * @param {string | undefined} beforeId
   */
  moveBefore (beforeId) {}

  // ── Picking (feature click / hover) ────────────────────────────────────────

  /**
   * MapLibre style layer ids whose rendered features can be picked — queried
   * by `LayerManager.pickFeatures()` in a single `queryRenderedFeatures()`
   * call, which preserves the stacking order across layers.
   * @returns {string[]}
   */
  getQueryableLayerIds () {
    return []
  }

  /**
   * Optional: the legend sections describing what the adapter draws, when it
   * isn't derived from the style (e.g. the color scale of a field). Not
   * defined by default.
   * @name LayerAdapter#getLegendSections
   * @function
   * @returns {Promise<import('../legend/index.js').LegendSection[]> | import('../legend/index.js').LegendSection[]}
   */

  /**
   * Features rendered in the current view, for the screen legend.
   * @returns {{ feature: Object, styleKind?: string, filterId?: string }[] | null}
   *   `styleKind` / `filterId`: the style kind and business filter of the style
   *   layer drawing the feature; `null` if the rendering can't be queried
   *   (the whole layer is then considered displayed)
   */
  queryRenderedFeatures () {
    return null
  }

  /**
   * Custom picking, for renderings MapLibre can't query (Three.js, deck.gl).
   * Results of custom pickers are considered above the MapLibre ones.
   * @param {{ x: number, y: number }} point - screen position, relative to the map container
   * @returns {Object[] | null} GeoJSON features under `point` (top-most first),
   *   or `null` if this adapter doesn't implement custom picking
   */
  pick (point) {
    return null
  }
}
