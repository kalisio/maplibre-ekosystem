/**
 * @file transform.js
 * @description Transformation of the data values by the application, before
 * they are displayed (e.g. kelvin to degrees Celsius, with its own conversion
 * library) — the `transformValues` option of the engine.
 *
 * The application gives a function called once per layer and variable (or
 * feature property), which returns how to transform its values:
 *
 * ```js
 * transformValues: ({ layerId, definition, variable, units }) => {
 *   if (units?.code === 'K') return { transform: (value) => value - 273.15, units: '°C' }
 *   // or a function (the unit stays), or nothing (the values stay)
 * }
 * ```
 *
 * - `units` is the unit the dataset declares for the variable (`{ code, symbol }`,
 *   see `./units.js`), `null` if unknown (e.g. a plain GeoJSON property);
 * - the returned `units` is the unit of the transformed values, shown by the
 *   legends and the probes.
 *
 * Every displayed value goes through it: the rendering (so a field's
 * `style.domain` is written in the transformed unit), the color scales and
 * legends, the probes, and the numeric properties of the GeoJSON features
 * (so the style expressions use the transformed values). Missing values are
 * never transformed.
 *
 * @typedef {Object} ValueTransformContext
 * @property {string} layerId
 * @property {Object} definition - the layer definition
 * @property {string} variable - the variable or feature property
 * @property {{ code: string, symbol: string } | null} units - its unit, if known
 *
 * @typedef {(context: ValueTransformContext) => ((value: number) => number)
 *   | { transform: (value: number) => number, units?: string } | null | undefined} ValueTransformFactory
 */
import { normalizeUnit } from './units.js'
import { isValidValue } from './fieldDomain.js'

/**
 * @param {ValueTransformFactory | undefined} factory
 * @param {ValueTransformContext} context
 * @returns {{ transform: ((value: number) => number) | null, units: { code: string, symbol: string } | null }}
 *   the transformation of the values (`null`: none) and the unit of the result
 */
export function resolveValueTransform (factory, context) {
  const none = { transform: null, units: context.units ?? null }
  if (typeof factory !== 'function') return none
  let result
  try {
    result = factory(context)
  } catch (error) {
    console.error(`[transformValues] Failed for "${context.variable}" of layer "${context.layerId}", the values are not transformed:`, error)
    return none
  }
  if (typeof result === 'function') return { transform: result, units: none.units }
  if (result && typeof result.transform === 'function') {
    return { transform: result.transform, units: result.units === undefined ? none.units : normalizeUnit(result.units) }
  }
  return none
}

/**
 * Transforms values: a number, or nested arrays of them (e.g. one per time).
 * @param {*} values
 * @param {(value: number) => number} transform
 * @param {number} [missingValue] - left out, as `null`
 * @returns {*}
 */
export function transformValues (values, transform, missingValue) {
  if (Array.isArray(values)) return values.map(value => transformValues(value, transform, missingValue))
  if (typeof values !== 'number') return values
  return isValidValue(values, missingValue) ? transform(values) : null
}

/**
 * Transforms the numeric properties of GeoJSON features.
 * @param {Object} data - a FeatureCollection or a Feature
 * @param {(property: string) => ((value: number) => number) | null} transformOf - the
 *   transformation of a property, `null` for none
 * @returns {Object} new GeoJSON if a value changed (the input is left untouched), else the input
 */
export function transformGeoJSON (data, transformOf) {
  const transformFeature = (feature) => {
    const properties = feature?.properties
    if (!properties || typeof properties !== 'object') return feature
    let changed = null
    for (const [name, value] of Object.entries(properties)) {
      const numeric = typeof value === 'number' || (Array.isArray(value) && value.some(v => typeof v === 'number'))
      if (!numeric) continue
      const transform = transformOf(name)
      if (!transform) continue
      changed ??= { ...properties }
      changed[name] = transformValues(value, transform)
    }
    return changed ? { ...feature, properties: changed } : feature
  }
  if (data?.type === 'FeatureCollection' && Array.isArray(data.features)) {
    const features = data.features.map(transformFeature)
    return features.some((feature, i) => feature !== data.features[i]) ? { ...data, features } : data
  }
  if (data?.type === 'Feature') return transformFeature(data)
  return data
}
