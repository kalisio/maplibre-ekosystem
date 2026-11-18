/**
 * @file VectorLayerAdapter.js
 * @description Abstraction layer for MapLibre vector sources.
 *
 * A single `VectorLayerAdapter` instance manages the full lifecycle of one business
 * layer of type `vector`, which may internally create several MapLibre layers
 * (one per geometry type × filter) and, optionally, DOM cluster Markers.
 *
 * Two operating modes:
 *
 * 1. **Non-clustered** (default): one GeoJSON source, one MapLibre layer per
 *    style layer (see `../style/model.js`), per declared filter.
 *
 * Data, filters (active state), time and style overrides are owned by the
 * `Layer` and pushed here (`setData()`, `refreshFilters()`, `applyStyle()`).
 *
 * 2. **Clustered** (`definition.cluster.enabled === true`): one GeoJSON source with
 *    `cluster: true`, the style layers for the individual points, and DOM `Marker`
 *    elements (donut SVG) for cluster points. A secondary source `{id}-hull` renders
 *    the convex hull of the hovered cluster.
 *
 * The style layers are added as they are (MapLibre semantics), combined with
 * the filter of their business filter. Their metadata records the business
 * filter (`filterId`), the kind of geometry they draw (`styleKind`, see
 * `entryKind()`) and their own filter (`intrinsicFilter`), recomposed with the
 * temporal filter by `refreshFilters()`.
 */

import { LAYER_ID_SEPARATOR } from '../LayerAdapter.js'
import { MapLibreLayerAdapter } from './MapLibreLayerAdapter.js'

import { Marker } from 'maplibre-gl'
import bbox from '@turf/bbox'
import convex from '@turf/convex'
import { featureCollection } from '@turf/helpers'

import { resolveClusterColors, buildClusterMarkerElement } from './cluster.js'
import { entryKind } from '../../style/model.js'
import { combineFilters, toMapLibreLayer } from '../../style/maplibre.js'

const EMPTY_FEATURE_COLLECTION = { type: 'FeatureCollection', features: [] }
const HIDDEN_FILTER = ['has', '__hidden__']

export class VectorLayerAdapter extends MapLibreLayerAdapter {
  // ── Cluster state ────────────────────────────────────────────────────────────

  /**
   * Active DOM Markers keyed by MapLibre cluster_id.
   * @type {Map<number, { marker: import('maplibre-gl').Marker, element: HTMLElement }>}
   */
  _clusterMarkers = new Map()

  /** @type {{ [className: string]: string }} */
  _colorMap = {}

  /** @type {string[]} Unique class values discovered in the GeoJSON data */
  _classes = []

  /** @type {number|null} cluster_id whose hull is currently displayed */
  _hullClusterId = null

  /** @type {boolean} current visibility, applied to the cluster markers created later */
  _isVisible = true

  // ── Event handler refs (kept for cleanup) ────────────────────────────────────

  _onDataHandler = null
  _onZoomHandler = null
  _onMoveEndHandler = null

  /**
   * Mounts either the clustered or standard GeoJSON source/layers depending
   * on `definition.cluster.enabled`. The style is drawn by the MapLibre layers
   * of `_styleLayerSpecs()`.
   */
  _initialize () {
    const { _id: id, _map: map } = this
    const def = { ...this._definition, data: this._layer.getData() }

    if (def.cluster?.enabled) {
      this._mountClustered(map, id, def)
    } else {
      this._mountStandard(map, id, def)
    }
  }

  // ── Public Interface ─────────────────────────────────────────────────────────

  /**
   * Removes all resources associated with this layer:
   * WebGL layers, sources, DOM Markers, and event listeners.
   */
  destroy () {
    const map = this._map

    // ── Event listeners ────────────────────────────────────────────────────────
    if (this._onDataHandler) map.off('data', this._onDataHandler)
    if (this._onZoomHandler) map.off('zoom', this._onZoomHandler)
    if (this._onMoveEndHandler) map.off('moveend', this._onMoveEndHandler)

    // ── DOM Markers ────────────────────────────────────────────────────────────
    for (const { marker } of this._clusterMarkers.values()) {
      marker.remove()
    }
    this._clusterMarkers.clear()

    // ── Sources ────────────────────────────────────────────────────────────────
    if (map.getSource(`${this._id}${LAYER_ID_SEPARATOR}hull`)) {
      map.removeSource(`${this._id}${LAYER_ID_SEPARATOR}hull`)
    }

    super.destroy()
  }

  /**
   * @param {Object} data - GeoJSON
   */
  setData (data) {
    this._map.getSource(this._id)?.setData(data ?? EMPTY_FEATURE_COLLECTION)
  }

  /**
   * @returns {[[number, number], [number, number]] | null} bbox of the current data
   */
  getBounds () {
    const data = this._layer.getData()
    const features = data?.type === 'FeatureCollection' ? data.features : (data ? [data] : [])
    if (features.length === 0) return null
    const [minX, minY, maxX, maxY] = bbox(data)
    return [[minX, minY], [maxX, maxY]]
  }

  /**
   * The MapLibre layers drawing the style: one per style layer, per business
   * filter (the features of a filter drawn with the layer style merged with the
   * filter's), or, for a clustered layer, one per style layer for the
   * individual points.
   * @returns {Object[]}
   */
  _styleLayerSpecs () {
    const id = this._id
    if (this._definition.cluster?.enabled) {
      // Unclustered points don't have point_count
      return this._specsOf(this._layer.getStyleLayers(), (index) => `${id}${LAYER_ID_SEPARATOR}point:${index}`, ['!', ['has', 'point_count']])
    }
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
   * Sets the visibility of all WebGL sub-layers and DOM Markers.
   *
   * @param {boolean} visible
   */
  setVisibility (visible) {
    super.setVisibility(visible)
    this._isVisible = visible

    for (const { element } of this._clusterMarkers.values()) {
      const target = element.hoverElement || element
      target.style.display = visible ? '' : 'none'
    }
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

  /**
   * Mounts the clustered GeoJSON source. When `def.cluster.shape` is set,
   * mounts a WebGL layer for individual points plus DOM donut/pie Markers
   * for clusters (via `_setupClusterSync()`) and hull hover layers;
   * otherwise falls back to standard MapLibre WebGL clustering
   * (`_addStandardClusterLayers()`).
   * @param {import('maplibre-gl').Map} map
   * @param {string} id
   * @param {Object} def
   */
  _mountClustered (map, id, def) {
    const shapeType = def.cluster.shape // e.g. 'donut', 'pie'. If undefined, use standard WebGL clustering.

    let clusterProperties = {}

    if (shapeType) {
      this._classes = this._scanClasses(def.data, def.cluster.classField)
      this._colorMap = resolveClusterColors(this._classes, def.cluster?.colors)
      clusterProperties = this._buildClusterProperties(this._classes, def.cluster.classField)
    }

    // Main clustered source
    map.addSource(id, {
      type: 'geojson',
      data: def.data ?? EMPTY_FEATURE_COLLECTION,
      generateId: true,
      cluster: true,
      clusterRadius: def.cluster.radius ?? 50,
      clusterProperties: Object.keys(clusterProperties).length > 0 ? clusterProperties : undefined
    })

    // Style layers for the individual (non-cluster) points
    this._addStyledLayers()

    if (shapeType) {
      // Initialize convex hull sublayers
      this._initHullLayers(map, id)

      // Start the DOM Marker engine
      this._setupClusterSync(map, shapeType)
    } else {
      // Standard MapLibre WebGL clustering
      this._addStandardClusterLayers(map, id, def)
    }
  }

  /**
   * Adds the standard MapLibre WebGL style for clusters (Circle + Text).
   */
  _addStandardClusterLayers (map, id, def) {
    const circleId = `${id}${LAYER_ID_SEPARATOR}cluster:circle`
    this._addStyleLayer({
      id: circleId,
      type: 'circle',
      source: id,
      filter: ['has', 'point_count'],
      paint: {
        'circle-color': [
          'step',
          ['get', 'point_count'],
          '#51bbd6', 10,
          '#f1f075', 50,
          '#f28cb1'
        ],
        'circle-radius': [
          'step',
          ['get', 'point_count'],
          15, 10,
          20, 50,
          25
        ],
        'circle-stroke-width': 1,
        'circle-stroke-color': '#fff'
      },
      metadata: {
        intrinsicFilter: ['has', 'point_count']
      }
    }, { track: false })

    const countId = `${id}${LAYER_ID_SEPARATOR}cluster:count`

    // Find a valid font from the map style to ensure the text renders
    let textFont = ['Open Sans Regular', 'Arial Unicode MS Regular']
    const style = map.getStyle()
    if (style?.layers) {
      const symbolLayer = style.layers.find(l => l.type === 'symbol' && l.layout?.['text-font'])
      if (symbolLayer) textFont = symbolLayer.layout['text-font']
    }

    this._addStyleLayer({
      id: countId,
      type: 'symbol',
      source: id,
      filter: ['has', 'point_count'],
      layout: {
        'text-field': '{point_count_abbreviated}',
        'text-font': textFont,
        'text-size': 12
      },
      paint: {
        'text-color': '#000000'
      },
      metadata: {
        intrinsicFilter: ['has', 'point_count']
      }
    }, { track: false })

    this._layers.push(circleId, countId)
  }

  /**
   * Mounts the non-clustered GeoJSON source (empty initially if the
   * provider data isn't loaded yet) and its geometry
   * style layers (`_styleLayerSpecs()`).
   * @param {import('maplibre-gl').Map} map
   * @param {string} id
   * @param {Object} def
   */
  _mountStandard (map, id, def) {
    // Provider data may not be loaded yet: start empty, `setData()` follows
    map.addSource(id, {
      type: 'geojson',
      data: def.data ?? EMPTY_FEATURE_COLLECTION,
      generateId: true
    })

    this._addStyledLayers()
  }

  // ── Private — Clustered helpers ──────────────────────────────────────────────

  /**
   * Extracts unique values of `classField` from GeoJSON features.
   *
   * @param {Object} data - GeoJSON FeatureCollection
   * @param {string} classField - Property name to read from each feature
   * @returns {string[]}
   */
  _scanClasses (data, classField) {
    if (!data?.features || !classField) return []
    const seen = new Set()
    for (const feature of data.features) {
      const val = feature.properties?.[classField]
      if (val !== undefined && val !== null) seen.add(String(val))
    }
    return [...seen]
  }

  /**
   * Builds the `clusterProperties` object for the MapLibre GeoJSON source.
   * Each class gets a `count_{className}` aggregation expression.
   *
   * @param {string[]} classes
   * @param {string} classField
   * @returns {Object}
   */
  _buildClusterProperties (classes, classField) {
    return Object.fromEntries(
      classes.map(cls => [
        `count_${cls}`,
        ['+', ['case', ['==', ['get', classField], cls], 1, 0]]
      ])
    )
  }

  /**
   * Creates the hull GeoJSON source and its two rendering layers (fill + outline).
   * The source is initially empty and is populated on cluster hover.
   *
   * @param {import('maplibre-gl').Map} map
   * @param {string} id
   */
  _initHullLayers (map, id) {
    map.addSource(`${id}${LAYER_ID_SEPARATOR}hull`, { type: 'geojson', data: EMPTY_FEATURE_COLLECTION })

    const fillId = `${id}${LAYER_ID_SEPARATOR}hull:fill`
    const outlineId = `${id}${LAYER_ID_SEPARATOR}hull:outline`

    this._addStyleLayer({
      id: fillId,
      type: 'fill',
      source: `${id}${LAYER_ID_SEPARATOR}hull`,
      paint: {
        'fill-color': '#3498db',
        'fill-opacity': 0.15
      }
    }, { track: false })

    this._addStyleLayer({
      id: outlineId,
      type: 'line',
      source: `${id}${LAYER_ID_SEPARATOR}hull`,
      paint: {
        'line-color': '#3498db',
        'line-width': 1.5,
        'line-dasharray': [2, 2]
      }
    }, { track: false })

    this._layers.push(fillId, outlineId)
  }

  /**
   * Registers map event listeners that keep DOM Markers synchronized
   * with the cluster source as the user zooms and pans.
   *
   * @param {import('maplibre-gl').Map} map
   * @param {string} shapeType
   */
  _setupClusterSync (map, shapeType) {
    const sync = () => {
      this._syncClusterMarkers(map, shapeType)
    }

    this._onDataHandler = (e) => {
      if (e.sourceId === this._id) {
        if (map.isSourceLoaded(this._id)) sync()
      }
    }
    this._onMoveEndHandler = sync

    map.on('data', this._onDataHandler)
    map.on('moveend', this._onMoveEndHandler)

    // FIX: Wait for the map to be fully idle to ensure initial tiles are rendered
    map.once('idle', sync)
  }

  /**
   * Queries the map for currently visible clusters and updates DOM markers.
   *
   * @param {import('maplibre-gl').Map} map
   * @param {string} shapeType
   */
  _syncClusterMarkers (map, shapeType) {
    const clusterFeatures = map.querySourceFeatures(this._id, {
      filter: ['has', 'point_count']
    })

    const visibleIds = new Set()

    for (const feature of clusterFeatures) {
      const { cluster_id: clusterId, point_count: pointCount } = feature.properties
      visibleIds.add(clusterId)

      if (this._clusterMarkers.has(clusterId)) continue

      const { element, marker } = this._createClusterMarker(map, feature, pointCount, shapeType)
      this._clusterMarkers.set(clusterId, { marker, element })
    }

    // Remove Markers for clusters no longer visible
    for (const [id, { marker }] of this._clusterMarkers) {
      if (!visibleIds.has(id)) {
        marker.remove()
        this._clusterMarkers.delete(id)
      }
    }
  }

  /**
   * Creates a DOM Marker for one cluster feature.
   * The Marker element is a donut SVG + center label, with hull hover behavior.
   *
   * @param {import('maplibre-gl').Map} map
   * @param {import('maplibre-gl').MapGeoJSONFeature} feature
   * @param {number} totalCount
   * @param {string} shapeType - e.g. `'donut'`, `'pie'`
   * @returns {{ element: HTMLElement, marker: import('maplibre-gl').Marker }}
   */
  _createClusterMarker (map, feature, totalCount, shapeType) {
    const { cluster_id: clusterId } = feature.properties
    const [lng, lat] = feature.geometry.coordinates

    // Build ordered slices from clusterProperties
    const slices = this._classes.map(cls => ({
      value: feature.properties[`count_${cls}`] ?? 0,
      label: cls,
      color: this._colorMap[cls]
    }))

    const element = buildClusterMarkerElement(slices, totalCount, shapeType)

    if (this._isVisible === false) {
      const target = element.hoverElement || element
      target.style.display = 'none'
    }

    // Hull on cluster hover
    const hoverEl = element.hoverElement || element
    hoverEl.addEventListener('mouseenter', () => {
      this._showHull(map, clusterId).catch(error => console.warn(`[VectorLayerAdapter] Cannot show the hull of a cluster of layer "${this._id}":`, error))
    })
    hoverEl.addEventListener('mouseleave', () => this._hideHull(map))

    const marker = new Marker({ element })
      .setLngLat([lng, lat])
      .addTo(map)

    return { element, marker }
  }

  /**
   * Computes and displays the convex hull of a cluster's leaves.
   * Does nothing if `turf.convex()` returns null (collinear points, < 3 points).
   *
   * @param {import('maplibre-gl').Map} map
   * @param {number} clusterId
   */
  async _showHull (map, clusterId) {
    if (this._hullClusterId === clusterId) return

    const source = map.getSource(this._id)
    if (!source) return

    try {
      const leaves = await new Promise((resolve, reject) => {
        const res = source.getClusterLeaves(clusterId, 99999, 0, (err, features) => {
          if (err) reject(err)
          else resolve(features)
        })

        // MapLibre v3+ returns a Promise and might ignore the callback!
        if (res && typeof res.then === 'function') {
          res.then(resolve).catch(reject)
        }
      })

      if (!leaves || leaves.length < 3) return

      const hull = convex(featureCollection(leaves))
      if (!hull) return // All points collinear — nothing to display

      const hullSource = map.getSource(`${this._id}${LAYER_ID_SEPARATOR}hull`)
      if (hullSource) {
        hullSource.setData(hull)
        this._hullClusterId = clusterId
      }
    } catch (e) {
      console.warn(`[VectorLayerAdapter] Hull computation failed for cluster ${clusterId}:`, e)
    }
  }

  /**
   * Clears the hull source, hiding any displayed convex hull.
   *
   * @param {import('maplibre-gl').Map} map
   */
  _hideHull (map) {
    const hullSource = map.getSource(`${this._id}${LAYER_ID_SEPARATOR}hull`)
    if (hullSource) {
      hullSource.setData(EMPTY_FEATURE_COLLECTION)
    }
    this._hullClusterId = null
  }
}
