/**
 * @file index.js
 * @description Public entry point of the maplibre-engine package.
 *
 * Only the elements listed here are importable from the library; the
 * internal subsystems (layer manager, providers, managers of the shared
 * scenes...) remain private implementation details.
 *
 * Renderings and formats needing a heavy third-party library are optional
 * plugins exposed on their own sub-path, so that they are only installed and
 * bundled by the applications using them:
 *
 * - `@kalisio/maplibre-engine/three`  → `threeJsPlugin()` (`'threejs'` renderer of vector layers, needs `three`)
 * - `@kalisio/maplibre-engine/deckgl` → `deckGlPlugin()` (point clouds, meshes, needs `@deck.gl/*`)
 * - `@kalisio/maplibre-engine/kml`    → `kmlPlugin()` (KML data, needs `@loaders.gl/kml`)
 *
 * @example
 * import { MapEngine } from '@kalisio/maplibre-engine'
 *
 * const engine = new MapEngine(container, { center: [2.35, 48.85] })
 * engine.on('layer:added', ({ data }) => console.log('Layer added:', data.layerId))
 * await engine.addLayer({ id: 'stations', type: 'vector', source: { url: 'https://example.com/stations.geojson' } })
 *
 * @example
 * // Other renderers / heavy formats are opt-in plugins, on their own sub-path
 * import { threeJsPlugin } from '@kalisio/maplibre-engine/three'
 * const engine = new MapEngine(container, { plugins: [threeJsPlugin()] })
 */

// ─────────────────────────────────────────────────────────────────────────────
// The engine
// ─────────────────────────────────────────────────────────────────────────────

export { MapEngine } from './MapEngine.js'

// Connections: authenticated access to the services the layers fetch their data from
export { HttpClient } from './connections/HttpClient.js'
export { auth } from './connections/auth.js'

// Interaction plugins: popups and selection are installed by default (pass
// them in `options.plugins` to configure them), drawing is opt-in
export { popupsPlugin, selectionPlugin, drawPlugin, FEATURE_POPUP_ID } from './interactions/plugins.js'

// ─────────────────────────────────────────────────────────────────────────────
// Layer definitions and styles (e.g. to validate a form before `addLayer()`)
// ─────────────────────────────────────────────────────────────────────────────

export {
  normalizeLayerDefinition,
  inferSourceFormat,
  getUrlProtocol,
  LayerDefinitionError,
  TEMPORAL_STRATEGIES
} from './layers/definition.js'
export {
  validateStyleLayers,
  mergeStyleLayers,
  readStyleModel,
  toMapLibreLayer,
  DEFAULT_STYLE,
  STYLE_LAYER_TYPES,
  iconClassesToName,
  isIconClasses
} from './style/index.js'
export { normalizeUnit } from './data/units.js'

// ─────────────────────────────────────────────────────────────────────────────
// Writing a plugin (layer type, renderer, data provider, shared service)
// ─────────────────────────────────────────────────────────────────────────────

export { LayerRegistry } from './layers/LayerRegistry.js'
export { Layer } from './layers/Layer.js'
export { LayerAdapter, LAYER_ID_SEPARATOR } from './renderers/LayerAdapter.js'
export { MapLibreLayerAdapter } from './renderers/maplibre/MapLibreLayerAdapter.js'
