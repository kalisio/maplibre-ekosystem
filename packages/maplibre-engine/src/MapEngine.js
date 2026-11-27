/**
 * @file MapEngine.js
 * @description Main facade of the agnostic cartographic engine.
 *
 * `MapEngine` is the ONLY entry point used by the VueJS application.
 * It orchestrates the internal subsystems and the plugins:
 *
 * ┌─────────────────────────────────────────────────────────────┐
 * │                      VueJS Application                      │
 * └──────────────────────────┬──────────────────────────────────┘
 *                            │ addLayer / setTime / setFilterActive / getPlugin
 *                            ▼
 * ┌─────────────────────────────────────────────────────────────┐
 * │                      MapEngine (Facade)                     │
 * │  ┌────────────┐  ┌──────────────┐  ┌─────────────────────┐  │
 * │  │StateManager│  │ LayerManager │  │ event bus           │  │
 * │  └────────────┘  └──────────────┘  └─────────────────────┘  │
 * │  ┌───────────────────────────────────────────────────────┐  │
 * │  │ plugins: popups, selection (default), draw, three,    │  │
 * │  │          deckgl, kml, the application's own...        │  │
 * │  └───────────────────────────────────────────────────────┘  │
 * └─────────────────────────────────────────────────────────────┘
 *
 * A plugin is a plain object `{ name, registerLayers?(registry), setup?(context) }`:
 * - `registerLayers(registry)` contributes layer types, renderers, data
 *   providers and shared services to the `LayerManager` (see `./layers/LayerRegistry.js`);
 * - `setup(context)` contributes an engine feature (popups, selection,
 *   drawing...) and returns `{ api?, destroy? }`; the application reaches the
 *   `api` with `engine.getPlugin(name)`. `context` is
 *   `{ map, events: { on, once, off, emit }, layers: { pickFeatures, getDefinition }, getPlugin, whenReady }`.
 *
 * Events go through an event bus of `@kalisio/common-core` (`createEventBus()`):
 * listeners receive `{ type, timestamp, data }`, are called synchronously in
 * subscription order, and a failing listener is logged without interrupting
 * the others.
 *
 * Only what MapLibre renders natively is built in. Other renderers and heavy
 * formats are optional plugins, imported from a sub-path so that an app
 * which doesn't use them never installs nor bundles their dependencies:
 *
 *   import { MapEngine } from '@kalisio/maplibre-engine'
 *   import { threeJsPlugin } from '@kalisio/maplibre-engine/three'
 *   import { deckGlPlugin } from '@kalisio/maplibre-engine/deckgl'
 *   import { kmlPlugin } from '@kalisio/maplibre-engine/kml'
 *   new MapEngine(container, { plugins: [threeJsPlugin(), deckGlPlugin(), kmlPlugin()] })
 *
 * `MapEngine` only hands a frozen, read-only context (map, time, app default
 * style) to `LayerManager` — never `StateManager` itself.
 */

import { Map as MapLibreMap, NavigationControl, ScaleControl } from 'maplibre-gl'
import { createEventBus } from '@kalisio/common-core/runtime'
import { StateManager } from './state/StateManager.js'
import { ConnectionRegistry } from './connections/ConnectionRegistry.js'
import { LayerManager } from './layers/LayerManager.js'
import { INTERNAL_EVENTS } from './layers/InternalEvents.js'
import { validateStyleLayers, renderShape, renderIcon, isIconClasses, setImageSource } from './style/index.js'
import { popupsPlugin, selectionPlugin } from './interactions/plugins.js'

/**
 * @param {Object} plugin
 * @returns {Object} the plugin
 * @throws {Error} if it isn't a valid plugin
 */
function checkPlugin (plugin) {
  if (!plugin || typeof plugin !== 'object' || typeof plugin.name !== 'string' || plugin.name.length === 0) {
    throw new Error('[MapEngine] A plugin must be an object { name, registerLayers?(registry), setup?(context) }.')
  }
  for (const hook of ['registerLayers', 'setup']) {
    if (plugin[hook] !== undefined && typeof plugin[hook] !== 'function') {
      throw new Error(`[MapEngine] Plugin "${plugin.name}": "${hook}" must be a function.`)
    }
  }
  if (!plugin.registerLayers && !plugin.setup) {
    throw new Error(`[MapEngine] Plugin "${plugin.name}" has neither a "registerLayers" nor a "setup" hook.`)
  }
  return plugin
}

/** Delay gathering the legend changes of the same moment into one `'legend:changed'` (ms) */
const LEGEND_DELAY = 50

export class MapEngine {
  // ── Internal Rendering Engine ──────────────────────────────────────────────

  /**
   * Internal MapLibre GL JS instance.
   * NEVER exposed directly to VueJS — everything passes through this facade.
   * @type {import('maplibre-gl').Map}
   */
  _map

  // ── Internal Subsystems ────────────────────────────────────────────────────

  /** @type {ReturnType<typeof createEventBus>} */
  _eventBus

  /** @type {boolean} whether the engine created its event bus (and destroys it) */
  _ownsEventBus = true

  /** @type {{ layerIds: Set<string>, all: boolean, scope: 'all' | 'screen' } | null} legend changes not emitted yet */
  _legendChanges = null

  _legendTimer = null

  /** @type {number | null} zoom of the last `'map:moveend'` */
  _lastZoom = null

  /** @type {StateManager} */
  _stateManager

  /** @type {LayerManager} */
  _layerManager

  /**
   * Engine plugins that were set up, in setup order.
   * @type {Map<string, { plugin: Object, api?: Object, destroy?: Function }>}
   */
  _plugins = new Map()

  /** @type {Promise<void>} resolved once the map style is loaded */
  _ready

  _isReady = false

  _destroyed = false

  /** @type {ConnectionRegistry} named connections (authenticated access to data services) */
  _connections

  /** @type {() => void} */
  _offUnauthorized

  // ── Constructor ────────────────────────────────────────────────────────────

  /**
   * Initializes the complete cartographic engine.
   *
   * @param {HTMLElement} container - HTML container element of the map (div)
   * @param {Object} [options] - configuration options for the engine
   * @param {Object[]} [options.plugins] - plugins `{ name, registerLayers?, setup? }`, e.g.
   *   `threeJsPlugin()` from `@kalisio/maplibre-engine/three`, `drawPlugin()`...
   * @param {boolean} [options.interactions=true] - installs the `popupsPlugin()` and
   *   `selectionPlugin()` (unless `options.plugins` has plugins with the same names,
   *   which then replace them)
   * @param {boolean | Object} [options.popup=false] - default feature popup of the
   *   clickable layers (`true` or a configuration, see `buildFeaturePopupContent()`),
   *   overridden per layer by `interaction.popup` (default selection plugin only)
   * @param {Object<string, import('./connections/HttpClient.js').HttpClient>} [options.connections] - named
   *   connections authenticating the requests to data services: a layer uses the
   *   one named by `source.connection`, else the one whose origins match its url;
   *   MapLibre's own requests (tiles, sprites...) use the one matching their url
   * @param {import('./connections/HttpClient.js').RequestOptions} [options.request] - retries and
   *   timeout of the requests the engine sends (data providers, deck.gl loaders), the
   *   defaults of every connection: `{ retries: 2 }` by default, `{ retries: 0 }` for none
   * @param {Function} [options.transformRequest] - MapLibre `transformRequest`, applied
   *   after the connections (its result overrides theirs)
   * @param {string} [options.layersBeforeId] - id of a base map style layer the business
   *   layers stay below (e.g. its first label layer); by default they go on top
   * @param {Function} [options.transformValues] - transformation of the data values before
   *   they are displayed (e.g. a unit conversion): `({ layerId, definition, variable, units })`
   *   returns a function of the value, or `{ transform, units }` (the unit of the result), or
   *   nothing. Called once per layer and variable (or GeoJSON property); applied to the
   *   rendering, color scales, legends, probes and GeoJSON properties
   * @param {Function} [options.resolveImage] - `(id, engine)`: makes an image the style
   *   names (`icon-image`) when the map doesn't have it, e.g. with `engine.addShape()`;
   *   may be async. Images named after icon classes (`'las la-car'`) are made anyway
   *   (see `addIcon()`)
   * @param {Object<string, *>} [options.globalState] - initial values of global state
   *   variables (`['global-state', name]` in the styles), set once the style is loaded,
   *   over the defaults of its `state` (see `setGlobalState()`)
   * @param {ReturnType<typeof createEventBus>} [options.eventBus] - event bus of the
   *   application (`createEventBus()` of `@kalisio/common-core/runtime`) the engine
   *   emits on, instead of its own; `destroy()` then leaves it alive
   *
   * @example
   * const engine = new MapEngine(containerRef.value, {
   *   style: 'https://demotiles.maplibre.org/style.json',
   *   center: [2.3522, 48.8566],
   *   zoom: 10,
   * });
   */
  constructor (container, options = {}) {
    // Checked first: an invalid plugin must not leave a map behind
    const plugins = this._resolvePlugins(options)

    // ── Step 1: Initialize MapLibre GL ───────────────────────────────────────
    // Before the map: its first requests (style, tiles) already go through them
    this._connections = new ConnectionRegistry(options.connections ?? {}, { request: options.request })
    const preparingConnections = this._connections.prepare()
    this._map = new MapLibreMap({
      container,
      style: options.style ?? 'https://demotiles.maplibre.org/style.json',
      center: options.center ?? [0, 0],
      zoom: options.zoom ?? 2,
      minZoom: options.minZoom,
      maxZoom: options.maxZoom,
      transformRequest: (url, resourceType) => this._transformRequest(url, resourceType, options.transformRequest)
    })

    // Images named by the style but missing: made on demand (icon classes, application)
    this._pendingImages = new Map()
    const resolveImage = (id) => this._resolveMissingImage(id, options.resolveImage)
    if (typeof this._map.setMissingStyleImageResolver === 'function') this._map.setMissingStyleImageResolver(resolveImage)
    // `_resolveMissingImage()` logs its own failures
    else this._map.on('styleimagemissing', ({ id }) => { resolveImage(id).catch(() => {}) })

    // Optional Controls
    if (options.navigationControl !== false) {
      this._map.addControl(new NavigationControl(), 'top-right')
    }
    if (options.scaleControl === true) {
      this._map.addControl(new ScaleControl(), 'bottom-left')
    }

    // ── Step 2: Instantiate Subsystems ───────────────────────────────────────
    this._ownsEventBus = !options.eventBus
    this._eventBus = options.eventBus ?? createEventBus()
    this._stateManager = new StateManager()
    // LayerManager never receives the StateManager instance itself, only a
    // frozen read-only view of the state it actually needs.
    const state = this._stateManager
    this._layerManager = new LayerManager(Object.freeze({
      map: this._map,
      getTime: () => state.getTime(),
      getAppDefaultStyle: () => state.getAppDefaultStyle(),
      // MapLibre's own object, updated in place: the styles evaluated in
      // JavaScript read the same values as MapLibre
      getGlobalState: () => this._map.getGlobalState?.()
    }), {
      plugins,
      beforeId: options.layersBeforeId,
      transformValues: options.transformValues,
      // Without a connection of their own, the requests still get the retries
      resolveConnection: (source) => this._connections.resolve(source) ?? this._connections.anonymous,
      onLayerError: (layerId, error) => this._eventBus.emit('layer:error', {
        layerId,
        message: error instanceof Error ? error.message : String(error),
        cause: error instanceof Error ? error : undefined
      })
    })
    this._offUnauthorized = this._connections.onUnauthorized((event) => {
      this._eventBus.emit('connection:unauthorized', event)
    })

    // ── Step 3: Deferred Post-load Initialization ───────────────────────────
    // Ready once the style is loaded AND the connection credentials are
    // known, so that the sources of the layers added from then on are
    // requested with them (see `HttpClient.authorizeSync()`)
    const loaded = new Promise((resolve) => { this._map.once('load', resolve) })
    this._ready = new Promise((resolve) => {
      Promise.all([loaded, preparingConnections])
        .then(() => {
          if (this._destroyed) return // never ready
          // No layer yet: nothing else to update
          for (const [name, value] of Object.entries(options.globalState ?? {})) this._map.setGlobalStateProperty(name, value)
          this._isReady = true
          resolve()
          this._eventBus.emit('engine:ready')
        })
        .catch(error => console.error('[MapEngine] Initialization failed:', error))
    })

    // ── Step 4: Engine plugins ───────────────────────────────────────────────
    this._setupPlugins(plugins)

    // ── Step 5: MapLibre → EventBus Event Bridging ───────────────────────────
    this._bridgeMapLibreEvents()
  }

  /**
   * Resolved once the map style is loaded (same moment as `'engine:ready'`).
   * `addLayer()` waits for it, so layers can be added right after construction.
   * @returns {Promise<void>}
   */
  whenReady () {
    return this._ready
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  /**
   * Releases all engine resources.
   * Must be called in the `onUnmounted()` hook of the parent Vue component.
   *
   * @emits `'engine:destroy'`
   */
  destroy () {
    this._eventBus.emit('engine:destroy')
    clearTimeout(this._legendTimer)
    this._legendChanges = null

    for (const { plugin, destroy } of [...this._plugins.values()].reverse()) {
      try {
        destroy?.()
      } catch (error) {
        console.error(`[MapEngine] Plugin "${plugin.name}" failed to clean up:`, error)
      }
    }
    this._plugins.clear()
    this._layerManager.destroy()
    this._destroyed = true
    this._offUnauthorized()
    this._connections.destroy()
    if (this._ownsEventBus) this._eventBus.destroy()
    this._map.remove()
  }

  /**
   * Notifies MapLibre of a container size change.
   */
  resize () {
    this._map.resize()
  }

  // ── Event Management (VueJS API) ───────────────────────────────────────────

  /**
   * Subscribes a callback to an engine event. Each call is an independent
   * subscription, even for a callback already subscribed.
   * @param {string} event - event type
   * @param {(event: { type: string, timestamp: number, data: * }) => void} callback -
   *   called on each emission with the event; its payload is `event.data`
   * @returns {() => void} removes this subscription only
   * @throws {Error} once the engine is destroyed
   */
  on (event, callback) {
    return this._eventBus.on(event, callback)
  }

  /**
   * Subscribes a callback to the next emission of an engine event only.
   * @param {string} event - event type
   * @param {(event: { type: string, timestamp: number, data: * }) => void} callback
   * @returns {() => void} removes this subscription (if not called yet)
   * @throws {Error} once the engine is destroyed
   */
  once (event, callback) {
    return this._eventBus.once(event, callback)
  }

  /**
   * Removes the first subscription of a callback to an event (prefer the
   * function returned by `on()`).
   * @param {string} event - event type
   * @param {Function} callback - exact reference of the subscribed callback
   */
  off (event, callback) {
    this._eventBus.off(event, callback)
  }

  // ── Plugins ────────────────────────────────────────────────────────────────

  /**
   * @param {string} name
   * @returns {Object | undefined} the API of an engine plugin (e.g. `'popups'`,
   *   `'selection'`, `'draw'`), `undefined` if it isn't installed
   */
  getPlugin (name) {
    return this._plugins.get(name)?.api
  }

  /**
   * @param {string} name
   * @returns {boolean} whether a plugin (engine or layer part) is installed
   */
  hasPlugin (name) {
    return this._plugins.has(name) || this._layerManager.getRegistry().hasPlugin(name)
  }

  // ── Layer Management ───────────────────────────────────────────────────────

  /**
   * **Main entry point for adding a layer.**
   *
   * The layer takes its place in the layer order when `addLayer()` is called
   * (on top by default), whatever the order its loading completes in.
   *
   * @param {Object} definition - layer definition, see `normalizeLayerDefinition()`
   *   (`./layers/definition.js`) for the schema
   * @param {{ position?: 'top' | 'bottom' | { above: string } | { below: string } }} [options]
   * @returns {Promise<void>}
   * @emits `'layer:added'` `{ layerId, layerType, renderer }` on success
   * @emits `'layer:error'` `{ layerId, message, cause }` on failure (invalid definition included)
   */
  async addLayer (definition, options = {}) {
    const id = definition?.id
    try {
      // Only yield when the style isn't loaded yet: once loaded, the layer
      // must be registered synchronously so that calls made right after
      // `addLayer()` (visibility, filters...) find it
      if (!this._isReady) await this._ready
      const layer = await this._layerManager.add(definition, options)

      this._eventBus.emit('layer:added', {
        layerId: id,
        layerType: layer.definition.type,
        renderer: layer.renderer
      })
      this._legendChanged(id)
    } catch (error) {
      this._eventBus.emit('layer:error', {
        layerId: id,
        message: error instanceof Error ? error.message : String(error),
        cause: error instanceof Error ? error : undefined
      })

      throw error
    }
  }

  /**
   * Removes a layer from the engine and releases its resources.
   * @param {string} id
   * @emits `'layer:removed'`
   */
  removeLayer (id) {
    this._layerManager.remove(id)
    this._eventBus.emit('layer:removed', { layerId: id })
    this._legendChanged(id)
  }

  /**
   * Modifies the visibility of a layer. A layer added hidden is initialized
   * (MapLibre source, first data request) when first shown.
   * @param {string} id
   * @param {boolean} visible
   * @returns {Promise<void>} resolved once applied (a failure is reported by `'layer:error'`)
   * @emits `'layer:visibility'`
   * @emits `'layer:error'` if the layer fails to initialize or load its data
   */
  setLayerVisibility (id, visible) {
    const applying = this._layerManager.setVisibility(id, visible)
    this._eventBus.emit('layer:visibility', { layerId: id, visible })
    this._legendChanged(id)
    return Promise.resolve(applying).catch(() => {}) // reported as 'layer:error'
  }

  /**
   * @param {string} id
   * @returns {Object | undefined} the normalized (frozen) definition of a layer
   */
  getLayerDefinition (id) {
    return this._layerManager.getLayer(id)?.definition
  }

  /**
   * Selects a vertical level for a multi-level layer.
   * @param {string} id
   * @param {number} level
   */
  setLayerLevel (id, level) {
    return this._layerManager.setLayerLevel(id, level)
  }

  // ── Layer order ────────────────────────────────────────────────────────────

  /**
   * @returns {string[]} business layer ids, bottom to top
   */
  getLayerOrder () {
    return this._layerManager.getLayersOrder()
  }

  /**
   * Moves a layer in the layer order.
   * @param {string} id
   * @param {'top' | 'bottom' | { above: string } | { below: string }} position
   * @emits `'layer:order'` `{ order }` if the layer moved
   */
  moveLayer (id, position) {
    if (this._layerManager.moveLayer(id, position)) {
      this._eventBus.emit('layer:order', { order: this.getLayerOrder() })
      this._legendChanged()
    }
  }

  /**
   * Reorders every layer at once.
   * @param {string[]} ids - every layer id, bottom to top
   * @emits `'layer:order'` `{ order }`
   */
  setLayerOrder (ids) {
    this._layerManager.setLayersOrder(ids)
    this._eventBus.emit('layer:order', { order: this.getLayerOrder() })
    this._legendChanged()
  }

  // ── Feature interaction ────────────────────────────────────────────────────

  /**
   * Makes a layer's features clickable (or not). Layers are not clickable
   * unless their definition sets `interaction.clickable` or `interaction.popup`.
   * @param {string} id
   * @param {boolean} clickable
   */
  setLayerClickable (id, clickable) {
    this._layerManager.setClickable(id, clickable)
  }

  /**
   * Features of the clickable layers rendered under a screen position.
   * @param {[number, number]} point - pixels, relative to the map container
   * @returns {{ layerId: string, feature: Object }[]} top-most first
   */
  getFeaturesAt (point) {
    return this._layerManager.pickFeatures(point).map(({ layerId, feature }) => ({ layerId, feature }))
  }

  // ── Probing ────────────────────────────────────────────────────────────────

  /**
   * Ids of the layers whose data can be probed (e.g. Kazarr-backed layers).
   * @returns {string[]}
   */
  getProbeableLayers () {
    return this._layerManager.getProbeableLayerIds()
  }

  /**
   * Values of a layer's dataset at a geographic position, for the layer's
   * current time and level.
   * @param {string} layerId
   * @param {[number, number]} lngLat
   * @param {Object} [options] - overrides of the probe request (`variable`, `level`, `time`...)
   * @param {{ signal?: AbortSignal }} [requestOptions] - `signal` cancels the request
   * @returns {Promise<{ time: string | null, values: { name: string, value: *, label?: string, units?: string }[], response: Object }>}
   * @throws {Error} if the layer doesn't exist or can't be probed, or the request fails
   */
  async probe (layerId, lngLat, options = {}, requestOptions = {}) {
    return this._layerManager.probe(layerId, lngLat, options, requestOptions)
  }

  // ── Connections ────────────────────────────────────────────────────────────

  /**
   * Registers (or replaces) a named connection, used by the layers added
   * afterwards. Resolves once its credentials are known.
   * @param {string} name
   * @param {import('./connections/HttpClient.js').HttpClient} client
   * @returns {Promise<void>}
   */
  async registerConnection (name, client) {
    this._connections.register(name, client)
    try {
      await client.prepare?.()
    } catch (error) {
      console.error(`[MapEngine] Cannot prepare the credentials of connection "${name}":`, error)
    }
  }

  /**
   * @param {string} name
   * @returns {import('./connections/HttpClient.js').HttpClient | undefined}
   */
  getConnection (name) {
    return this._connections.get(name)
  }

  // ── Temporal Management ────────────────────────────────────────────────────

  /**
   * **Temporal update of a layer.**
   *
   * @param {Date} time - new temporal instant
   * @param {string[]} ids - array of layer identifiers
   * @returns {Promise<void>}
   * @emits `'time:changed'`
   * @emits `'time:applied'`
   */
  async setTime (time, ids = null) {
    this._stateManager.setTime(time)
    this._eventBus.emit('time:changed', { time })

    await this._layerManager.setTime(time, ids)
    this._eventBus.emit('time:applied', { time, layerIds: ids })
  }

  // ── Global state ───────────────────────────────────────────────────────────

  /**
   * Sets global state variables: the values the styles read with
   * `['global-state', name]` (paint, layout, filters of the style layers, the
   * expressions of the layer filters). A style written once is then driven by
   * these variables (a threshold, a highlighted category, a display mode...)
   * without being applied again.
   *
   * MapLibre redraws its layers itself; the renderers evaluating the style in
   * JavaScript (Three.js, deck.gl, color ramps of the fields) are restyled, and
   * the legends of the layers reading a changed variable are updated.
   * The variables are shared by the whole map: prefix the names of a
   * variable meant for one layer (e.g. `'stations:highlight'`).
   *
   * @param {string | Object<string, *>} name - the variable, or `{ name: value }` for several
   * @param {*} [value] - its value (JSON-like); `null` (or `undefined`) resets it to the
   *   default of the style's `state`
   * @returns {Promise<void>} resolved once the layers are restyled
   * @emits `'globalstate:changed'` `{ values, layerIds }` — the changed variables and their
   *   new values, the layers reading them — if a value changed
   * @example
   * engine.setGlobalState('highlight', 'station')
   * engine.setGlobalState({ minLevel: 2, unit: 'km' })
   */
  async setGlobalState (name, value) {
    const values = typeof name === 'string' ? { [name]: value } : (name ?? {})
    await this._ready
    if (this._destroyed) return
    const state = this._map.getGlobalState()
    const changed = []
    for (const [variable, newValue] of Object.entries(values)) {
      const before = JSON.stringify(state[variable])
      this._map.setGlobalStateProperty(variable, newValue ?? null)
      if (JSON.stringify(state[variable]) !== before) changed.push(variable)
    }
    if (changed.length === 0) return
    const layerIds = await this._layerManager.globalStateChanged(changed)
    if (this._destroyed) return
    this._eventBus.emit('globalstate:changed', {
      values: Object.fromEntries(changed.map(variable => [variable, state[variable]])),
      layerIds
    })
    for (const layerId of layerIds) this._legendChanged(layerId)
  }

  /**
   * @param {string} [name]
   * @returns {*} the value of a global state variable, or (without a name) every
   *   variable `{ name: value }` (a copy) — the defaults of the style's `state` included
   */
  getGlobalState (name) {
    const state = this._map.getGlobalState?.() ?? {}
    return name === undefined ? { ...state } : state[name]
  }

  // ── Cross-filtering ────────────────────────────────────────────────────────

  /**
   * **Activates or deactivates a named sub-filter.**
   *
   * @param {string} layerId - target layer identifier
   * @param {string} filterId - business identifier of the filter
   * @param {boolean} active - whether the filter should be active
   * @emits `'filter:active'`
   */
  setFilterActive (layerId, filterId, active) {
    this._layerManager.setFilterActive(layerId, filterId, active)

    this._eventBus.emit('filter:active', {
      layerId,
      filterId,
      active
    })
    this._legendChanged(layerId)
  }

  /**
   * The current business filters of a layer, in order: those of its
   * definition, as changed by `addFilter()`, `removeFilter()`, `updateFilter()`
   * and `setFilterActive()`.
   * @param {string} layerId
   * @returns {Object[]} frozen copies `{ id, name?, expression, active, style? }`, empty for an unknown layer
   */
  getLayerFilters (layerId) {
    return (this._layerManager.getLayer(layerId)?.getFilters() ?? []).map(filter => Object.freeze({ ...filter }))
  }

  /**
   * **Adds a named sub-filter to a layer**, without reloading its data. The
   * features it matches are drawn with the layer style merged with the
   * filter's own (`style`), as for the filters of the definition.
   *
   * @example
   * await engine.addFilter('stations', { id: 'alerts', name: 'Alerts', expression: ['>', ['get', 'level'], 2], style: [{ type: 'circle', paint: { 'circle-color': 'red' } }] })
   * @param {string} layerId
   * @param {{ id: string, name?: string, expression: Array, active?: boolean, style?: Object[] }} filter
   * @param {{ position?: number }} [options] - index among the filters of the layer (default: last).
   *   The filters are drawn in order
   * @returns {Promise<void>} resolved once the layer is redrawn (a failure is also emitted as `'layer:error'`)
   * @throws {import('./layers/definition.js').LayerDefinitionError} if the filter is invalid or its id already used
   * @emits `'filter:added'`
   */
  addFilter (layerId, filter, options) {
    if (!this._layerManager.getLayer(layerId)) return this._layerManager.addFilter(layerId, filter, options)
    const added = this._layerManager.addFilter(layerId, filter, options)
    const current = this._layerManager.getLayer(layerId).getFilters().find(item => item.id === filter.id)
    this._eventBus.emit('filter:added', { layerId, filter: Object.freeze({ ...current }) })
    this._legendChanged(layerId)
    return added
  }

  /**
   * **Removes a named sub-filter of a layer**, and the style applied to it.
   * Without filters left, every feature of the layer is drawn with its style.
   * @param {string} layerId
   * @param {string} filterId
   * @returns {Promise<void>} resolved once the layer is redrawn
   * @emits `'filter:removed'`
   */
  removeFilter (layerId, filterId) {
    const existed = this._layerManager.getLayer(layerId)?.getFilters().some(filter => filter.id === filterId)
    const removed = this._layerManager.removeFilter(layerId, filterId)
    if (existed) {
      this._eventBus.emit('filter:removed', { layerId, filterId })
      this._legendChanged(layerId)
    }
    return removed
  }

  /**
   * **Changes a named sub-filter of a layer**, keeping its place.
   * @param {string} layerId
   * @param {string} filterId
   * @param {{ name?: string, expression?: Array, active?: boolean, style?: Object[] }} changes - `style`: the
   *   filter's own style (a style applied with `applyStyle()` keeps priority until `resetStyle()`)
   * @returns {Promise<void>} resolved once the layer is redrawn
   * @throws {Error} if the filter doesn't exist or the changed filter is invalid
   * @emits `'filter:updated'`
   */
  updateFilter (layerId, filterId, changes) {
    if (!this._layerManager.getLayer(layerId)) return this._layerManager.updateFilter(layerId, filterId, changes)
    const updated = this._layerManager.updateFilter(layerId, filterId, changes)
    const current = this._layerManager.getLayer(layerId).getFilters().find(item => item.id === filterId)
    this._eventBus.emit('filter:updated', { layerId, filter: Object.freeze({ ...current }) })
    this._legendChanged(layerId)
    return updated
  }

  // ── Multi-dimensional ──────────────────────────────────────────────────────

  /**
   * Returns the coordinate dimensions of a multi-dimensional (Kazarr-backed)
   * layer, by name (e.g. `latitude`, `step`, `valid_time`): `{ dimensions, shape, attributes, value? }`.
   * @param {string} layerId
   * @returns {Promise<Object>}
   */
  async getCoordinates (layerId) {
    return await this._layerManager.getCoordinates(layerId)
  }

  /**
   * Returns the available data variables of a multi-dimensional
   * (Kazarr-backed) layer, e.g. `['temperature', 'wind_speed']`.
   * @param {string} layerId
   * @returns {Promise<string[]>}
   */
  async getVariables (layerId) {
    return await this._layerManager.getVariables(layerId)
  }

  /**
   * Time extent of the dataset of a multi-dimensional (Kazarr-backed) layer,
   * e.g. to bound a time slider.
   * @param {string} layerId
   * @returns {Promise<{ min: Date, max: Date } | null>} `null` if unknown
   */
  async getTimeBounds (layerId) {
    return await this._layerManager.getTimeBounds(layerId)
  }

  /**
   * Returns the values and metadata of one coordinate dimension of a
   * multi-dimensional (Kazarr-backed) layer.
   * @param {string} layerId
   * @param {string} coordinateName - e.g. `'level'`, `'time'`
   * @returns {Promise<{ values: Array, metadata: Object }>}
   */
  async getCoordinate (layerId, coordinateName) {
    return await this._layerManager.getCoordinate(layerId, coordinateName)
  }

  // ── Style Management ───────────────────────────────────────────────────────

  /**
   * Defines the application default style: the style of the `vector` layers
   * added afterwards without a style of their own (instead of the built-in
   * `DEFAULT_STYLE`).
   * @param {Object[] | null} style - MapLibre style layers `[{ type, paint, layout, filter }]`
   * @throws {Error} if it isn't MapLibre style layers
   */
  defineDefaultStyle (style) {
    const problems = validateStyleLayers(style, 'default style', { types: ['fill', 'line', 'symbol', 'circle', 'heatmap', 'fill-extrusion'] })
    if (problems.length > 0) throw new Error(`[MapEngine] Invalid default style: ${problems.join('; ')}`)
    this._stateManager.setAppDefaultStyle(style)
    this._legendChanged()
  }

  /**
   * Applies a style to a layer, or to one of its filters (merged over the
   * layer style, by layer type).
   * @param {string} layerId
   * @param {Object[]} style - MapLibre style layers `[{ type, paint, layout, filter }]`
   * @param {string} [filterId]
   * @returns {Promise<void>} resolved once the layer is redrawn (a failure is
   *   also emitted as `'layer:error'`)
   * @throws {Error} if it isn't MapLibre style layers the layer can draw
   */
  applyStyle (layerId, style, filterId = null) {
    const applied = this._layerManager.applyStyle(layerId, style, filterId)
    this._legendChanged(layerId)
    return applied
  }

  /**
   * Drops a style applied with `applyStyle()`, back to the definition's own style.
   * @param {string} layerId
   * @param {string} [filterId]
   * @returns {Promise<void>} resolved once the layer is redrawn
   */
  resetStyle (layerId, filterId = null) {
    const reset = this._layerManager.resetStyle(layerId, filterId)
    this._legendChanged(layerId)
    return reset
  }

  // ── Map Navigation ─────────────────────────────────────────────────────────

  /**
   * Animates the camera to a new center/zoom.
   * @param {number} lon
   * @param {number} lat
   * @param {number} [zoom]
   * @param {Object} [options] - extra `maplibregl.Map#flyTo` options (merged in, override `center`/`zoom`)
   */
  flyTo (lon, lat, zoom, options = {}) {
    this._map.flyTo({
      center: [lon, lat],
      zoom,
      ...options
    })
  }

  /**
   * Fits the camera to a layer's bounds.
   * No-op (with a console warning) if the layer isn't found or its adapter
   * can't compute bounds (see `LayerAdapter.getBounds()`).
   * @param {string} layerId
   * @param {Object} [options] - passed through to `maplibregl.Map#fitBounds`
   */
  flyToLayer (layerId, options = {}) {
    const bounds = this._layerManager.getLayerBounds(layerId)
    if (bounds) {
      this._map.fitBounds(bounds, options)
    } else {
      console.warn(`[MapEngine] Cannot fly to layer "${layerId}" — bounds not available.`)
    }
  }

  /**
   * @param {[[number, number], [number, number]]} bounds
   * @param {Object} [options]
   */
  fitBounds (bounds, options = {}) {
    this._map.fitBounds(bounds, options)
  }

  /**
   * @returns {[[number, number], [number, number]]}
   */
  getBounds () {
    const bounds = this._map.getBounds()
    return [
      [bounds.getWest(), bounds.getSouth()],
      [bounds.getEast(), bounds.getNorth()]
    ]
  }

  /** @param {number} zoom */
  setZoom (zoom) {
    this._map.setZoom(zoom)
  }

  /** @returns {number} */
  getZoom () {
    return this._map.getZoom()
  }

  /**
   * @param {number} lon
   * @param {number} lat
   */
  setCenter (lon, lat) {
    this._map.setCenter([lon, lat])
  }

  /** @returns {[number, number]} */
  getCenter () {
    const center = this._map.getCenter()
    return [center.lng, center.lat]
  }

  // ── Images ─────────────────────────────────────────────────────────────────

  /**
   * Adds an image to the map, for the `icon-image` of the style layers (in
   * addition to the images of the base map sprite).
   * @param {string} id
   * @param {HTMLImageElement | ImageBitmap | ImageData | { width: number, height: number, data: Uint8Array | Uint8ClampedArray }} image
   * @param {{ pixelRatio?: number, sdf?: boolean }} [options] - `sdf`: a single-color
   *   icon, colored by `icon-color`
   */
  addImage (id, image, options = {}) {
    const existing = this._map.getImage(id)
    const { width, height } = image
    // MapLibre updates an image of the same size and kind only
    if (existing && existing.data?.width === width && existing.data?.height === height && Boolean(existing.sdf) === Boolean(options.sdf) &&
      (existing.pixelRatio ?? 1) === (options.pixelRatio ?? 1)) {
      this._map.updateImage(id, image)
    } else {
      if (existing) this._map.removeImage(id)
      this._map.addImage(id, image, options)
    }
    setImageSource(this._map, id, null)
    this._legendChanged()
  }

  /**
   * Adds the image of a `@kalisio/common-graphics` shape, for the `icon-image`
   * of the style layers. The legend draws the shape itself.
   * @example
   * await engine.addShape('alert', { shape: 'triangle', color: '#d32f2f', radius: 14, stroke: { color: 'white', width: 2 }, icon: { classes: 'las la-exclamation', color: 'white', size: 14 } })
   * engine.applyStyle('stations', [{ type: 'symbol', layout: { 'icon-image': 'alert' } }])
   * @param {string} id - image name
   * @param {Object} options - `ShapeFactory` options: `{ shape, color, opacity, radius | size,
   *   stroke: { color, width, opacity }, icon: { classes | url, color, size }, text: { label, color, size } }`.
   *   The icon classes give the sprite image of the same name (`'las la-car'` → `car-solid`),
   *   else the glyph of the icon font loaded by the page
   * @param {{ pixelRatio?: number }} [rendering] - `window.devicePixelRatio` by default
   * @returns {Promise<string>} the image name
   */
  async addShape (id, options, rendering) {
    const { image, pixelRatio } = await renderShape(this._map, options, rendering)
    if (this._destroyed) return id
    this.addImage(id, image, { pixelRatio })
    setImageSource(this._map, id, { shape: options })
    return id
  }

  /**
   * Adds the image of icon classes (Line Awesome, Font Awesome...), for the
   * `icon-image` of the style layers: the image of the map sprite of the same name
   * (`'las la-car'` → `car-solid`, as in the Line Awesome sprite), else the glyph
   * of the icon font loaded by the page. Without a color, the icon is colored by
   * the style (`icon-color`).
   *
   * Images named after icon classes are also added when the style needs them:
   * `'icon-image': 'las la-car'` works without calling this method.
   * @param {string} id - image name, the icon classes by default
   * @param {Object} [options]
   * @param {string} [options.classes=id]
   * @param {string} [options.color] - a colored icon rather than one colored by `icon-color`
   * @param {number} [options.size=24] - size of an icon font glyph, in pixels
   * @param {number} [options.pixelRatio] - `window.devicePixelRatio` by default
   * @returns {Promise<string | null>} the image name, `null` without image nor glyph
   *   for the classes (the icon font isn't loaded by the page)
   */
  async addIcon (id, options = {}) {
    const classes = options.classes ?? id
    const rendered = await renderIcon(this._map, classes, options)
    if (this._destroyed) return null
    if (!rendered) {
      console.warn(`[MapEngine] No sprite image nor icon font glyph for the icon classes "${classes}"`)
      return null
    }
    this.addImage(id, rendered.image, { pixelRatio: rendered.pixelRatio, sdf: rendered.sdf })
    setImageSource(this._map, id, { icon: { classes, color: options.color, size: options.size } })
    return id
  }

  /**
   * @param {string} id
   * @returns {boolean} whether the map has an image (base map sprite or `addImage()`)
   */
  hasImage (id) {
    return this._map.hasImage(id)
  }

  /** @param {string} id */
  removeImage (id) {
    if (this._map.hasImage(id)) this._map.removeImage(id)
    setImageSource(this._map, id, null)
  }

  /**
   * Makes an image the style needs: by the application (`resolveImage` option),
   * else from its name when it is icon classes.
   * @returns {Promise<void>}
   */
  _resolveMissingImage (id, resolveImage) {
    if (!this._pendingImages.has(id)) {
      const pending = (async () => {
        try {
          if (resolveImage) await resolveImage(id, this)
          if (!this._destroyed && !this._map.hasImage(id) && isIconClasses(id)) await this.addIcon(id)
        } catch (error) {
          console.warn(`[MapEngine] Cannot make the "${id}" image:`, error.message ?? error)
        } finally {
          this._pendingImages.delete(id)
        }
      })()
      this._pendingImages.set(id, pending)
    }
    return this._pendingImages.get(id)
  }

  // ── Legend ─────────────────────────────────────────────────────────────────

  /**
   * Legends of the layers, top-most layer first, in the KDK legend format
   * (see `./legend/`): the `legend` of each layer definition,
   * or derived from the layer style, with symbols as KDK shapes and SVG.
   * @param {{ scope?: 'all' | 'screen' }} [options] - `'all'` (default): every
   *   legend item; `'screen'`: what is displayed — visible layers within their
   *   zoom range, active filters, and only the items whose features are rendered
   *   in the current view. `'legend:changed'` tells when to ask again.
   * @returns {Promise<import('./legend/index.js').LayerLegend[]>}
   */
  getLegend (options) {
    return this._layerManager.getLegend(options)
  }

  /**
   * @param {string} layerId
   * @param {{ scope?: 'all' | 'screen' }} [options] - see `getLegend()`
   * @returns {Promise<import('./legend/index.js').LayerLegend | null>} `null` if the
   *   layer has no legend (or nothing displayed, for the screen scope)
   */
  getLayerLegend (layerId, options) {
    return this._layerManager.getLayerLegend(layerId, options)
  }

  // ── Private Methods ────────────────────────────────────────────────────────

  /**
   * Notes a change of the legends, emitted once the changes of the same
   * moment are gathered.
   * @param {string | null} [layerId] - the layer whose legend changed, `null` for all of them
   * @param {'all' | 'screen'} [scope] - `'screen'`: only the screen legend changed (the view moved)
   * @emits `'legend:changed'` `{ layerIds, scope }`
   */
  _legendChanged (layerId = null, scope = 'all') {
    if (this._destroyed) return
    const changes = (this._legendChanges ??= { layerIds: new Set(), all: false, scope: 'screen' })
    if (layerId === null) changes.all = true
    else changes.layerIds.add(layerId)
    if (scope === 'all') changes.scope = 'all'
    clearTimeout(this._legendTimer)
    this._legendTimer = setTimeout(() => {
      const { layerIds, all, scope } = this._legendChanges ?? {}
      this._legendChanges = null
      if (!layerIds) return
      this._eventBus.emit('legend:changed', { layerIds: all ? null : [...layerIds], scope })
    }, LEGEND_DELAY)
  }

  /**
   * Bridges native MapLibre events to the typed event bus.
   */
  _bridgeMapLibreEvents () {
    this._map.on('movestart', () => {
      this._eventBus.emit('map:movestart')
    })

    this._map.on('moveend', () => {
      const center = this._map.getCenter()
      this._eventBus.emit('map:moveend', {
        center: [center.lng, center.lat],
        zoom: this._map.getZoom()
      })
    })

    this._map.on('zoomstart', () => {
      this._eventBus.emit('map:zoomstart')
    })

    this._map.on('zoomend', () => {
      this._eventBus.emit('map:zoomend', { zoom: this._map.getZoom() })
    })

    // What the legends depend on, besides the engine's own calls
    this._map.on(INTERNAL_EVENTS.LAYER_DATA_UPDATED, (e) => this._legendChanged(e.layerId ?? null))
    this._map.on(INTERNAL_EVENTS.LAYER_LEGEND_UPDATED, (e) => this._legendChanged(e.layerId ?? null))
    this._map.on('moveend', () => {
      // The symbols are evaluated at the current zoom: a zoom change may change every legend
      const zoom = this._map.getZoom()
      this._legendChanged(null, zoom === this._lastZoom ? 'screen' : 'all')
      this._lastZoom = zoom
    })

    this._map.on('error', (e) => {
      this._eventBus.emit('engine:error', {
        message: e.error?.message ?? 'MapLibre internal error',
        cause: e.error
      })
    })
  }

  /**
   * MapLibre `transformRequest`: credentials of the connection matching the
   * url, then the application's own `transformRequest` (which wins).
   * @param {string} url
   * @param {string} resourceType
   * @param {Function} [userTransform]
   * @returns {Object | undefined} MapLibre `RequestParameters`
   */
  _transformRequest (url, resourceType, userTransform) {
    const fromConnection = this._connections?.transformRequest(url)
    const fromUser = userTransform?.(fromConnection?.url ?? url, resourceType)
    if (!fromConnection) return fromUser
    if (!fromUser) return fromConnection
    return {
      ...fromConnection,
      ...fromUser,
      headers: { ...fromConnection.headers, ...fromUser.headers }
    }
  }

  /**
   * The plugins to install: the application's, plus the default interaction
   * plugins it doesn't replace.
   * @param {Object} options - constructor options
   * @returns {Object[]}
   */
  _resolvePlugins (options) {
    const plugins = (options.plugins ?? []).map(checkPlugin)
    const names = new Set()
    for (const plugin of plugins) {
      if (names.has(plugin.name)) throw new Error(`[MapEngine] Plugin "${plugin.name}" is given twice.`)
      names.add(plugin.name)
    }
    const defaults = options.interactions === false
      ? []
      : [popupsPlugin(), selectionPlugin({ popup: options.popup ?? false })]
    return [...defaults.filter(plugin => !names.has(plugin.name)), ...plugins]
  }

  /**
   * Calls the `setup()` hook of the engine plugins, in order.
   * @param {Object[]} plugins
   */
  _setupPlugins (plugins) {
    const events = Object.freeze({
      on: (event, callback) => this._eventBus.on(event, callback),
      once: (event, callback) => this._eventBus.once(event, callback),
      off: (event, callback) => this._eventBus.off(event, callback),
      emit: (event, data) => this._eventBus.emit(event, data)
    })
    const layers = Object.freeze({
      pickFeatures: (point) => this._layerManager.pickFeatures(point),
      getDefinition: (id) => this._layerManager.getLayer(id)?.definition
    })
    const context = Object.freeze({
      map: this._map,
      events,
      layers,
      getPlugin: (name) => this.getPlugin(name),
      whenReady: () => this._ready
    })
    for (const plugin of plugins) {
      if (!plugin.setup) continue
      const { api, destroy } = plugin.setup(context) ?? {}
      this._plugins.set(plugin.name, { plugin, api, destroy })
    }
  }
}
