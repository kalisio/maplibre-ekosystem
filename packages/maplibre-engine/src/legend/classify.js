/**
 * @file classify.js
 * @description Reads the classes a data-driven style value draws, to describe
 * them in a legend: the categories of a `match`, the intervals of a `step`,
 * the stops of an `interpolate` — on a feature property (`['get', name]`).
 *
 * Each class gives:
 * - `label`: a default label (the values, or the interval);
 * - `value`: a representative property value, to evaluate the symbol drawn
 *   for the class with the style's own expressions;
 * - `test`: a MapLibre filter expression matching the features of the class,
 *   to know whether some are rendered (screen legend).
 *
 * A step or interpolation on the zoom is looked through: the classes are read
 * in its first output (`['interpolate', ['linear'], ['zoom'], 5, ['match', ...], ...]`).
 */
import { isExpression } from '../style/model.js'

/** Type conversions/assertions that may wrap the property read */
const CONVERSIONS = new Set(['to-number', 'number', 'to-string', 'string', 'to-boolean', 'boolean'])

/**
 * @param {*} input - input expression of a match/step/interpolate
 * @returns {{ property: string, toProperty: (value: *) => * } | undefined} the feature
 *   property it reads, if it only reads one, and the property value giving an
 *   input value (e.g. an array for `['at', 0, ['get', name]]`)
 */
export function inputProperty (input) {
  if (!isExpression(input)) return undefined
  const [operator, ...args] = input
  if (operator === 'get' && args.length === 1 && typeof args[0] === 'string') return { property: args[0], toProperty: (value) => value }
  if (CONVERSIONS.has(operator)) return inputProperty(args[0])
  if (operator === 'at' && Number.isInteger(args[0])) {
    const reader = inputProperty(args[1])
    return reader && { property: reader.property, toProperty: (value) => reader.toProperty(Array(args[0] + 1).fill(value)) }
  }
  return undefined
}

/**
 * @param {*} expression
 * @returns {boolean} whether the expression reads feature properties
 */
export function readsProperties (expression) {
  if (!isExpression(expression)) return false
  const [operator, ...args] = expression
  if (operator === 'literal') return false
  if (['get', 'has', 'properties', 'id'].includes(operator)) return true
  return args.some(readsProperties)
}

/** Formats a value of a label (4 significant digits for a decimal number) */
const format = (value) => typeof value === 'number' && !Number.isInteger(value) ? String(Number(value.toPrecision(4))) : String(value)

/**
 * @param {Array} expression - `['match', input, label, output, ..., fallback]`
 * @param {Array} input
 * @param {{ property: string, toProperty: Function }} reader
 */
function matchClassifier (expression, input, { property, toProperty }) {
  const branches = expression.slice(2, -1)
  const classes = []
  const allValues = []
  for (let i = 0; i < branches.length; i += 2) {
    const values = Array.isArray(branches[i]) ? branches[i] : [branches[i]]
    allValues.push(...values)
    classes.push({ label: values.map(format).join(', '), value: values[0], values, test: ['match', input, values, true, false] })
  }
  if (allValues.length === 0) return null
  const numeric = allValues.every(value => typeof value === 'number')
  // A value of no category, to evaluate the fallback output
  const other = numeric ? Math.max(...allValues) + 1 : '\u0000'
  classes.push({ fallback: true, value: other, test: ['match', input, allValues, false, true] })
  return { property, toProperty, kind: 'match', input, classes }
}

/**
 * @param {Array} expression - `['step', input, output0, stop1, output1, ...]`
 * @param {Array} input
 * @param {{ property: string, toProperty: Function }} reader
 */
function stepClassifier (expression, input, { property, toProperty }) {
  const stops = expression.slice(3).filter((_, i) => i % 2 === 0)
  if (stops.length === 0 || !stops.every(Number.isFinite)) return null
  const classes = [{
    label: `< ${format(stops[0])}`,
    value: stops[0] - 1,
    range: [null, stops[0]],
    test: ['<', input, stops[0]]
  }]
  stops.forEach((stop, i) => {
    const next = stops[i + 1]
    classes.push(next === undefined
      ? { label: `≥ ${format(stop)}`, value: stop, range: [stop, null], test: ['>=', input, stop] }
      : { label: `${format(stop)} – ${format(next)}`, value: stop, range: [stop, next], test: ['all', ['>=', input, stop], ['<', input, next]] })
  })
  return { property, toProperty, kind: 'step', input, classes }
}

/**
 * @param {Array} expression - `['interpolate', type, input, stop1, output1, ...]`
 * @param {Array} input
 * @param {{ property: string, toProperty: Function }} reader
 */
function interpolateClassifier (expression, input, { property, toProperty }) {
  const stops = expression.slice(3).filter((_, i) => i % 2 === 0)
  if (stops.length === 0 || !stops.every(Number.isFinite)) return null
  // A stop is "present" when a value lies between its neighbours
  const classes = stops.map((stop, i) => {
    const previous = stops[i - 1]
    const next = stops[i + 1]
    const conditions = []
    if (previous !== undefined) conditions.push(['>', input, previous])
    if (next !== undefined) conditions.push(['<', input, next])
    const test = conditions.length === 0 ? true : conditions.length === 1 ? conditions[0] : ['all', ...conditions]
    return { label: format(stop), value: stop, test }
  })
  return { property, toProperty, kind: 'interpolate', input, classes }
}

/**
 * @param {*} expression - a style value
 * @returns {{ property: string, toProperty: (value: *) => *, kind: 'match' | 'step' | 'interpolate', input: Array,
 *   classes: { label?: string, value: *, test: Array | boolean, range?: [number | null, number | null], fallback?: boolean }[] } | null}
 *   the classes the value draws, `null` for a constant or an expression that
 *   can't be described automatically (`case`, a color read from the data...)
 */
export function findClassifier (expression) {
  if (!isExpression(expression)) return null
  const [operator] = expression
  if (operator === 'match') {
    const reader = inputProperty(expression[1])
    return reader ? matchClassifier(expression, expression[1], reader) : null
  }
  if (operator === 'step') {
    const input = expression[1]
    if (isZoom(input)) return findClassifier(expression[2])
    const reader = inputProperty(input)
    return reader ? stepClassifier(expression, input, reader) : null
  }
  if (typeof operator === 'string' && operator.startsWith('interpolate')) {
    const input = expression[2]
    if (isZoom(input)) return findClassifier(expression[4])
    const reader = inputProperty(input)
    return reader ? interpolateClassifier(expression, input, reader) : null
  }
  return null
}

const isZoom = (input) => isExpression(input) && input[0] === 'zoom'
