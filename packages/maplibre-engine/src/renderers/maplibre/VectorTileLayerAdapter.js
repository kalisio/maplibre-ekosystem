/**
 * @file VectorTileLayerAdapter.js
 * @description `'maplibre'` renderer of the `'vector-tiles'` layer type:
 * features served as vector tiles (MVT), e.g. by Martin, drawn by MapLibre
 * from a `vector` source.
 *
 * The source is a TileJSON (`source.url`) or tile url templates
 * (`source.tiles`); every style layer draws the features of one layer of the
 * tiles (`source.layer`, MapLibre's `source-layer`). The style and business
 * filters are drawn as for a GeoJSON `'vector'` layer (see
 * `./FeatureLayerAdapter.js`). The data is never held by the engine: MapLibre
 * requests the tiles it needs, through the `transformRequest` of the engine
 * (credentials of the connection matching the url).
 *
 * The features rendered in the view change as tiles load, after the view
 * moved: once the tiles of the view are loaded, the adapter tells the
 * engine its (screen) legend changed.
 *
 * Time: `'filter'` (the features of the current window are filtered
 * client-side, `time.field`) or `'renderer'` (the tile urls are rebuilt from
 * `time.urlTemplate`, see `MapLibreLayerAdapter.setTime()`).
 */

import { FeatureLayerAdapter } from './FeatureLayerAdapter.js'
import { INTERNAL_EVENTS } from '../../layers/InternalEvents.js'

export class VectorTileLayerAdapter extends FeatureLayerAdapter {
  /** @type {((event: Object) => void) | null} listener of the tiles of the source */
  _onSourceData = null

  /** Adds the vector source and the style layers */
  _initialize () {
    const source = this._buildTiledSource('vector', this._definition)
    // Feature ids (selection highlight) from a property, when the tiles don't have their own
    if (this._definition.source.promoteId !== undefined) source.promoteId = this._definition.source.promoteId
    this._map.addSource(this._id, source)
    this._addStyledLayers()
    // The tiles of the view are loaded: the rendered features changed
    this._onSourceData = (event) => {
      if (event.sourceId === this._id && event.tile && event.isSourceLoaded) {
        this._map.fire(INTERNAL_EVENTS.LAYER_LEGEND_UPDATED, { layerId: this._id })
      }
    }
    this._map.on('sourcedata', this._onSourceData)
  }

  destroy () {
    if (this._onSourceData) this._map.off('sourcedata', this._onSourceData)
    this._onSourceData = null
    super.destroy()
  }

  /**
   * Every style layer draws the features of the tiles' `source.layer`.
   * @param {string} id
   * @param {Object} [options]
   */
  _specOptions (id, options) {
    return { ...super._specOptions(id, options), sourceLayer: this._definition.source.layer }
  }
}
