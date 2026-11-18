/**
 * @file three/index.js
 * @description `@kalisio/maplibre-engine/three` — Three.js rendering plugin.
 *
 * Adds a `'threejs'` renderer to `'vector'` layers (GeoJSON converted into a
 * shared Three.js scene, honoring the coordinates' altitude), used by the
 * layers whose definition sets `renderer: 'threejs'`. Requires the `three`
 * package to be installed by the application.
 *
 * @example
 * import { MapEngine } from '@kalisio/maplibre-engine'
 * import { threeJsPlugin } from '@kalisio/maplibre-engine/three'
 * const engine = new MapEngine(container, { plugins: [threeJsPlugin()] })
 */
import { ThreeJsSceneManager } from './ThreeJsSceneManager.js'
import { ThreeJsLayerAdapter } from './ThreeJsLayerAdapter.js'

/**
 * @returns {import('../../layers/LayerRegistry.js').LayerPlugin}
 */
export function threeJsPlugin () {
  return {
    name: 'threejs',
    registerLayers (registry) {
      registry.registerService('threejs', (map) => new ThreeJsSceneManager(map))
      registry.registerRenderer('vector', 'threejs', (layer) => new ThreeJsLayerAdapter(layer))
    }
  }
}

export { ThreeJsSceneManager, ThreeJsLayerAdapter }
