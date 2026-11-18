/**
 * @file units.js
 * @description Notation of the units of the data. Datasets write units in
 * many ways (`m s**-1`, `m.s-1`, `m/s`, `kg m**-2`, `Degree true`...):
 * `normalizeUnit()` reads them into a code (`'m/s'`, `'kg/m2'`, `'deg'`) and a
 * symbol to display (`'m/s'`, `'kg/m²'`, `'°'`).
 *
 * Converting the values (e.g. kelvin to degrees Celsius) is the application's
 * job: see the `transformValues` option of the engine (`./transform.js`).
 *
 * @TODO Move to common-ekosystem ?
 */

const SUPERSCRIPTS = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' }

/** Units written as words, by lower-cased notation */
const NAMED_UNITS = {
  'degree true': { code: 'deg', symbol: '°' },
  degree: { code: 'deg', symbol: '°' },
  degrees: { code: 'deg', symbol: '°' },
  deg: { code: 'deg', symbol: '°' },
  degrees_north: { code: 'degN', symbol: '°N' },
  degree_north: { code: 'degN', symbol: '°N' },
  degrees_east: { code: 'degE', symbol: '°E' },
  degree_east: { code: 'degE', symbol: '°E' },
  kelvin: { code: 'K', symbol: 'K' },
  degc: { code: 'degC', symbol: '°C' },
  'deg c': { code: 'degC', symbol: '°C' },
  '°c': { code: 'degC', symbol: '°C' },
  celsius: { code: 'degC', symbol: '°C' },
  degf: { code: 'degF', symbol: '°F' },
  '°f': { code: 'degF', symbol: '°F' },
  fahrenheit: { code: 'degF', symbol: '°F' },
  1: { code: '1', symbol: '' },
  '%': { code: '%', symbol: '%' },
  percent: { code: '%', symbol: '%' }
}

const TOKEN = /^([a-zA-Zµ°%]+)(?:\*\*|\^)?([+-]?\d+)?$/

const superscript = (exponent) => String(exponent).split('').map(c => SUPERSCRIPTS[c] ?? c).join('')

/**
 * @param {string} part - e.g. `'m s**-1'`, `'kg.m-2'`
 * @returns {{ base: string, exponent: number }[] | null} `null` if not a product of powers
 */
function parseProduct (part) {
  const tokens = part.trim().split(/\s+|\.|·|(?<!\*)\*(?!\*)/).filter(Boolean)
  const factors = []
  for (const token of tokens) {
    const match = token.match(TOKEN)
    if (!match) return null
    factors.push({ base: match[1], exponent: match[2] === undefined ? 1 : Number(match[2]) })
  }
  return factors
}

/**
 * Reads a unit notation.
 * @param {string} unit - e.g. `'m s**-1'`, `'K'`, `'Degree true'`
 * @returns {{ code: string, symbol: string } | null} `null` for no unit
 */
export function normalizeUnit (unit) {
  if (unit === undefined || unit === null) return null
  const text = String(unit).trim()
  if (text === '') return null
  const named = NAMED_UNITS[text.toLowerCase()]
  if (named) return { ...named }

  const [numerator, denominator, ...rest] = text.split('/')
  const factors = rest.length === 0 ? parseProduct(numerator) : null
  const divisors = denominator === undefined ? [] : parseProduct(denominator)
  if (!factors || !divisors) return { code: text, symbol: text }
  for (const divisor of divisors) factors.push({ base: divisor.base, exponent: -divisor.exponent })

  const up = factors.filter(f => f.exponent > 0)
  const down = factors.filter(f => f.exponent < 0).map(f => ({ base: f.base, exponent: -f.exponent }))
  const write = (list, power) => list.map(f => f.exponent === 1 ? f.base : f.base + power(f.exponent))
  const join = (numerators, denominators, separator) =>
    (numerators.length > 0 ? numerators.join(separator) : '1') + (denominators.length > 0 ? '/' + denominators.join(separator) : '')
  return {
    code: join(write(up, String), write(down, String), '.'),
    symbol: join(write(up, superscript), write(down, superscript), '·')
  }
}
