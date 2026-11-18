/**
 * @file LayerRegistry.js
 * @description Registry of everything a `LayerManager` knows how to build:
 * layer types (the representations, e.g. `'vector'`, `'field'`) and the
 * renderers drawing them, data providers (by source format) and shared
 * per-map services (e.g. the Three.js scene, the deck.gl overlay).
 *
 * The engine only registers by default what MapLibre renders on its own (see
 * `./corePlugin.js`). Anything requiring a heavy third-party library is
 * contributed by a plugin exposed on its own sub-path, so that an
 * application only installs and bundles what it actually uses:
 *
 * - `@kalisio/maplibre-engine/three`  → `threeJsPlugin()` (needs `three`)
 * - `@kalisio/maplibre-engine/deckgl` → `deckGlPlugin()` (needs `@deck.gl/*`, `@loaders.gl/las`)
 * - `@kalisio/maplibre-engine/kml`    → `kmlPlugin()` (needs `@loaders.gl/kml`)
 *
 * A plugin is a plain object `{ name, registerLayers (registry) }` (it may
 * also have a `setup (context)` hook, used by `MapEngine`, see
 * `../MapEngine.js`).
 */

export { getUrlProtocol } from './definition.js'

/**
 * @typedef {'dataset' | 'stream' | 'external'} DataMode
 * How a layer type gets its data:
 * - `'dataset'`: the `Layer` holds the whole dataset — inline `source.data`, or
 *   loaded once (and on each time change for the `'reload'` strategy) through the
 *   provider of `source.format` — and pushes it to its adapter (`setData()`)
 * - `'stream'`: the adapter itself requests the data it needs (per tile, per
 *   viewport) through the layer's provider, which is therefore required
 * - `'external'`: the rendering library loads `source.url`/`source.tiles` itself
 *   (MapLibre tiles, deck.gl tilesets): no provider
 *
 * @typedef {Object} LayerTypeDescriptor
 * @property {string} name - the `definition.type` it handles
 * @property {DataMode} [data='dataset']
 * @property {string} [datasetFormat] - response format asked to the provider for a
 *   `'dataset'` (e.g. `'geojson'`, given to `provider.get({ format })`)
 * @property {string | ((definition: Object, provider: Object | undefined) => string)} [temporalStrategy]
 *   - default strategy of a temporal layer of this type: `'reload'` | `'filter'` | `'renderer'`
 * @property {Object<string, (layer: import('./Layer.js').Layer) => import('../renderers/LayerAdapter.js').LayerAdapter>} [renderers]
 *   - adapter factories, by renderer name (`'maplibre'`, `'threejs'`, `'deckgl'`...)
 * @property {string} [defaultRenderer] - renderer used when `definition.renderer` isn't set
 *   (defaults to the first registered one)
 * @property {(source: Object) => string | undefined} [inferFormat] - infers `source.format` when
 *   not given (default: `inferSourceFormat()`, from the url scheme/extension or inline GeoJSON)
 * @property {string[]} [keys] - type-specific top-level definition keys (e.g. `'cluster'`)
 * @property {string[]} [styleTypes] - MapLibre layer types its style layers can have
 *   (e.g. `['raster']`), see `./style/model.js`; `[]`: no style
 * @property {Object[]} [defaultStyle] - style of a layer without one (default: none)
 * @property {'style'} [legend] - `'style'`: the legend of a layer without a `legend`
 *   definition is derived from its style (see `./legend/index.js`)
 * @property {(definition: Object) => string[]} [validate] - type-specific checks of the
 *   normalized definition, returning the problems found
 *
 * @typedef {Object} LayerPlugin
 * @property {string} name
 * @property {(registry: LayerRegistry) => void} [registerLayers]
 */

/**
 * Types, renderers and formats shipped as an optional plugin, used to turn a
 * silent "nothing happens" into an actionable error message.
 */
const DECKGL_HINT = 'deckGlPlugin() (from "@kalisio/maplibre-engine/deckgl")'
const THREEJS_HINT = 'threeJsPlugin() (from "@kalisio/maplibre-engine/three")'
const PLUGIN_HINTS = {
  types: { 'point-cloud': DECKGL_HINT, mesh: DECKGL_HINT },
  renderers: { deckgl: DECKGL_HINT, threejs: THREEJS_HINT },
  providers: { kml: 'kmlPlugin() (from "@kalisio/maplibre-engine/kml")' }
}

const DATA_MODES = ['dataset', 'stream', 'external']

export class LayerRegistry {
  /** @type {Map<string, LayerTypeDescriptor>} */
  _types = new Map()

  /** @type {Map<string, (definition: Object, options: { client: Object | null, transformValues?: import('../data/transform.js').ValueTransformFactory }) => Object>} */
  _providers = new Map()

  /** @type {Map<string, (map: import('maplibre-gl').Map) => Object>} */
  _services = new Map()

  /** @type {Set<string>} */
  _plugins = new Set()

  /**
   * Installs the layer part of a plugin (no-op if a plugin with the same name
   * is already installed, or if it has no `registerLayers()` hook).
   * @param {LayerPlugin} plugin
   * @returns {LayerRegistry}
   */
  use (plugin) {
    if (!plugin || typeof plugin !== 'object') {
      throw new Error('[LayerRegistry] A plugin must be an object { name, registerLayers?(registry), setup?(context) }.')
    }
    if (plugin.name && this._plugins.has(plugin.name)) return this
    if (plugin.registerLayers !== undefined && typeof plugin.registerLayers !== 'function') {
      throw new Error(`[LayerRegistry] Plugin "${plugin.name}": "registerLayers" must be a function.`)
    }
    plugin.registerLayers?.(this)
    if (plugin.name) this._plugins.add(plugin.name)
    return this
  }

  /** @param {string} name */
  hasPlugin (name) {
    return this._plugins.has(name)
  }

  // ── Layer types & renderers ────────────────────────────────────────────────

  /**
   * @param {LayerTypeDescriptor} descriptor
   */
  registerLayerType (descriptor) {
    if (!descriptor?.name) throw new Error('[LayerRegistry] A layer type must have a "name".')
    if (this._types.has(descriptor.name)) {
      throw new Error(`[LayerRegistry] Layer type "${descriptor.name}" is already registered.`)
    }
    const data = descriptor.data ?? 'dataset'
    if (!DATA_MODES.includes(data)) {
      throw new Error(`[LayerRegistry] Layer type "${descriptor.name}": invalid data mode "${data}", use one of ${DATA_MODES.join(', ')}.`)
    }
    this._types.set(descriptor.name, {
      keys: [],
      ...descriptor,
      data,
      renderers: { ...descriptor.renderers }
    })
  }

  /**
   * Adds (or replaces) a renderer of an already registered layer type — e.g.
   * the Three.js plugin adds a `'threejs'` renderer to the core `'vector'` type.
   * @param {string} typeName
   * @param {string} rendererName
   * @param {(layer: import('./Layer.js').Layer) => import('../renderers/LayerAdapter.js').LayerAdapter} create
   */
  registerRenderer (typeName, rendererName, create) {
    const type = this._types.get(typeName)
    if (!type) throw new Error(`[LayerRegistry] Cannot add a renderer to unknown layer type "${typeName}".`)
    if (typeof create !== 'function') throw new Error(`[LayerRegistry] Renderer "${rendererName}" of "${typeName}" must be a factory function.`)
    type.renderers[rendererName] = create
  }

  /**
   * @param {string} typeName
   * @returns {LayerTypeDescriptor | undefined}
   */
  getLayerType (typeName) {
    return this._types.get(typeName)
  }

  /**
   * @param {Object} definition - a (raw or normalized) definition
   * @returns {LayerTypeDescriptor} the layer type of `definition.type`
   * @throws {Error} if it isn't registered (with a hint when a plugin provides it)
   */
  resolveLayerType (definition) {
    const type = this._types.get(definition?.type)
    if (!type) {
      const hint = PLUGIN_HINTS.types[definition?.type]
      throw new Error(`[LayerRegistry] Unsupported layer type "${definition?.type}" (layer "${definition?.id}").` +
        (hint ? ` It is provided by a plugin: register ${hint}.` : ` Known types: ${[...this._types.keys()].join(', ')}.`))
    }
    return type
  }

  /**
   * @param {LayerTypeDescriptor} type
   * @param {Object} definition
   * @returns {{ name: string, create: Function }} the renderer drawing the layer:
   *   `definition.renderer`, else the type's default renderer
   * @throws {Error} if the type has no such renderer (with a hint when a plugin provides it)
   */
  resolveRenderer (type, definition) {
    const names = Object.keys(type.renderers)
    const name = definition.renderer ?? type.defaultRenderer ?? names[0]
    const create = type.renderers[name]
    if (!create) {
      const hint = PLUGIN_HINTS.renderers[name]
      throw new Error(`[LayerRegistry] Layer "${definition.id}": no "${name}" renderer for type "${type.name}".` +
        (hint ? ` It is provided by a plugin: register ${hint}.` : ` Available renderers: ${names.join(', ') || 'none'}.`))
    }
    return { name, create }
  }

  // ── Providers ──────────────────────────────────────────────────────────────

  /**
   * @param {string} format - `source.format` handled (e.g. `'kazarr'`, `'kml'`, `'geojson'`)
   * @param {(definition: Object, options: { client: Object | null }) => Object} create - `client`
   *   is the connection (`HttpClient`) the provider must fetch through, if any
   */
  registerProvider (format, create) {
    this._providers.set(format, create)
  }

  /**
   * @param {string} format
   * @returns {boolean}
   */
  hasProvider (format) {
    return this._providers.has(format)
  }

  /**
   * Instantiates the provider of `definition.source.format`.
   * @param {Object} definition - normalized definition
   * @param {{ client?: Object | null }} [options] - connection the provider fetches through
   * @returns {Object}
   * @throws {Error} if no provider handles the format (with a hint when a plugin does)
   */
  createProvider (definition, { client = null, transformValues } = {}) {
    const format = definition.source?.format
    const create = format && this._providers.get(format)
    if (create) return create(definition, { client, transformValues })
    if (PLUGIN_HINTS.providers[format]) {
      throw new Error(`[LayerRegistry] Format "${format}" (layer "${definition.id}") is provided by a plugin: register ${PLUGIN_HINTS.providers[format]}.`)
    }
    throw new Error(`[LayerRegistry] Layer "${definition.id}": ` + (format
      ? `no provider for format "${format}". Known formats: ${[...this._providers.keys()].join(', ')}.`
      : 'cannot tell the format of its source, set "source.format".'))
  }

  // ── Services ───────────────────────────────────────────────────────────────

  /**
   * Registers a shared, per-map service (instantiated lazily by `LayerManager`
   * the first time an adapter asks for it). If the instance has a `destroy()`
   * method, it is called when the `LayerManager` is destroyed.
   * @param {string} name
   * @param {(map: import('maplibre-gl').Map) => Object} create
   */
  registerService (name, create) {
    this._services.set(name, create)
  }

  /**
   * @param {string} name
   * @returns {((map: import('maplibre-gl').Map) => Object) | undefined}
   */
  getServiceFactory (name) {
    return this._services.get(name)
  }
}
