/**
 * @file MapLibreLayerAdapter.js
 * @description `LayerAdapter` for the tiled layer types rendered natively by
 * MapLibre: `'raster'` (`source.tiles`, `source.wms` or a TileJSON
 * `source.url`) and `'hillshade'` (raster-dem tiles). Also the base class of
 * `VectorLayerAdapter` (GeoJSON) and `GriddedFieldLayerAdapter` (Kazarr
 * gridded fields), which reuse its MapLibre layer bookkeeping and ordering.
 *
 * Every MapLibre layer created by an adapter has an id equal to the business
 * layer id, or prefixed by it followed by `LAYER_ID_SEPARATOR`, is tracked in
 * `_layers` and is inserted through `_addStyleLayer()`, which places it at the
 * business layer's position (see `LayerManager`). The layer's style — MapLibre
 * style layers, see `../style/model.js` — is drawn by the MapLibre layers
 * `_styleLayerSpecs()` builds from it, re-built by `applyStyle()`.
 */
import { LayerAdapter, LAYER_ID_SEPARATOR } from '../LayerAdapter.js'
import { toMapLibreLayer } from '../../style/maplibre.js'

const WORLD_BOUNDS = [[-180, -90], [180, 90]]

/**
 * @param {import('maplibre-gl').Map} map
 * @returns {string[]} style layer ids, bottom to top
 */
export function getStyleLayersOrder (map) {
  if (typeof map.getLayersOrder === 'function') return map.getLayersOrder()
  return (map.getStyle()?.layers ?? []).map(layer => layer.id)
}

/** Compares two style property values (constants or expressions) */
const sameValue = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b)

export class MapLibreLayerAdapter extends LayerAdapter {
  /** @type {string[]} ids of the MapLibre layers owned by this adapter */
  _layers = []

  /**
   * Specification of each style layer added through `_addStyleLayer()` (as
   * last applied), by id: what a restyle diffs against, or re-adds the layer
   * from when its MapLibre type changes.
   * @type {Map<string, Object>}
   */
  _specs = new Map()

  /** @type {string[]} ids of the MapLibre layers drawing the style (part of `_layers`) */
  _styledIds = []

  /**
   * Adds the source and the style layers. Synchronous here, a subclass may
   * be asynchronous (see `LayerAdapter._initialize()`).
   * @returns {void | Promise<void>}
   */
  _initialize () {
    const { _map: map, _id: id, _definition: definition } = this
    switch (definition.type) {
      case 'raster':
        if (definition.source.wms) this._addWmsLayer(map, id, definition)
        else this._addRasterLayer(map, id, definition)
        break
      case 'hillshade':
        this._addHillshadeLayer(map, id, definition)
        break
      default:
        throw new Error(`[MapLibreLayerAdapter] Unsupported layer type "${definition.type}" (layer "${id}").`)
    }
  }

  // ── Ordering ───────────────────────────────────────────────────────────────

  /**
   * Adds a MapLibre style layer at the business layer's position, and tracks it.
   * @param {Object} specification - MapLibre layer specification (or custom layer)
   * @param {{ track?: boolean }} [options] - `track: false` when the caller tracks it itself
   */
  _addStyleLayer (specification, { track = true } = {}) {
    const beforeId = this._insertBeforeId && this._map.getLayer(this._insertBeforeId) ? this._insertBeforeId : undefined
    this._map.addLayer(specification, beforeId)
    if (specification.type !== 'custom') this._specs.set(specification.id, specification)
    if (track) this._layers.push(specification.id)
  }

  // ── Style ──────────────────────────────────────────────────────────────────

  /**
   * The MapLibre layers drawing the layer's style, in order (with their ids,
   * source, filter, visibility). Raster and hillshade: the first style layer,
   * with the business layer's id.
   * @returns {Object[]} MapLibre layer specifications
   */
  _styleLayerSpecs () {
    const entries = this._layer.getStyleLayers()
    if (entries.length > 1) console.warn(`[MapLibreLayerAdapter] Layer "${this._id}": only the first style layer of a ${this._definition.type} layer is drawn.`)
    if (entries.length === 0) return []
    return [toMapLibreLayer(entries[0], this._specOptions(this._id))]
  }

  /**
   * Options of `toMapLibreLayer()` common to the style layers of this layer.
   * @param {string} id
   * @param {Object} [options] - `source`, `filter`, `metadata`
   */
  _specOptions (id, { source = this._id, filter, metadata } = {}) {
    return {
      id,
      source,
      filter,
      visible: this._layer.isVisible(),
      minzoom: this._definition.minzoom,
      maxzoom: this._definition.maxzoom,
      metadata
    }
  }

  /** Adds the MapLibre layers drawing the style (see `_styleLayerSpecs()`) */
  _addStyledLayers () {
    for (const specification of this._styleLayerSpecs()) {
      this._addStyleLayer(specification)
      this._styledIds.push(specification.id)
    }
  }

  /**
   * Redraws the style: when the MapLibre layers are the same (ids and types),
   * their changed properties are updated (removed ones reset); otherwise they
   * are replaced at the same place. Filters are then re-applied.
   */
  _restyle () {
    const map = this._map
    const next = this._styleLayerSpecs()
    const current = this._styledIds.filter(id => map.getLayer(id))
    const same = next.length === current.length &&
      next.every((specification, i) => specification.id === current[i] && this._specs.get(current[i])?.type === specification.type)
    if (same) {
      for (const specification of next) {
        const previous = this._specs.get(specification.id)
        for (const [bucket, set] of [['paint', 'setPaintProperty'], ['layout', 'setLayoutProperty']]) {
          const before = previous[bucket] ?? {}
          const after = specification[bucket] ?? {}
          for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
            if (key === 'visibility' || sameValue(before[key], after[key])) continue
            map[set](specification.id, key, after[key]) // undefined resets the property
          }
        }
        if (specification.minzoom !== previous.minzoom || specification.maxzoom !== previous.maxzoom) {
          map.setLayerZoomRange?.(specification.id, specification.minzoom ?? 0, specification.maxzoom ?? 24)
        }
        // Keeps the current layout visibility
        this._specs.set(specification.id, { ...specification, layout: { ...specification.layout, visibility: previous.layout?.visibility } })
      }
    } else {
      // Replaced at the place of the current ones: before the first layer above them
      const order = getStyleLayersOrder(map)
      const own = new Set(this._layerIds())
      const last = Math.max(-1, ...current.map(id => order.indexOf(id)))
      const beforeId = last === -1 ? this._insertBeforeId : order.slice(last + 1).find(id => !own.has(id))
      for (const id of current) {
        map.removeLayer(id)
        this._specs.delete(id)
      }
      const removed = new Set(this._styledIds)
      this._layers = this._layers.filter(id => !removed.has(id))
      this._styledIds = []
      const insertBeforeId = this._insertBeforeId
      this._insertBeforeId = beforeId
      try {
        this._addStyledLayers()
      } finally {
        this._insertBeforeId = insertBeforeId
      }
    }
    this.refreshFilters()
  }

  /** @returns {string[]} */
  getStyleLayerIds () {
    return this._layerIds().filter(id => this._map.getLayer(id))
  }

  /**
   * @param {string | undefined} beforeId
   */
  moveBefore (beforeId) {
    const map = this._map
    const own = new Set(this.getStyleLayerIds())
    if (own.size === 0) return
    const order = getStyleLayersOrder(map)
    const ordered = order.filter(id => own.has(id))
    // Already in place: a contiguous block right before `beforeId` (or at the end)
    const start = order.indexOf(ordered[0])
    const contiguous = ordered.every((id, i) => order[start + i] === id)
    if (contiguous && order[start + ordered.length] === beforeId) return
    for (const id of ordered) map.moveLayer(id, beforeId)
  }

  /**
   * @param {string} [filterId] - only the MapLibre layers of this filter
   * @returns {string[]} MapLibre layer ids owned by this adapter
   */
  _layerIds (filterId = null) {
    return filterId ? [] : [...this._layers]
  }

  /**
   * Every owned MapLibre layer, except internal helper layers (e.g. the
   * cluster hull, whose features are not business features).
   * @returns {string[]}
   */
  getQueryableLayerIds () {
    return this._layerIds().filter(id => !id.includes(`${LAYER_ID_SEPARATOR}hull`))
  }

  /**
   * @returns {{ feature: Object, styleKind?: string, filterId?: string }[] | null} the
   *   features rendered in the view (see `LayerAdapter.queryRenderedFeatures()`);
   *   `null` for a layer without queryable style layers (raster, custom layers)
   */
  queryRenderedFeatures () {
    const ids = this.getQueryableLayerIds().filter(id => this._map.getLayer(id))
    if (!ids.some(id => ['circle', 'symbol', 'line', 'fill', 'fill-extrusion', 'heatmap'].includes(this._map.getLayer(id).type))) return null
    return this._map.queryRenderedFeatures({ layers: ids }).map(feature => {
      const metadata = this._specs.get(feature.layer.id)?.metadata ?? {}
      return { feature, styleKind: metadata.styleKind, filterId: metadata.filterId }
    })
  }

  /**
   * Toggles the `visibility` layout property of every owned MapLibre layer.
   * @param {boolean} visible
   */
  setVisibility (visible) {
    const map = this._map
    const value = visible ? 'visible' : 'none'
    for (const layerId of this._layerIds()) {
      if (!map.getLayer(layerId)) continue
      map.setLayoutProperty(layerId, 'visibility', value)
      const specification = this._specs.get(layerId)
      if (specification) this._specs.set(layerId, { ...specification, layout: { ...specification.layout, visibility: value } })
    }
  }

  /**
   * `'renderer'` temporal strategy: rebuilds the tile url from
   * `definition.time.urlTemplate` (`{time}` placeholder, ISO 8601) — MapLibre
   * cross-fades between the old and new tiles.
   * Synchronous here, a subclass may be asynchronous (see `LayerAdapter.setTime()`).
   * @param {Date} time
   * @returns {void | Promise<void>}
   */
  setTime (time) {
    const tiles = this._temporalTiles(time)
    if (!tiles) {
      console.warn(`[MapLibreLayerAdapter] Layer "${this._id}" has no time.urlTemplate configured. Skipping.`)
      return
    }
    const source = this._map.getSource(this._id)
    if (source && 'setTiles' in source) source.setTiles(tiles)
  }

  /**
   * @returns {[[number, number], [number, number]] | null} the source's own
   *   `bounds` if declared, the whole world for tiled sources
   */
  getBounds () {
    const source = this._map.getSource(this._id)
    if (!source) return null
    if (source.bounds) {
      return [[source.bounds[0], source.bounds[1]], [source.bounds[2], source.bounds[3]]]
    }
    if (source.type === 'raster' || source.type === 'raster-dem') return WORLD_BOUNDS
    return null
  }

  /**
   * MapLibre evaluates the global state of the style layers itself.
   * @returns {boolean}
   */
  get evaluatesGlobalState () {
    return false
  }

  /**
   * The layer's style changed (`Layer.applyStyle()` / `resetStyle()`, of the
   * layer or one of its filters): redraws the style layers (see `_restyle()`).
   * The arguments are informative, the style is read from the layer.
   * Synchronous here, a subclass may be asynchronous (see `LayerAdapter.applyStyle()`).
   * @param {Object} style
   * @param {string} [filterId]
   * @returns {void | Promise<void>}
   */
  applyStyle (style, filterId = null) {
    this._restyle()
  }

  /**
   * Removes every owned MapLibre layer and the source.
   */
  destroy () {
    const map = this._map
    for (const layerId of this._layerIds()) {
      if (map.getLayer(layerId)) map.removeLayer(layerId)
    }
    if (map.getSource(this._id)) map.removeSource(this._id)
    this._layers = []
    this._styledIds = []
    this._specs.clear()
  }

  // ── Private ────────────────────────────────────────────────────────────────

  /**
   * @param {Date | null} time
   * @returns {string[] | null} tile urls for `time` if the layer has a `temporal.urlTemplate`
   */
  _temporalTiles (time) {
    const template = this._definition.time?.urlTemplate
    if (!template || !time) return null
    return [template.replace('{time}', time.toISOString())]
  }

  /**
   * @param {string} type - `'raster'` | `'raster-dem'` | `'vector'`
   * @param {Object} definition
   * @param {string[]} [tiles] - tile urls overriding `source.tiles`
   * @returns {Object} the MapLibre source specification
   */
  _buildTiledSource (type, definition, tiles = null) {
    const { source: dataSource } = definition
    // Vector tile sources have no `tileSize` (rejected by the style-spec validation)
    const source = type === 'vector' ? { type } : { type, tileSize: dataSource.tileSize ?? 256 }
    const temporalTiles = this.isTemporalUrl() && this._temporalTiles(this._layer.getTime())
    if (temporalTiles || tiles || dataSource.tiles) source.tiles = temporalTiles || tiles || dataSource.tiles
    else source.url = dataSource.url // TileJSON
    // An `attribution` key present with value `undefined` fails style-spec
    // validation, which silently aborts `addSource()` (it fires the map's
    // 'error' event instead of throwing).
    if (dataSource.attribution !== undefined) source.attribution = dataSource.attribution
    for (const key of ['bounds', 'minzoom', 'maxzoom']) {
      if (dataSource[key] !== undefined) source[key] = dataSource[key]
    }
    return source
  }

  /** @returns {boolean} whether time changes are applied through the tile url */
  isTemporalUrl () {
    return this._layer.isTemporal() && this._layer.getTemporalStrategy() === 'renderer'
  }

  /**
   * @param {string[]} [tiles] - tile urls overriding `source.tiles`
   * @param {Object} [paint] - fixed paint properties, instead of the layer's style
   *   (e.g. a gridded field, colored by its own rendering)
   */
  _addRasterLayer (map, id, definition, tiles = null, paint = null) {
    map.addSource(id, this._buildTiledSource('raster', definition, tiles))
    if (paint) {
      this._addStyleLayer(toMapLibreLayer({ type: 'raster', paint }, this._specOptions(id)))
    } else {
      this._addStyledLayers()
    }
  }

  _addHillshadeLayer (map, id, definition) {
    map.addSource(id, this._buildTiledSource('raster-dem', definition))
    this._addStyledLayers()
  }

  /**
   * Builds a WMS `GetMap` tile URL from `source.wms: { url, layers, params }`
   * (EPSG:3857, 256×256 tiles) and adds it as a raster layer.
   */
  _addWmsLayer (map, id, definition) {
    const wms = definition.source.wms
    const wmsParams = new URLSearchParams({
      SERVICE: 'WMS',
      VERSION: '1.3.0',
      REQUEST: 'GetMap',
      FORMAT: 'image/png',
      TRANSPARENT: 'true',
      LAYERS: wms.layers,
      WIDTH: '256',
      HEIGHT: '256',
      CRS: 'EPSG:3857',
      BBOX: '{bbox-epsg-3857}',
      ...wms.params
    })
    // `URLSearchParams` escapes the braces, MapLibre needs them verbatim
    const tiles = [`${wms.url}?${wmsParams.toString().replace('%7Bbbox-epsg-3857%7D', '{bbox-epsg-3857}')}`]
    this._addRasterLayer(map, id, definition, tiles)
  }
}
