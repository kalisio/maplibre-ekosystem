/**
 * @file deckgl/index.js
 * @description `@kalisio/maplibre-engine/deckgl` — deck.gl rendering plugin.
 *
 * Adds the `'point-cloud'` (3D Tiles, LAS/LAZ: `source.url`) and `'mesh'`
 * (explicit `{ vertices, indices, values }` mesh: `source.data`) layer
 * types, drawn by the `'deckgl'` renderer. Requires `@deck.gl/core`,
 * `@deck.gl/layers`, `@deck.gl/geo-layers`, `@deck.gl/mesh-layers`,
 * `@deck.gl/maplibre` and `@loaders.gl/las` to be installed by the application.
 *
 * @example
 * import { MapEngine } from '@kalisio/maplibre-engine'
 * import { deckGlPlugin } from '@kalisio/maplibre-engine/deckgl'
 * const engine = new MapEngine(container, { plugins: [deckGlPlugin()] })
 */
import { DeckGlManager } from './DeckGlManager.js'
import { DeckGlLayerAdapter, POINT_CLOUD_FORMATS } from './DeckGlLayerAdapter.js'

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** deck.gl coordinate systems (its string constants, deck.gl >= 9.3) */
const COORDINATE_SYSTEMS = ['default', 'lnglat', 'meter-offsets', 'lnglat-offsets', 'cartesian']

/**
 * @returns {import('../../layers/LayerRegistry.js').LayerPlugin}
 */
export function deckGlPlugin () {
  const deckgl = (layer) => new DeckGlLayerAdapter(layer)
  return {
    name: 'deckgl',
    registerLayers (registry) {
      registry.registerService('deckgl', (map) => new DeckGlManager(map))
      // deck.gl loads the tileset/file itself (through the layer connection)
      registry.registerLayerType({
        name: 'point-cloud',
        data: 'external',
        // A LAS/LAZ file, else a 3D Tiles tileset (whatever the name of its json)
        inferFormat: (source) => /\.la[sz]$/i.test(String(source.url ?? '').split(/[?#]/)[0]) ? 'las' : '3d-tiles',
        styleTypes: ['circle'],
        renderers: { deckgl },
        validate: (definition) => {
          const problems = []
          if (!definition.source.url) problems.push('type "point-cloud" needs a "source.url"')
          const format = definition.source.format
          if (!POINT_CLOUD_FORMATS.includes(format)) problems.push(`"source.format" must be one of ${POINT_CLOUD_FORMATS.join(', ')}`)
          return problems
        }
      })
      // The mesh is given inline and pushed by the Layer like any dataset
      registry.registerLayerType({
        name: 'mesh',
        data: 'dataset',
        keys: ['placement'],
        styleTypes: ['color-relief'],
        renderers: { deckgl },
        validate: (definition) => {
          const mesh = definition.source.data
          const problems = []
          if (!isPlainObject(mesh) || !mesh.vertices || !mesh.indices) {
            problems.push('type "mesh" needs "source.data: { vertices, indices, values? }"')
          }
          const { placement } = definition
          if (placement !== undefined && !isPlainObject(placement)) {
            problems.push('"placement" must be an object { origin, coordinateSystem }')
          } else if (placement?.coordinateSystem !== undefined && !COORDINATE_SYSTEMS.includes(placement.coordinateSystem)) {
            const systems = COORDINATE_SYSTEMS.map(name => `"${name}"`).join(', ')
            problems.push(`"placement.coordinateSystem" must be one of ${systems}`)
          }
          return problems
        }
      })
    }
  }
}

export { DeckGlManager, DeckGlLayerAdapter }
