/**
 * @file ThreeJsLayerAdapter.js
 * @description `'threejs'` renderer of `'vector'` layers (`renderer: 'threejs'`),
 * drawing the GeoJSON through the shared `ThreeJsSceneManager` — converts GeoJSON geometry into a
 * `THREE.Group` (points, lines, extrusion-free polygons and their outline) in
 * normalized Mercator space, matching MapLibre's own coordinate system.
 *
 * The features are drawn with the layer's style model (see `./style.js`):
 * colors, opacities and point sizes, constant or data-driven. Like the
 * MapLibre renderer, the business filters (a feature is drawn with the style
 * of the first active filter it matches) and the `'filter'` temporal window
 * apply; a change of data, filter, time or style rebuilds the group, and so
 * does a zoom change when a style value depends on the zoom.
 *
 * GeoJSON altitude (each coordinate's optional 3rd value, in meters) is
 * honored everywhere, including per-vertex for polygons (a sloped/draped
 * polygon renders correctly), converted via `MercatorCoordinate`'s own
 * meters-to-Mercator-units scaling (`fromLngLat(lngLat, altitude)`), which
 * is latitude-dependent. Polygons are built as a plain indexed
 * `THREE.BufferGeometry` (2D-triangulated in Mercator X/Y via
 * `THREE.ShapeUtils.triangulateShape()` — the same triangulator
 * `THREE.ShapeGeometry` uses internally — then each vertex gets its own Z)
 * rather than `THREE.ShapeGeometry`, which only ever produces a flat mesh
 * at a single Z.
 *
 * Every converted coordinate also gets a small constant `GROUND_CLEARANCE_METERS`
 * added to its Z, so content whose GeoJSON altitude is 0 (or missing —
 * the common "on the ground" case) never lands exactly on
 * `ThreeJsSceneManager`'s invisible depth-only ground plane (itself at
 * Z=0), which previously caused z-fighting between the two.
 */
import { LayerAdapter } from '../LayerAdapter.js'
import { ThreeJsStyle } from './style.js'
import { compileFilter, toEvaluationFeature } from '../../style/evaluator.js'

import * as THREE from 'three'
import { MercatorCoordinate } from 'maplibre-gl'

/**
 * Vertical clearance, in meters, added to every converted coordinate's
 * Mercator Z — keeps ground-level content (altitude 0 or missing) strictly
 * above `ThreeJsSceneManager`'s ground plane instead of coinciding with it,
 * which caused z-fighting. Small enough to be visually imperceptible at
 * normal zoom levels; tune if artifacts reappear at very close zoom.
 * @type {number}
 */
const GROUND_CLEARANCE_METERS = 0.5

/** GeoJSON geometry → the simple geometries it is made of */
const PARTS = {
  Point: (coordinates) => [['Point', coordinates]],
  MultiPoint: (coordinates) => coordinates.map(c => ['Point', c]),
  LineString: (coordinates) => [['LineString', coordinates]],
  MultiLineString: (coordinates) => coordinates.map(c => ['LineString', c]),
  Polygon: (coordinates) => [['Polygon', coordinates]],
  MultiPolygon: (coordinates) => coordinates.map(c => ['Polygon', c])
}

export class ThreeJsLayerAdapter extends LayerAdapter {
  /** @type {THREE.Group | null} the group currently registered on `ThreeJsSceneManager`, if any */
  _group = null

  /** @type {ThreeJsStyle[]} styles (materials) of the current group */
  _styles = []

  /** @type {(() => void) | null} rebuild on zoom, while a style value depends on the zoom */
  _onZoomEnd = null

  /** @type {boolean} whether a rebuild is already scheduled (changes made together rebuild once) */
  _rebuildScheduled = false

  /** @type {boolean} whether the layer is shown */
  _visible = true

  /** @type {boolean} whether a zoom change happened while hidden: the group is rebuilt when shown */
  _zoomChangedWhileHidden = false

  /** @returns {import('./ThreeJsSceneManager.js').ThreeJsSceneManager} */
  get _scene () {
    return this._context.getService('threejs')
  }

  /**
   * Nothing to create up-front: the group is built from the layer data,
   * pushed by the owning `Layer` through `setData()`.
   */
  _initialize () {}

  /**
   * @param {Object} data - GeoJSON
   */
  setData (data) {
    this._scheduleRebuild()
  }

  /** Business filters or temporal window changed */
  refreshFilters () {
    this._scheduleRebuild()
  }

  /** Style of the layer or of a filter changed (read from the layer) */
  applyStyle (style, filterId = null) {
    this._scheduleRebuild()
  }

  /**
   * @returns {string[]} the custom layer drawing the shared scene
   * @todo One custom layer per Three.js layer (sharing the renderer), so that
   *   each takes its own place in the layer order: today the scene is a
   *   single MapLibre layer, placed at the position of the bottom-most
   *   Three.js layer.
   */
  getStyleLayerIds () {
    const id = this._scene.getStyleLayerId()
    return id ? [id] : []
  }

  /**
   * @param {string | undefined} beforeId
   */
  moveBefore (beforeId) {
    this._scene.moveBefore(beforeId)
  }

  /**
   * @returns {[[number, number], [number, number]] | null}
   * `[[minLon,minLat],[maxLon,maxLat]]`, suitable for `map.fitBounds()`.
   */
  getBounds () {
    if (!this._group || this._group.children.length === 0) return null
    const box = new THREE.Box3().setFromObject(this._group)

    const c1 = new MercatorCoordinate(box.min.x, box.min.y, box.min.z).toLngLat()
    const c2 = new MercatorCoordinate(box.max.x, box.max.y, box.max.z).toLngLat()

    return [
      [Math.min(c1.lng, c2.lng), Math.min(c1.lat, c2.lat)],
      [Math.max(c1.lng, c2.lng), Math.max(c1.lat, c2.lat)]
    ]
  }

  /**
   * @param {boolean} visible
   */
  setVisibility (visible) {
    this._visible = visible
    this._scene.setGroupVisibility(this._id, visible)
    if (visible && this._zoomChangedWhileHidden) {
      this._zoomChangedWhileHidden = false
      this._scheduleRebuild()
    }
  }

  /**
   * Removes this layer's group from the shared Three.js scene, and releases it.
   */
  destroy () {
    const group = this._group
    this._group = undefined // no rebuild after this point
    this._watchZoom(false)
    this._scene.removeGroup(this._id)
    this._release(group, this._styles)
    this._styles = []
  }

  // ── Private ────────────────────────────────────────────────────────────────

  /**
   * Rebuilds the group at the end of the current task: the data, filters and
   * style pushed together (e.g. right after the initialization) cost one build.
   */
  _scheduleRebuild () {
    if (this._rebuildScheduled) return
    this._rebuildScheduled = true
    queueMicrotask(() => {
      this._rebuildScheduled = false
      if (this.isInitialized() && this._group !== undefined) this._rebuild()
    })
  }

  /**
   * Builds the group from the layer's data, filters, time and style, and
   * replaces the previous one in the scene.
   */
  _rebuild () {
    const data = this._layer.getData()
    if (!data) return
    const previous = { group: this._group, styles: this._styles }
    const { group, styles } = this._build(data)
    this._group = group
    this._styles = styles
    this._scene.setGroup(this._id, group, this._insertBeforeId)
    this._release(previous.group, previous.styles)
    this._watchZoom(styles.some(style => style.zoomDependent))
  }

  /**
   * @param {Object} data - GeoJSON `FeatureCollection`, `Feature` or geometry
   * @returns {{ group: THREE.Group, styles: ThreeJsStyle[] }}
   */
  _build (data) {
    const layer = this._layer
    const globals = { zoom: this._map.getZoom?.() ?? 0 }
    const options = { globalState: layer.getGlobalState?.() }
    const temporal = compileFilter(layer.getTemporalFilter(), `layer "${this._id}" time`)
    const filters = layer.getFilters()
    // Like the MapLibre renderer: one style per business filter, else the layer style
    const targets = filters.length > 0
      ? filters.filter(filter => filter.active).map(filter => ({
        matches: compileFilter(filter.expression, `filter "${filter.id}" of layer "${this._id}"`, options),
        style: new ThreeJsStyle(layer.getStyleModel(filter.id), `filter "${filter.id}" of layer "${this._id}"`, options)
      }))
      : [{ matches: () => true, style: new ThreeJsStyle(layer.getStyleModel(), `layer "${this._id}"`, options) }]

    const group = new THREE.Group()
    const features = data.type === 'FeatureCollection'
      ? data.features
      : [data.type === 'Feature' ? data : { type: 'Feature', geometry: data, properties: {} }]
    for (const feature of features) {
      const featureGroup = new THREE.Group()
      featureGroup.userData = feature.properties ?? {}
      for (const [type, coordinates] of this._parts(feature.geometry)) {
        const evaluated = toEvaluationFeature(feature, type)
        if (!temporal(evaluated, globals)) continue
        const target = targets.find(({ matches }) => matches(evaluated, globals))
        if (!target) continue
        for (const object of this._draw(type, coordinates, target.style, evaluated, globals)) featureGroup.add(object)
      }
      if (featureGroup.children.length > 0) group.add(featureGroup)
    }
    return { group, styles: targets.map(target => target.style) }
  }

  /**
   * @param {Object} geometry - GeoJSON geometry
   * @returns {Array<[string, Array]>} the simple geometries (`Point`, `LineString`, `Polygon`)
   */
  _parts (geometry) {
    if (!geometry) return []
    if (geometry.type === 'GeometryCollection') return geometry.geometries.flatMap(g => this._parts(g))
    return PARTS[geometry.type]?.(geometry.coordinates) ?? []
  }

  /**
   * @returns {THREE.Object3D[]} the Three.js objects drawing one simple geometry
   */
  _draw (type, coordinates, style, feature, globals) {
    switch (type) {
      case 'Point': {
        if (!style.draws('point', feature, globals)) return []
        const geometry = new THREE.BufferGeometry().setFromPoints([lonLatToMercator(coordinates)])
        return [new THREE.Points(geometry, style.pointMaterial(feature, globals))]
      }
      case 'LineString': {
        if (!style.draws('line', feature, globals)) return []
        const geometry = new THREE.BufferGeometry().setFromPoints(coordinates.map(lonLatToMercator))
        return [new THREE.Line(geometry, style.lineMaterial(feature, globals))]
      }
      case 'Polygon': {
        const objects = style.draws('polygon', feature, globals)
          ? [new THREE.Mesh(polygonGeometry(coordinates), style.fillMaterial(feature, globals))]
          : []
        if (style.hasPolygonOutline(feature, globals)) {
          const outline = style.lineMaterial(feature, globals, 'polygon.stroke')
          for (const ring of coordinates) {
            objects.push(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(ring.map(lonLatToMercator)), outline))
          }
        }
        return objects
      }
      default:
        return []
    }
  }

  /**
   * Releases the geometries of a group and the materials of its styles.
   */
  _release (group, styles) {
    group?.traverse(object => object.geometry?.dispose())
    for (const style of styles) style.dispose()
  }

  /**
   * @param {boolean} watch - whether to rebuild the group on each zoom change
   */
  _watchZoom (watch) {
    if (watch && !this._onZoomEnd) {
      // Hidden: no rebuild until shown again
      this._onZoomEnd = () => {
        if (this._visible) this._rebuild()
        else this._zoomChangedWhileHidden = true
      }
      this._map.on('zoomend', this._onZoomEnd)
    } else if (!watch && this._onZoomEnd) {
      this._map.off('zoomend', this._onZoomEnd)
      this._onZoomEnd = null
    }
  }
}

// ── Geometry ─────────────────────────────────────────────────────────────────

/**
 * MapLibre conversion (lon, lat, altitude) -> (x, y, z) in normalized Mercator
 * space, where the world is 1x1 unit. Altitude (the 3rd GeoJSON coordinate,
 * in meters) is handled via the 2nd argument of `fromLngLat()`, which applies
 * the meters -> Mercator units scaling (non-linear with latitude), plus
 * `GROUND_CLEARANCE_METERS` to never coincide with the ground plane.
 * @param {number[]} coordinate - `[lon, lat, altitude?]`
 * @returns {THREE.Vector3}
 */
function lonLatToMercator ([lon, lat, altitude = 0]) {
  const mc = MercatorCoordinate.fromLngLat({ lng: lon, lat }, altitude)
  const clearance = mc.meterInMercatorCoordinateUnits() * GROUND_CLEARANCE_METERS
  return new THREE.Vector3(mc.x, mc.y, mc.z + clearance)
}

/**
 * Projects a GeoJSON ring onto the Mercator X/Y plane only — altitude is
 * handled separately, per vertex.
 */
const ringToPoints2D = (ring) => ring.map(c => {
  const mc = MercatorCoordinate.fromLngLat({ lng: c[0], lat: c[1] }, 0)
  return new THREE.Vector2(mc.x, mc.y)
})

/**
 * `THREE.ShapeUtils.triangulateShape()` expects an outer contour in clockwise
 * order and holes in counter-clockwise order: the GeoJSON ring AND its
 * projected points are reversed together so they stay index-aligned.
 */
const normalizeRingWinding = (ring, points, wantClockwise) => {
  if (THREE.ShapeUtils.isClockWise(points) !== wantClockwise) {
    return { ring: ring.slice().reverse(), points: points.slice().reverse() }
  }
  return { ring, points }
}

/**
 * Purely 2D (X/Y) triangulation, each vertex then getting its own Z — the
 * standard approach for draping a surface.
 * @param {Array} coordinates - GeoJSON polygon rings
 * @returns {THREE.BufferGeometry}
 */
function polygonGeometry (coordinates) {
  const outer = normalizeRingWinding(coordinates[0], ringToPoints2D(coordinates[0]), true)
  const holes = coordinates.slice(1).map(ring => normalizeRingWinding(ring, ringToPoints2D(ring), false))
  const faces = THREE.ShapeUtils.triangulateShape(outer.points, holes.map(h => h.points))

  // Same concatenation order as the indices returned by triangulateShape():
  // the outer contour first, then each hole in sequence
  const allCoords = [outer.ring, ...holes.map(h => h.ring)].flat()
  const positions = new Float32Array(allCoords.length * 3)
  allCoords.forEach((c, i) => {
    const vertex = lonLatToMercator(c)
    positions[i * 3] = vertex.x
    positions[i * 3 + 1] = vertex.y
    positions[i * 3 + 2] = vertex.z
  })

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setIndex(faces.flat())
  geometry.computeVertexNormals()
  return geometry
}
