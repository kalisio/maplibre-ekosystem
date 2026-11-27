/**
 * @file evaluator.js
 * @description JavaScript evaluation of the style model (see `./model.js`)
 * and of filter expressions, for the renderers that are not MapLibre
 * (Three.js, deck.gl). Backed by `@maplibre/maplibre-gl-style-spec`, the
 * same expression engine as MapLibre: a value is computed exactly as
 * MapLibre would compute it.
 *
 * Only imported by the renderer plugins (`../three`, `../deckgl`): a 2D
 * application never bundles it.
 *
 * **Global state** (`['global-state', name]`): the values are read in the
 * `globalState` object given at compilation, the engine's (see
 * `MapEngine.setGlobalState()`). It is read at each evaluation, not copied: a
 * compiled value follows the changes of the state. A value reading only the
 * global state is `constant` (it doesn't depend on the feature nor the zoom):
 * the renderers evaluate it again when the state changes, as for a new style.
 */

import { createPropertyExpression, featureFilter, latest } from '@maplibre/maplibre-gl-style-spec'
import { isExpression, warnStyle } from './model.js'

/** Style-spec property describing the type and default of each model property */
const PROPERTY_SPECS = {
  'point.color': latest.paint_circle['circle-color'],
  'point.opacity': latest.paint_circle['circle-opacity'],
  'point.size': latest.paint_circle['circle-radius'],
  'point.stroke.color': latest.paint_circle['circle-stroke-color'],
  'point.stroke.width': latest.paint_circle['circle-stroke-width'],
  'point.stroke.opacity': latest.paint_circle['circle-stroke-opacity'],
  'point.icon.color': latest.paint_symbol['icon-color'],
  'point.icon.opacity': latest.paint_symbol['icon-opacity'],
  'point.icon.size': latest.layout_symbol['icon-size'],
  'point.icon.name': latest.layout_symbol['icon-image'],
  'line.color': latest.paint_line['line-color'],
  'line.width': latest.paint_line['line-width'],
  'line.opacity': latest.paint_line['line-opacity'],
  'polygon.color': latest.paint_fill['fill-color'],
  'polygon.opacity': latest.paint_fill['fill-opacity'],
  'polygon.stroke.color': latest.paint_line['line-color'],
  'polygon.stroke.width': latest.paint_line['line-width'],
  'polygon.stroke.opacity': latest.paint_line['line-opacity'],
  'raster.opacity': latest.paint_raster['raster-opacity'],
  'field.color': latest['paint_color-relief']['color-relief-color'],
  'field.opacity': latest['paint_color-relief']['color-relief-opacity']
}

/** GeoJSON geometry type → style-spec feature type (`['geometry-type']`) */
const FEATURE_TYPES = {
  Point: 1,
  MultiPoint: 1,
  LineString: 2,
  MultiLineString: 2,
  Polygon: 3,
  MultiPolygon: 3
}

/**
 * @param {Object} color - style-spec `Color` (premultiplied)
 * @returns {[number, number, number, number]} `[r, g, b, a]`, 0–1, not premultiplied
 */
const toRgba = (color) => color?.rgb ?? color

/**
 * The feature as the expression engine expects it.
 * @param {Object} feature - GeoJSON feature
 * @param {string} [geometryType] - GeoJSON type of the (part of the) geometry being drawn
 * @returns {{ type: number, id?: *, properties: Object }}
 */
export function toEvaluationFeature (feature, geometryType = feature?.geometry?.type) {
  return { type: FEATURE_TYPES[geometryType] ?? 0, id: feature?.id, properties: feature?.properties ?? {} }
}

/**
 * Compiles one value of the style model.
 * @param {string} path - model property, e.g. `'point.color'`
 * @param {*} value - constant or expression
 * @param {string} [context] - for the warnings
 * @param {{ spec?: Object, globalState?: Object }} [options] - `spec`: style-spec property describing
 *   the value, for a value that isn't a typed model property (e.g. `latest.layout_symbol['icon-image']`);
 *   `globalState`: the values of `['global-state', name]`
 * @returns {{ evaluate: (feature?: Object, globals?: Object) => *, constant: boolean, zoomDependent: boolean }}
 *   `evaluate()` returns colors as `[r, g, b, a]` (0–1); `undefined` for an undefined value
 */
export function compileStyleValue (path, value, context = 'style', { spec: propertySpec, globalState } = {}) {
  if (value === undefined || value === null) return { evaluate: () => undefined, constant: true, zoomDependent: false }
  const spec = propertySpec ?? PROPERTY_SPECS[path]
  if (!spec) {
    // Not a typed model property (e.g. an icon name): only constants are meaningful here
    return { evaluate: () => value, constant: !isExpression(value), zoomDependent: false }
  }
  const compiled = createPropertyExpression(value, `${context}:${path}`, spec, globalState)
  if (compiled.result === 'error') {
    warnStyle(`${context}: invalid value of "${path}" (${compiled.value.map(error => error.message).join(', ')}), the default is used.`)
    return compileStyleValue(path, spec.default, context, { spec })
  }
  const expression = compiled.value
  const isColor = spec.type === 'color'
  const featureConstant = expression.kind === 'constant' || expression.kind === 'camera'
  return {
    constant: expression.kind === 'constant',
    zoomDependent: expression.kind === 'camera' || expression.kind === 'composite',
    evaluate (feature, globals = { zoom: 0 }) {
      const result = expression.evaluate(globals, featureConstant ? undefined : feature, {})
      return isColor ? toRgba(result) : result
    }
  }
}

/**
 * Compiles every value of a style model section.
 * @param {Object} model - style model
 * @param {string} [context]
 * @param {{ globalState?: Object }} [options] - see `compileStyleValue()`
 * @returns {{ get: (path: string) => ReturnType<typeof compileStyleValue>, zoomDependent: boolean }}
 */
export function compileStyleModel (model, context = 'style', { globalState } = {}) {
  const compiled = new Map()
  const walk = (object, prefix) => {
    for (const [key, value] of Object.entries(object ?? {})) {
      const path = prefix ? `${prefix}.${key}` : key
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) walk(value, path)
      else compiled.set(path, compileStyleValue(path, value, context, { globalState }))
    }
  }
  for (const section of ['point', 'line', 'polygon', 'raster', 'field']) walk(model[section], section)
  const none = compileStyleValue('', undefined)
  return {
    get: (path) => compiled.get(path) ?? none,
    zoomDependent: [...compiled.values()].some(value => value.zoomDependent)
  }
}

/**
 * Compiles a MapLibre filter expression into a predicate.
 * @param {Array | null} expression
 * @param {string} [context]
 * @param {{ globalState?: Object }} [options] - see `compileStyleValue()`
 * @returns {(feature: Object, globals?: Object) => boolean} takes an evaluation feature
 *   (see `toEvaluationFeature()`)
 */
export function compileFilter (expression, context = 'filter', { globalState } = {}) {
  if (!expression) return () => true
  try {
    const { filter } = featureFilter(expression, context, globalState)
    return (feature, globals = { zoom: 0 }) => filter(globals, feature)
  } catch (error) {
    warnStyle(`${context}: invalid filter (${error.message}), nothing matches it.`)
    return () => false
  }
}
