/**
 * @file style.js
 * @description Three.js translation of the style model (see
 * `../style/model.js`): materials for points, lines, polygon fills and
 * outlines, evaluated per feature (data-driven values) and shared between
 * the features that resolve to the same values.
 *
 * A kind of geometry is drawn when the style has style layers for it (and
 * their filter matches). What WebGL lines and points can't draw is ignored
 * with a warning: line widths other than 1 px, point strokes, icons, and the
 * properties the model doesn't describe (MapLibre-only).
 */
import * as THREE from 'three'
import { compileStyleModel, compileFilter } from '../../style/evaluator.js'
import { isExpression, warnStyle } from '../../style/model.js'

/** @type {THREE.DataTexture | null} round alpha mask of the points (else drawn as squares) */
let pointMask = null

function getPointMask () {
  if (pointMask) return pointMask
  const size = 64
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2)
      const alpha = Math.round(255 * Math.min(1, Math.max(0, (1 - distance) * size / 2))) // anti-aliased edge
      data.fill(alpha, (y * size + x) * 4, (y * size + x) * 4 + 4)
    }
  }
  pointMask = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  pointMask.needsUpdate = true
  return pointMask
}

/**
 * Warns about the properties of a style model the Three.js renderer doesn't draw.
 * @param {Object} model
 * @param {string} context
 */
function warnUnsupported (model, context) {
  const ignored = (property, reason) => warnStyle(`${context}: "${property}" is not drawn by the threejs renderer (${reason}), ignored.`)
  const notDefault = (value, defaultValue) => value !== undefined && (isExpression(value) || value !== defaultValue)
  if (model.point?.icon?.name !== undefined) ignored('icon-image', 'no icons')
  if (notDefault(model.point?.stroke?.width, 0)) ignored('circle-stroke-width', 'no point outline')
  if (notDefault(model.line?.width, 1)) ignored('line-width', 'WebGL lines are 1 px wide')
  if (notDefault(model.polygon?.stroke?.width, 1)) ignored('line-width (polygon outline)', 'WebGL lines are 1 px wide')
  for (const bucket of ['paint', 'layout']) {
    for (const key of Object.keys(model.maplibre?.[bucket] ?? {})) ignored(key, 'MapLibre-only property')
  }
}

/**
 * Materials of one style model.
 */
export class ThreeJsStyle {
  /** @type {Map<string, THREE.Material>} materials by resolved values */
  _materials = new Map()

  /**
   * @param {Object} model - style model
   * @param {string} [context] - for the warnings, e.g. `layer "roads"`
   * @param {{ globalState?: Object }} [options] - the values of `['global-state', name]`
   */
  constructor (model, context = 'style', { globalState } = {}) {
    this._model = model
    this._values = compileStyleModel(model, context, { globalState })
    this._filters = Object.fromEntries(['point', 'line', 'polygon'].map(kind => [kind, compileFilter(model[kind]?.filter ?? null, context, { globalState })]))
    warnUnsupported(model, context)
  }

  /**
   * @param {'point' | 'line' | 'polygon'} kind
   * @param {Object} feature - evaluation feature
   * @param {Object} globals
   * @returns {boolean} whether the style draws this feature (a style layer of its kind, whose filter matches)
   */
  draws (kind, feature, globals) {
    const section = this._model[kind]
    const drawn = kind === 'polygon' ? section?.color !== undefined : kind === 'point' ? section?.color !== undefined : section !== undefined
    return drawn && this._filters[kind](feature, globals)
  }

  /** @returns {boolean} whether a value depends on the zoom (re-evaluate when it changes) */
  get zoomDependent () {
    return this._values.zoomDependent
  }

  /**
   * @param {Object} feature - evaluation feature
   * @param {Object} globals - `{ zoom }`
   * @returns {THREE.PointsMaterial}
   */
  pointMaterial (feature, globals) {
    const color = this._eval('point.color', feature, globals)
    const opacity = this._eval('point.opacity', feature, globals)
    const size = this._eval('point.size', feature, globals)
    return this._material(['point', color, opacity, size], () => new THREE.PointsMaterial({
      ...this._color(color, opacity),
      size: 2 * size, // the style size is a radius
      sizeAttenuation: false,
      alphaMap: getPointMask(),
      alphaTest: 0.01
    }))
  }

  /**
   * @param {Object} feature
   * @param {Object} globals
   * @param {'line' | 'polygon.stroke'} [section]
   * @returns {THREE.LineBasicMaterial}
   */
  lineMaterial (feature, globals, section = 'line') {
    const color = this._eval(`${section}.color`, feature, globals)
    const opacity = this._eval(`${section}.opacity`, feature, globals)
    return this._material(['line', color, opacity], () => new THREE.LineBasicMaterial(this._color(color, opacity)))
  }

  /**
   * @param {Object} feature
   * @param {Object} globals
   * @returns {THREE.MeshBasicMaterial}
   */
  fillMaterial (feature, globals) {
    const color = this._eval('polygon.color', feature, globals)
    const opacity = this._eval('polygon.opacity', feature, globals)
    return this._material(['fill', color, opacity], () => new THREE.MeshBasicMaterial({
      ...this._color(color, opacity),
      side: THREE.DoubleSide
    }))
  }

  /**
   * @returns {boolean} whether polygons get an outline (a visible stroke)
   */
  hasPolygonOutline (feature, globals) {
    return this._model.polygon?.stroke !== undefined &&
      (this._eval('polygon.stroke.opacity', feature, globals) ?? 1) > 0 &&
      (this._eval('polygon.stroke.width', feature, globals) ?? 1) > 0
  }

  /** Releases the materials */
  dispose () {
    for (const material of this._materials.values()) material.dispose()
    this._materials.clear()
  }

  _eval (path, feature, globals) {
    return this._values.get(path).evaluate(feature, globals)
  }

  /**
   * @param {[number, number, number, number] | undefined} rgba
   * @param {number | undefined} opacity
   * @returns {{ color: THREE.Color, opacity: number, transparent: boolean }}
   */
  _color (rgba = [0, 0, 0, 1], opacity = 1) {
    const alpha = rgba[3] * opacity
    // Style colors are sRGB, like MapLibre's (Three.js works in linear space)
    return { color: new THREE.Color().setRGB(rgba[0], rgba[1], rgba[2], THREE.SRGBColorSpace), opacity: alpha, transparent: alpha < 1 }
  }

  _material (key, create) {
    const id = JSON.stringify(key)
    let material = this._materials.get(id)
    if (!material) {
      material = create()
      this._materials.set(id, material)
    }
    return material
  }
}
