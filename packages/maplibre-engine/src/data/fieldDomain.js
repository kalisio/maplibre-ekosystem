/**
 * @file fieldDomain.js
 * @description The value domain (`[min, max]`) a gridded field is colored
 * over, shared by every tile (or viewport mesh) of one layer, so that one
 * value always has the same color — and the legend shows that scale.
 *
 * In order of precedence:
 * 1. `'style'`: `field.domain` of the style, or the stops of its color expression;
 * 2. `'metadata'`: the range the dataset declares for the variable
 *    (`valid_min`/`valid_max`, `valid_range`, `actual_range`);
 * 3. `'data'`: the range of the values received so far for the current time
 *    and level (every tile, every viewport), which only grows — until the
 *    data changes (`reset()`): the next values received then replace it.
 */
export class FieldDomain {
  /** @type {[number, number] | null} */
  _fixed = null

  /** @type {'style' | 'metadata' | null} */
  _fixedSource = null

  /** @type {[number, number] | null} */
  _observed = null

  _resetPending = false

  /** @type {Set<(domain: [number, number] | null) => void>} */
  _listeners = new Set()

  /**
   * @param {[number, number]} [domain] - domain of the style
   */
  constructor (domain) {
    if (isDomain(domain)) {
      this._fixed = [...domain]
      this._fixedSource = 'style'
    }
  }

  /** @returns {[number, number] | null} the current domain, `null` while unknown */
  get value () {
    return this._fixed ?? this._observed
  }

  /** @returns {'style' | 'metadata' | 'data' | null} where the current domain comes from */
  get source () {
    if (this._fixed) return this._fixedSource
    return this._observed ? 'data' : null
  }

  /** @returns {boolean} whether the domain is known in advance (style or metadata) */
  get isFixed () {
    return this._fixed !== null
  }

  /**
   * @param {(domain: [number, number] | null) => void} listener - called when the domain changes
   * @returns {() => void} unsubscribes
   */
  onChange (listener) {
    this._listeners.add(listener)
    return () => this._listeners.delete(listener)
  }

  /**
   * Sets a domain known in advance (style or dataset metadata).
   * @param {[number, number] | null} domain - `null` drops it
   * @param {'style' | 'metadata'} source
   */
  setFixed (domain, source) {
    const before = this.value
    this._fixed = isDomain(domain) ? [...domain] : null
    this._fixedSource = this._fixed ? source : null
    this._changed(before)
  }

  /**
   * Takes into account the values received for the current data.
   * @param {number} min
   * @param {number} max
   * @returns {boolean} whether the domain changed
   */
  observe (min, max) {
    if (!Number.isFinite(min) || !Number.isFinite(max)) return false
    const before = this.value
    if (this._resetPending || !this._observed) {
      this._observed = [min, max]
      this._resetPending = false
    } else {
      this._observed = [Math.min(this._observed[0], min), Math.max(this._observed[1], max)]
    }
    return this._changed(before)
  }

  /**
   * The data changes (time, level, variable): the next values received replace
   * the observed domain (kept until then, so that the current rendering keeps
   * its colors).
   */
  reset () {
    this._resetPending = true
  }

  _changed (before) {
    const after = this.value
    const changed = before?.[0] !== after?.[0] || before?.[1] !== after?.[1]
    if (changed) {
      for (const listener of this._listeners) listener(after)
    }
    return changed
  }
}

const isDomain = (domain) => Array.isArray(domain) && domain.length === 2 && domain.every(Number.isFinite)

/**
 * Range a dataset declares for a variable, from its CF-like attributes.
 * @param {Object} [attributes] - attributes of the variable
 * @returns {[number, number] | null}
 */
export function attributesDomain (attributes) {
  if (!attributes || typeof attributes !== 'object') return null
  const { valid_min: validMin, valid_max: validMax, valid_range: validRange, actual_range: actualRange } = attributes
  const candidates = [[validMin, validMax], validRange, actualRange]
  for (const candidate of candidates) {
    const domain = Array.isArray(candidate) ? candidate.map(Number) : null
    if (isDomain(domain) && domain[0] < domain[1]) return domain
  }
  return null
}

/**
 * Value marking the missing data of a variable, from its CF/GRIB attributes.
 * @param {Object} [attributes]
 * @returns {number | undefined}
 */
export function missingValueOf (attributes) {
  const value = attributes?._FillValue ?? attributes?.missing_value ?? attributes?.GRIB_missingValue
  const number = Array.isArray(value) ? Number(value[0]) : Number(value)
  return value === undefined || value === null || !Number.isFinite(number) ? undefined : number
}

/**
 * @param {*} value
 * @param {number} [missingValue] - see `missingValueOf()`, compared with a relative
 *   tolerance (values often go through float32)
 * @returns {boolean} whether the value is a valid measure (finite, not the missing value)
 */
export function isValidValue (value, missingValue) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false
  if (missingValue === undefined) return true
  return Math.abs(value - missingValue) > Math.abs(missingValue) * 1e-6
}
