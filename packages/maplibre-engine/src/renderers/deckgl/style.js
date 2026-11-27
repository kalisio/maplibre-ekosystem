/**
 * @file style.js
 * @description deck.gl translation of the style model (see
 * `../style/model.js`):
 *
 * - point clouds: a `circle` style layer — `circle-color` (points without a
 *   color of their own), `circle-radius` (px), `circle-opacity` — constants
 *   only, the points of a point cloud having no properties to evaluate
 *   expressions on;
 * - meshes: a `color-relief` style layer, a color ramp over the vertex values
 *   (see `../style/ramp.js`) and an opacity.
 *
 * Anything else is ignored with a warning.
 */
import { compileStyleValue } from '../../style/evaluator.js'
import { resolveFieldStyle } from '../../style/ramp.js'
import { isExpression, warnStyle } from '../../style/model.js'

const ignored = (context, property, reason) =>
  warnStyle(`${context}: "${property}" is not drawn by the deckgl renderer (${reason}), ignored.`)

/** Warns about the sections a deck.gl rendering doesn't read */
function warnSections (model, keep, context) {
  for (const section of ['point', 'line', 'polygon', 'raster', 'field']) {
    if (section !== keep && model[section] !== undefined) ignored(context, section, `not used by a ${keep === 'point' ? 'point cloud' : 'mesh'}`)
  }
  for (const bucket of ['paint', 'layout']) {
    for (const key of Object.keys(model.maplibre?.[bucket] ?? {})) ignored(context, key, 'MapLibre-only property')
  }
}

/**
 * @param {Object} model - style model
 * @param {string} [context]
 * @param {{ globalState?: Object }} [options] - the values of `['global-state', name]`
 * @returns {{ color?: number[], size?: number, opacity?: number }} `color` as `[r, g, b, a]` (0–255)
 */
export function pointCloudStyle (model, context = 'style', { globalState } = {}) {
  warnSections(model, 'point', context)
  const point = model.point ?? {}
  if (point.stroke?.width > 0 || isExpression(point.stroke?.width)) ignored(context, 'circle-stroke-width', 'points of a point cloud are dots')
  const constant = (property) => {
    const value = point[property]
    if (value === undefined) return undefined
    const compiled = compileStyleValue(`point.${property}`, value, context, { globalState })
    // An expression of the global state only is a constant for every point
    if (!compiled.constant) {
      ignored(context, `point.${property}`, 'the points of a point cloud have no properties, only constants (or global state) are supported')
      return undefined
    }
    return compiled.evaluate()
  }
  const rgba = constant('color')
  return {
    color: rgba && rgba.map(c => Math.round(c * 255)),
    size: constant('size'),
    opacity: constant('opacity')
  }
}

/**
 * @param {Object} model - style model
 * @param {string} [context]
 * @param {{ globalState?: Object }} [options] - the values of `['global-state', name]`
 * @returns {{ colorRange: string[], domain?: [number, number], opacity?: number }}
 */
export function meshStyle (model, context = 'style', { globalState } = {}) {
  warnSections(model, 'field', context)
  return resolveFieldStyle(model.field, { compile: compileStyleValue, context, globalState })
}
