/**
 * @file kml/index.js
 * @description `@kalisio/maplibre-engine/kml` — KML data provider plugin.
 *
 * Lets `'vector'` layers load KML data (`source.format: 'kml'`, inferred from a
 * `kml://` or `.kml` url),
 * converted to GeoJSON. Requires `@loaders.gl/core` and `@loaders.gl/kml` to
 * be installed by the application.
 *
 * @example
 * import { MapEngine } from '@kalisio/maplibre-engine'
 * import { kmlPlugin } from '@kalisio/maplibre-engine/kml'
 * const engine = new MapEngine(container, { plugins: [kmlPlugin()] })
 */
import { KmlProvider } from './KmlProvider.js'

/**
 * @returns {import('../../layers/LayerRegistry.js').LayerPlugin}
 */
export function kmlPlugin () {
  return {
    name: 'kml',
    registerLayers (registry) {
      registry.registerProvider('kml', (definition, options) => new KmlProvider(definition, options))
    }
  }
}

export { KmlProvider }
