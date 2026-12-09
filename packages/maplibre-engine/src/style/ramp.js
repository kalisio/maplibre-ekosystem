/**
 * @file ramp.js
 * @description Color ramps of the surfaces colored by their value (gridded
 * fields, meshes): the `field` section of the style model (see `./model.js`)
 * resolved into what their renderers consume — a list of colors spread
 * linearly over a `domain` (a GPU colormap).
 *
 * - `field.color` (`color-relief-color` of the `color-relief` style layer): a
 *   constant, or an expression of `['elevation']` — the value of the field —
 *   (`interpolate`, `step`...), sampled over the range of its stops;
 * - none: the default diverging ramp.
 *
 * `field.domain` (`metadata.domain` of the style layer) says how the stops are read:
 * - `'absolute'` (default): field values, their range is the domain;
 * - `'relative'`: positions in [0, 1], 0 being the minimum of the data and 1
 *   its maximum. No domain is returned (`relative: true`).
 *
 * Without a domain the renderers use the range of the values they display.
 */
import { isExpression, warnStyle } from './model.js'

/** Default diverging color ramp (blue → white → red) */
export const DEFAULT_COLOR_RANGE = ['#2166ac', '#f7f7f7', '#b2182b']

/** Number of colors of a lookup table (see `colorLookupTable()`) */
export const LOOKUP_TABLE_SIZE = 256

/**
 * @param {string} hex e.g. `'#2166ac'`
 * @returns {[number, number, number]} 0–255
 */
export const hexToRgb = (hex) => {
  const n = Number.parseInt(hex.replace('#', ''), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Lookup tables already built, by color ramp (`colorRange.join()`) */
const lookupTables = new Map()
/** Number of lookup tables kept (a ramp changes rarely, few are in use at once) */
const LOOKUP_TABLES_KEPT = 32

/**
 * The colors of a ramp, linearly interpolated into `LOOKUP_TABLE_SIZE` RGBA
 * entries: coloring a value is then one index computation and a read (see
 * `lookupIndex()`), instead of parsing and interpolating the colors for each
 * value. Built once per ramp (cached), the same colormap as the GPU's.
 * @param {string[]} colorRange - hex colors, low → high
 * @returns {Uint8ClampedArray} `LOOKUP_TABLE_SIZE * 4` bytes, alpha 255
 */
export function colorLookupTable (colorRange = DEFAULT_COLOR_RANGE) {
  const key = colorRange.join()
  let table = lookupTables.get(key)
  if (table) return table
  const stops = colorRange.map(hexToRgb)
  if (stops.length === 1) stops.push(stops[0])
  const n = stops.length - 1
  table = new Uint8ClampedArray(LOOKUP_TABLE_SIZE * 4)
  for (let i = 0; i < LOOKUP_TABLE_SIZE; i++) {
    const segment = (i / (LOOKUP_TABLE_SIZE - 1)) * n
    const idx = Math.min(Math.floor(segment), n - 1)
    const f = segment - idx
    const [r0, g0, b0] = stops[idx]
    const [r1, g1, b1] = stops[idx + 1]
    table[i * 4] = r0 + (r1 - r0) * f
    table[i * 4 + 1] = g0 + (g1 - g0) * f
    table[i * 4 + 2] = b0 + (b1 - b0) * f
    table[i * 4 + 3] = 255
  }
  if (lookupTables.size >= LOOKUP_TABLES_KEPT) lookupTables.delete(lookupTables.keys().next().value)
  lookupTables.set(key, table)
  return table
}

/**
 * @param {number} value
 * @param {number} min - start of the domain
 * @param {number} scale - `(LOOKUP_TABLE_SIZE - 1) / (max - min)`, computed once
 * @returns {number} byte offset of the value's color in a `colorLookupTable()`
 */
export function lookupIndex (value, min, scale) {
  const i = Math.round((value - min) * scale)
  // `i > 0` is false for NaN as well: the first color
  if (!(i > 0)) return 0
  return (i < LOOKUP_TABLE_SIZE ? i : LOOKUP_TABLE_SIZE - 1) * 4
}

/**
 * @param {[number, number]} domain
 * @returns {number} the `scale` of `lookupIndex()`
 */
export const lookupScale = ([min, max]) => (LOOKUP_TABLE_SIZE - 1) / (max - min || 1)

/** Number of colors sampled from an expression (the GPU interpolates between them) */
const SAMPLES = 64

/**
 * @param {Array} expression
 * @returns {[number, number] | undefined} first and last stop of a top-level
 *   `interpolate*` / `step` expression
 */
export function stopsDomain (expression) {
  if (!isExpression(expression)) return undefined
  const [operator] = expression
  // ['interpolate', type, input, stop, output, ...] / ['step', input, output, stop, output, ...]
  if (!operator.startsWith('interpolate') && operator !== 'step') return undefined
  const stops = expression.slice(3).filter((_, i) => i % 2 === 0)
  const numbers = stops.filter(Number.isFinite)
  return numbers.length > 0 ? [Math.min(...numbers), Math.max(...numbers)] : undefined
}

/** `[r, g, b, a]` (0–1) → `'#rrggbb'` */
const toHex = ([r, g, b]) => '#' + [r, g, b].map(c => Math.round(c * 255).toString(16).padStart(2, '0')).join('')

/**
 * @param {Object} [field] - `field` section of a style model
 * @returns {boolean} whether resolving it needs the expression evaluator
 */
export function needsEvaluator (field = {}) {
  return field.color !== undefined
}

/**
 * @param {Object} [field] - `field` section of a style model
 * @param {Object} options
 * @param {Function} [options.compile] - `compileStyleValue` of `./evaluator.js`, required
 *   when `needsEvaluator(field)`
 * @param {string} [options.context] - for the warnings
 * @param {Object} [options.globalState] - the values of `['global-state', name]`
 * @returns {{ colorRange: string[], domain?: [number, number], opacity?: number, relative?: true }}
 *   `relative`: the domain is the range of the data (see the file header)
 */
export function resolveFieldStyle (field = {}, { compile, context = 'style', globalState } = {}) {
  const { opacity } = field
  if (field.domain !== undefined && !DOMAINS.includes(field.domain)) {
    warnStyle(`${context}: unknown "metadata.domain" ${JSON.stringify(field.domain)} of the color-relief layer, use ${DOMAINS.map(domain => `'${domain}'`).join(' or ')}; 'absolute' is used.`)
  }
  const relative = field.domain === 'relative'
  const result = (colorRange, domain) => relative ? { colorRange, domain: undefined, opacity, relative } : { colorRange, domain, opacity }
  if (field.color === undefined) return result(DEFAULT_COLOR_RANGE)
  const color = compile('field.color', field.color, context, { globalState })
  if (color.constant && !isExpression(field.color)) {
    const hex = toHex(color.evaluate())
    return result([hex, hex])
  }
  const domain = stopsDomain(field.color)
  if (!domain) {
    warnStyle(`${context}: "color-relief-color" needs top-level interpolate or step stops to be sampled, the default color ramp is used.`)
    return result(DEFAULT_COLOR_RANGE)
  }
  if (relative && (domain[0] < 0 || domain[1] > 1)) {
    warnStyle(`${context}: with a 'relative' domain, the stops of "color-relief-color" are positions in [0, 1], got [${domain[0]}, ${domain[1]}].`)
  }
  // A relative ramp covers [0, 1] whatever its stops: before the first stop
  // and after the last one, the colors of the end stops
  const [min, max] = relative ? [0, 1] : domain
  const colorRange = Array.from({ length: SAMPLES }, (_, i) => {
    const value = min + (max - min) * i / (SAMPLES - 1)
    return toHex(color.evaluate(undefined, { zoom: 0, elevation: value }))
  })
  return result(colorRange, domain)
}

/** Values of `field.domain` (`metadata.domain` of a color-relief style layer) */
const DOMAINS = ['absolute', 'relative']

/**
 * `resolveFieldStyle()`, loading the expression evaluator only when needed
 * (it isn't bundled with the core of a 2D application otherwise).
 * @param {Object} [field]
 * @param {string} [context]
 * @param {{ globalState?: Object }} [options] - the values of `['global-state', name]`
 * @returns {Promise<{ colorRange: string[], domain?: [number, number], opacity?: number }>}
 */
export async function loadFieldStyle (field = {}, context = 'style', { globalState } = {}) {
  const compile = needsEvaluator(field) ? (await import('./evaluator.js')).compileStyleValue : undefined
  return resolveFieldStyle(field, { compile, context, globalState })
}
