/**
 * @file FeatureLayerAdapter.js
 * @description Base class of the MapLibre adapters drawing features with the
 * layer's style and business filters, whatever their source: a GeoJSON source
 * (`VectorLayerAdapter`) or vector tiles (`VectorTileLayerAdapter`).
 *
 * The style layers are added as they are (MapLibre semantics), one per style
 * layer, per business filter, combined with the filter's expression. Their
 * metadata records the business filter (`filterId`), the kind of geometry they
 * draw (`styleKind`, see `entryKind()`) and their own filter
 * (`intrinsicFilter`), recomposed with the temporal filter by `refreshFilters()`.
 */

import { LAYER_ID_SEPARATOR } from '../LayerAdapter.js'
import { MapLibreLayerAdapter } from './MapLibreLayerAdapter.js'
import { entryKind } from '../../style/model.js'
import { combineFilters, toMapLibreLayer } from '../../style/maplibre.js'

/** Filter of the style layers of an inactive business filter */
export const HIDDEN_FILTER = ['has', '__hidden__']

export class FeatureLayerAdapter extends MapLibreLayerAdapter {
  /**
   * The MapLibre layers drawing the style: one per style layer, per business
   * filter (the features of a filter drawn with the layer style merged with
   * the filter's).
   * @returns {Object[]}
   */
  _styleLayerSpecs () {
    const id = this._id
    const filters = this._layer.getFilters()
    if (filters.length === 0) {
      return this._specsOf(this._layer.getStyleLayers(), (index) => `${id}${LAYER_ID_SEPARATOR}${index}`)
    }
    return filters.flatMap((filter, filterIndex) => this._specsOf(
      this._layer.getStyleLayers(filter.id),
      (index) => `${id}${LAYER_ID_SEPARATOR}${filterIndex}:${index}`,
      filter.expression,
      filter
    ))
  }

  /**
   * @param {Object[]} entries - style layers
   * @param {(index: number) => string} idOf
   * @param {Array} [condition] - filter of the features drawn
   * @param {Object} [filter] - business filter
   * @returns {Object[]}
   */
  _specsOf (entries, idOf, condition, filter) {
    return entries.map((entry, index) => {
      const intrinsicFilter = combineFilters(entry.filter, condition) ?? null
      return toMapLibreLayer({ ...entry, filter: undefined }, this._specOptions(idOf(index), {
        filter: filter?.active === false ? HIDDEN_FILTER : intrinsicFilter ?? undefined,
        metadata: { intrinsicFilter, filterId: filter?.id, styleKind: entryKind(entry) }
      }))
    })
  }

  /**
   * Recomposes and reapplies the MapLibre filter of every sub-layer: its
   * intrinsic filter (geometry type / business sub-filter expression), hidden
   * if its business filter is inactive, combined with the temporal window for
   * the `'filter'` temporal strategy (see `Layer.getTemporalFilter()`).
   */
  refreshFilters () {
    const map = this._map
    const temporalFilter = this._layer.getTemporalFilter()

    for (const layerId of this._layerIds()) {
      const mlLayer = map.getLayer(layerId)
      if (!mlLayer) continue

      // The metadata of the last specification (a restyle in place doesn't
      // change the metadata MapLibre keeps)
      const metadata = this._specs.get(layerId)?.metadata ?? mlLayer.metadata
      const intrinsic = metadata?.intrinsicFilter
      const filterId = metadata?.filterId

      if (filterId && !this._layer.isFilterActive(filterId)) {
        map.setFilter(layerId, HIDDEN_FILTER)
      } else if (intrinsic && temporalFilter) {
        map.setFilter(layerId, ['all', intrinsic, temporalFilter])
      } else {
        map.setFilter(layerId, intrinsic ?? temporalFilter ?? null)
      }
    }
  }
}
