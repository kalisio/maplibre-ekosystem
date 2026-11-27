/**
 * @file corePlugin.js
 * @description Built-in plugin, always installed by `LayerManager`: the layer
 * types MapLibre renders on its own, without any extra rendering library.
 *
 * | Layer type  | Data       | Source                                   | Renderer `maplibre`        |
 * |-------------|------------|------------------------------------------|----------------------------|
 * | `vector`    | dataset    | inline GeoJSON, `geojson`/`kazarr` url    | `VectorLayerAdapter`       |
 * | `raster`    | external   | `tiles`, `wms` or TileJSON `url`         | `MapLibreLayerAdapter`     |
 * | `hillshade` | external   | `tiles` or TileJSON `url` (raster-dem)   | `MapLibreLayerAdapter`     |
 * | `field`     | stream     | `kazarr://` url (gridded scalar field)   | `GriddedFieldLayerAdapter` |
 * | `vector-tiles` | external | `tiles` or TileJSON `url` (MVT), `layer` | `VectorTileLayerAdapter` |
 *
 * Providers: `geojson` (file download), `kazarr`. Other renderers and types
 * come from the optional plugins (`/three`, `/deckgl`, `/kml`).
 */
import { MapLibreLayerAdapter } from '../renderers/maplibre/MapLibreLayerAdapter.js'
import { VectorLayerAdapter } from '../renderers/maplibre/VectorLayerAdapter.js'
import { GriddedFieldLayerAdapter, FIELD_RENDERINGS } from '../renderers/maplibre/GriddedFieldLayerAdapter.js'
import { VectorTileLayerAdapter } from '../renderers/maplibre/VectorTileLayerAdapter.js'
import { KazarrProvider } from '../data/providers/KazarrProvider.js'
import { GeoJsonProvider } from '../data/providers/GeoJsonProvider.js'
import { DEFAULT_STYLE } from '../style/model.js'

/** MapLibre layer types drawing features */
const VECTOR_STYLE_TYPES = ['fill', 'line', 'symbol', 'circle', 'heatmap', 'fill-extrusion']

/** @returns {string[]} problems if the source isn't one of `kinds` */
const requireSource = (definition, kinds) => {
  const { source } = definition
  if (kinds.some(kind => source[kind] !== undefined)) return []
  const expected = kinds.map(kind => `"source.${kind}"`).join(', ')
  return [`type "${definition.type}" needs a source with one of: ${expected}`]
}

/**
 * @returns {import('./LayerRegistry.js').LayerPlugin}
 */
export function corePlugin () {
  const maplibre = (layer) => new MapLibreLayerAdapter(layer)
  return {
    name: 'core',
    registerLayers (registry) {
      registry.registerProvider('geojson', (definition, options) => new GeoJsonProvider(definition, options))
      registry.registerProvider('kazarr', (definition, options) => new KazarrProvider(definition, options))

      registry.registerLayerType({
        name: 'vector',
        data: 'dataset',
        datasetFormat: 'geojson',
        keys: ['cluster'],
        legend: 'style',
        styleTypes: VECTOR_STYLE_TYPES,
        defaultStyle: DEFAULT_STYLE,
        // Time-dependent data (e.g. Kazarr) is reloaded on each time change,
        // otherwise everything is loaded once and filtered client-side
        temporalStrategy: (definition, provider) => provider?.timeDependent ? 'reload' : 'filter',
        renderers: { maplibre: (layer) => new VectorLayerAdapter(layer) },
        validate: (definition) => {
          const problems = requireSource(definition, ['data', 'url'])
          if (typeof definition.source.data === 'string' && !definition.source.format) {
            problems.push('inline text data needs a "source.format" (e.g. \'kml\')')
          }
          return problems
        }
      })

      registry.registerLayerType({
        name: 'raster',
        data: 'external',
        temporalStrategy: 'renderer',
        styleTypes: ['raster'],
        defaultStyle: [{ type: 'raster' }],
        renderers: { maplibre },
        validate: (definition) => {
          const problems = requireSource(definition, ['tiles', 'wms', 'url'])
          if (definition.time && (definition.time.strategy ?? 'renderer') === 'renderer' && !definition.time.urlTemplate) {
            problems.push('a temporal raster needs "time.urlTemplate" (tile url with a {time} placeholder)')
          }
          return problems
        }
      })

      registry.registerLayerType({
        name: 'hillshade',
        data: 'external',
        styleTypes: ['hillshade'],
        defaultStyle: [{ type: 'hillshade' }],
        renderers: { maplibre },
        validate: (definition) => requireSource(definition, ['tiles', 'url'])
      })

      registry.registerLayerType({
        name: 'vector-tiles',
        data: 'external', // MapLibre requests the tiles itself
        inferFormat: () => 'mvt',
        legend: 'style',
        styleTypes: VECTOR_STYLE_TYPES,
        defaultStyle: DEFAULT_STYLE,
        // Tile urls of the current time, else the features of the window filtered client-side
        temporalStrategy: (definition) => definition.time?.urlTemplate ? 'renderer' : 'filter',
        renderers: { maplibre: (layer) => new VectorTileLayerAdapter(layer) },
        validate: (definition) => {
          const { source, time } = definition
          const problems = requireSource(definition, ['tiles', 'url'])
          if (typeof source.layer !== 'string' || source.layer.length === 0) {
            problems.push('type "vector-tiles" needs "source.layer" (the layer of the tiles to draw)')
          }
          if (source.format !== undefined && source.format !== 'mvt') problems.push('"source.format" must be \'mvt\'')
          if (source.data !== undefined) problems.push('type "vector-tiles" can\'t have inline "source.data" (use type "vector")')
          if (time?.strategy === 'reload') problems.push('"time.strategy" of vector tiles must be \'filter\' or \'renderer\'')
          if (time && (time.strategy ?? (time.urlTemplate ? 'renderer' : 'filter')) === 'renderer' && !time.urlTemplate) {
            problems.push('vector tiles reloaded on each time change need "time.urlTemplate" (tile url with a {time} placeholder)')
          }
          return problems
        }
      })

      registry.registerLayerType({
        name: 'field',
        data: 'stream', // fetched per tile/viewport by the renderer itself
        keys: ['rendering'],
        temporalStrategy: 'renderer',
        styleTypes: ['color-relief'],
        renderers: { maplibre: (layer) => new GriddedFieldLayerAdapter(layer) },
        validate: (definition) => {
          const problems = requireSource(definition, ['url'])
          if (definition.rendering !== undefined && !FIELD_RENDERINGS.includes(definition.rendering)) {
            const renderings = FIELD_RENDERINGS.map(rendering => `'${rendering}'`).join(', ')
            problems.push(`"rendering" must be one of ${renderings}`)
          }
          return problems
        }
      })
    }
  }
}
