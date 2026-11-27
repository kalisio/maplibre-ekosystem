/**
 * @file DeckGlLayerAdapter.js
 * @description `'deckgl'` renderer of the `'mesh'` and `'point-cloud'` layer
 * types, drawn through the shared `DeckGlManager` (interleaved with the
 * MapLibre style, so it takes its place in the layer order). `'mesh'`
 * renders a raw indexed, user-supplied `source.data: { vertices, indices,
 * values }` mesh via `SimpleMeshLayer` (see `_createMeshLayer()`);
 * `'point-cloud'` renders 3D Tiles or LAS/LAZ point clouds via
 * `Tile3DLayer`/`PointCloudLayer` (see `_createPointCloudLayer()`). Both are
 * styled from the layer's style model (see `./style.js`).
 */
import { LayerAdapter } from '../LayerAdapter.js'
import { Tile3DLayer } from '@deck.gl/geo-layers'
import { PointCloudLayer } from '@deck.gl/layers'
import { SimpleMeshLayer } from '@deck.gl/mesh-layers'
import { LASLoader } from '@loaders.gl/las'
import { pointCloudStyle, meshStyle } from './style.js'
import { DEFAULT_COLOR_RANGE, colorLookupTable, lookupIndex, lookupScale } from '../../style/ramp.js'

/** `source.format` values of a `'point-cloud'` layer */
export const POINT_CLOUD_FORMATS = ['3d-tiles', 'las']

/**
 * Id of the MapLibre custom layer `@deck.gl/maplibre` (interleaved mode)
 * groups a deck.gl layer into: one group per distinct `beforeId`.
 * @param {string | undefined} beforeId
 * @returns {string}
 */
const layerGroupId = (beforeId) => beforeId ? `deck-maplibre-layer-group-before:${beforeId}` : 'deck-maplibre-layer-group-last'

/**
 * Maps one scalar per vertex to a flat RGB buffer (3 floats 0–1 per vertex,
 * what `SimpleMeshLayer` reads from a mesh's `COLOR_0` attribute), through
 * the lookup table of `colorRange` (hex colors) after normalizing each
 * value against `domain`.
 * @param {number[]} values one scalar per vertex
 * @param {Object} [scale]
 * @param {string[]} [scale.colorRange] hex colors, low -> high; defaults to `DEFAULT_COLOR_RANGE`
 * @param {[number, number]} [scale.domain] `[min, max]`; defaults to `values`' own min/max
 * @returns {Float32Array}
 */
const valuesToVertexColors = (values, { colorRange = DEFAULT_COLOR_RANGE, domain } = {}) => {
  const table = colorLookupTable(colorRange)
  const range = domain ?? valuesRange(values)
  const [min] = range
  const scale = lookupScale(range)
  const colors = new Float32Array(values.length * 3)
  for (let i = 0; i < values.length; i++) {
    const color = lookupIndex(values[i], min, scale)
    colors[i * 3] = table[color] / 255
    colors[i * 3 + 1] = table[color + 1] / 255
    colors[i * 3 + 2] = table[color + 2] / 255
  }
  return colors
}

/**
 * Without spreading the values into `Math.min()` (a call stack overflow on
 * large meshes)
 * @param {number[]} values
 * @returns {[number, number]}
 */
function valuesRange (values) {
  let min = Infinity; let max = -Infinity
  for (const value of values) {
    if (value < min) min = value
    if (value > max) max = value
  }
  return [min, max]
}

export class DeckGlLayerAdapter extends LayerAdapter {
  /** @type {Object | null} current deck.gl layer instance */
  _deckLayer = null

  /** @type {Object | null} last mesh data, recolored on a style change */
  _meshData = null

  /** @returns {import('./DeckGlManager.js').DeckGlManager} */
  get _overlay () {
    return this._context.getService('deckgl')
  }

  /**
   * A point cloud is created right away (deck.gl loads `source.url` itself),
   * a mesh when its data is pushed by the layer (`setData()`).
   */
  _initialize () {
    if (this._definition.type === 'point-cloud') {
      this._setDeckLayer(this._createPointCloudLayer(this._definition))
    }
  }

  /**
   * @param {Object} data - for a `'mesh'` layer, `{ vertices, indices, values? }`
   */
  setData (data) {
    if (this._definition.type !== 'mesh' || !data) return
    this._meshData = data
    this._setDeckLayer(this._createMeshLayer(data))
  }

  /**
   * Style of the layer changed (read from the layer): a point cloud gets its
   * new style properties, a mesh is recolored.
   */
  applyStyle () {
    if (!this._deckLayer) return
    if (this._definition.type === 'point-cloud') {
      this._setDeckLayer(this._deckLayer.clone(this._pointCloudProps()))
    } else if (this._meshData) {
      this._setDeckLayer(this._createMeshLayer(this._meshData))
    }
  }

  /**
   * @param {boolean} visible
   */
  setVisibility (visible) {
    // Kept on the adapter's own instance, which later clones (moves, new data) start from
    if (this._deckLayer && this._deckLayer.props.visible !== visible) {
      this._setDeckLayer(this._deckLayer.clone({ visible }))
    }
  }

  /** @returns {string[]} the deck.gl layer group (MapLibre custom layer) drawing this layer */
  getStyleLayerIds () {
    if (!this._deckLayer) return []
    const groupId = layerGroupId(this._deckLayer.props.beforeId)
    return this._map.getLayer(groupId) ? [groupId] : []
  }

  /**
   * @param {string | undefined} beforeId
   */
  moveBefore (beforeId) {
    if (!this._deckLayer || this._deckLayer.props.beforeId === beforeId) return
    this._setDeckLayer(this._deckLayer.clone({ beforeId }))
  }

  /**
   * Unregisters this layer from the shared `DeckGlManager`.
   */
  destroy () {
    this._overlay.removeLayer(this._id)
    this._deckLayer = null
  }

  /**
   * @param {Object} deckLayer
   */
  _setDeckLayer (deckLayer) {
    this._deckLayer = deckLayer
    this._overlay.setLayer(this._id, deckLayer)
  }

  /**
   * Builds a `SimpleMeshLayer` (`@deck.gl/mesh-layers`) from a raw indexed
   * mesh — `source.data = { vertices, indices, values? }` — rendered as
   * a single static mesh. deck.gl has no lower-level "just draw this
   * triangle mesh once" layer, so this uses `SimpleMeshLayer` with exactly
   * one instance (`data: [{}]`) rather than its usual per-instance-repeated
   * geometry mode.
   *
   * `vertices` is a flat `[x, y, z, x, y, z, ...]` array (or an array of
   * `[x, y, z]` triplets) in local space, positioned relative to
   * `placement.origin` (`[lon, lat, altitude]`) — meter offsets
   * by default, see `placement.coordinateSystem` (a deck.gl coordinate
   * system: `'meter-offsets'`, `'lnglat-offsets'`, `'lnglat'`...) to change that (same
   * convention as `_createPointCloudLayer()`'s LAS branch). `indices` is a
   * flat triangle index array. `values`, if given, is one scalar per
   * vertex, mapped to a per-vertex color via `valuesToVertexColors()`
   * (the `field` section of the style: `colorRange`/`domain`, or a `color`
   * expression of `['get', 'value']`, see `../style/ramp.js`);
   * omit it for a flat white mesh.
   *
   * `material: false` disables `SimpleMeshLayer`'s default Phong shading —
   * for a scalar-field visualization the per-vertex colors already *are*
   * the data, so directional lighting would just distort them.
   *
   * @todo No `NORMAL` attribute is computed, so the mesh has no lighting
   * information even if `material` is re-enabled later — fine for the
   * flat-colormap case above, but would need per-vertex normals computed
   * (mirroring `ThreeJsLayerAdapter.createPolygon()`'s
   * `computeVertexNormals()`) if shaded rendering is ever wanted.
   * @param {{ vertices: Array, indices: Array, values?: number[] }} data
   * @returns {SimpleMeshLayer}
   */
  _createMeshLayer ({ vertices, indices, values }) {
    const definition = this._definition
    const style = meshStyle(this._layer.getStyleModel(), `layer "${this._id}"`, { globalState: this._layer.getGlobalState?.() })
    const placement = definition.placement ?? {}
    const positions = Float32Array.from(vertices.flat ? vertices.flat() : vertices)

    const colors = values
      ? valuesToVertexColors(values, { colorRange: style.colorRange, domain: style.domain })
      : new Float32Array(positions.length).fill(1)

    const mesh = {
      attributes: {
        POSITION: { value: positions, size: 3 },
        // `COLOR_0` (luma.gl naming): `SimpleMeshLayer` ignores any other name
        COLOR_0: { value: colors, size: 3 }
      },
      indices: { value: Uint32Array.from(indices), size: 1 }
    }

    return new SimpleMeshLayer({
      id: definition.id,
      data: [{}],
      mesh,
      coordinateOrigin: placement.origin ?? [0, 0, 0],
      coordinateSystem: placement.coordinateSystem ?? 'meter-offsets',
      // A mesh replaced by new data keeps its place in the layer order
      beforeId: this._deckLayer ? this._deckLayer.props.beforeId : this._insertBeforeId,
      visible: this._layer.isVisible(),
      opacity: style.opacity ?? 1,
      getPosition: () => [0, 0, 0],
      getColor: [255, 255, 255, 255], // multiplied with the mesh's own per-vertex COLOR — kept neutral
      material: false
    })
  }

  /**
   * Builds a `Tile3DLayer` (`@deck.gl/geo-layers`) pointing at `source.url`
   * (a 3D Tiles tileset JSON), or a `PointCloudLayer` for a LAS/LAZ file.
   * @param {Object} definition
   * @returns {Tile3DLayer}
   */
  _createPointCloudLayer (definition) {
    const { url, format = '3d-tiles' } = definition.source
    if (format === '3d-tiles') {
      return new Tile3DLayer({
        id: definition.id,
        data: url,
        beforeId: this._insertBeforeId,
        visible: this._layer.isVisible(),
        loadOptions: this._loadOptions(),
        ...this._pointCloudProps()
      })
    } else if (format === 'las') {
      return new PointCloudLayer({
        id: definition.id,
        data: url,
        beforeId: this._insertBeforeId,
        visible: this._layer.isVisible(),
        loaders: [LASLoader],
        // `LASLoader` parses in a Web Worker by default. Inside that worker,
        // a relative `source.url` is resolved against the worker
        // script's own location (deep in node_modules), not the page's URL —
        // a classic loaders.gl footgun that silently fails the worker's own
        // fetch of the file, which is what produces the parser-side
        // "Failed to open file: undefined" error (the worker never actually
        // received the file's bytes). Forcing main-thread parsing sidesteps
        // that URL-resolution issue entirely; it also gives a clearer stack
        // trace if the real problem turns out to be something else (e.g. the
        // file genuinely 404ing).
        loadOptions: this._loadOptions({ worker: false }),
        ...this._pointCloudProps()
      })
    }
  }

  /**
   * deck.gl props of a point cloud from the layer style (`point.size`,
   * `point.color` for the points without a color of their own, `point.opacity`).
   * @returns {Object}
   */
  _pointCloudProps () {
    const { color, size, opacity } = pointCloudStyle(this._layer.getStyleModel(), `layer "${this._id}"`, { globalState: this._layer.getGlobalState?.() })
    const props = { pointSize: size ?? 2, opacity: opacity ?? 1 }
    if (color) {
      if ((this._definition.source.format ?? '3d-tiles') === '3d-tiles') props.getPointColor = color
      else props.getColor = color
    }
    return props
  }

  /**
   * loaders.gl options: the tileset, tiles and files are fetched through the
   * layer's connection (credentials), if any.
   * @param {Object} [core] - additional `core` loader options
   * @returns {{ core: Object }}
   */
  _loadOptions (core = {}) {
    const client = this._layer.client
    return { core: client ? { ...core, fetch: (url, init) => client.fetch(url, init) } : core }
  }
}
