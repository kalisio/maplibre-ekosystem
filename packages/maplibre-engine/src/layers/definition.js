/**
 * @file definition.js
 * @description Layer definition schema: validation and normalization of the
 * object given to `LayerManager.add()` / `MapEngine.addLayer()`.
 *
 * A definition is organized in sections, each with one responsibility:
 *
 * ```js
 * {
 *   id: 'temperature',             // required, unique
 *   name: 'Temperature',           // display name (not used by the engine)
 *   type: 'vector',                // the representation: what is drawn
 *   renderer: 'maplibre',          // optional: which rendering engine draws it (default: the type's)
 *   visible: true,
 *   source: {                      // where the data comes from
 *     data, url, tiles, wms,       // one of them, depending on the type
 *     format,                      // 'geojson', 'kml', 'kazarr', 'mvt', '3d-tiles', 'las'... (inferred when possible)
 *     layer, promoteId,            // vector tiles: layer of the tiles drawn, property used as feature id
 *     minzoom, maxzoom,            // zoom range of the tiles (tiled sources without TileJSON)
 *     connection,                  // name of the connection authenticating the requests
 *     options,                     // provider query options (e.g. Kazarr variable, level, bbox)
 *     tileSize, attribution
 *   },
 *   style: [{ type, paint, layout, filter }],   // MapLibre style layers (see ./style/model.js)
 *   filters: [{ id, name, active, expression, style }],   // a filter's style is merged over the layer's, by layer type
 *   time: { strategy, field, step, urlTemplate },   // present ⇔ the layer is temporal
 *   interaction: { clickable, popup },
 *   minzoom, maxzoom,
 *   legend: [...],                 // KDK legend sections; false: no legend; unset: derived from the style
 *   metadata: { ... },             // free application data, never read by the engine
 *   ...                            // type-specific keys (e.g. `cluster` for 'vector', `rendering` for 'field')
 * }
 * ```
 *
 * Validation is strict: an unknown key is an error, not a silently ignored
 * typo.
 */

import { validateStyleLayers } from '../style/model.js'

/** Keys every layer type accepts */
const COMMON_KEYS = new Set([
  'id', 'name', 'type', 'renderer', 'visible', 'source', 'style', 'filters',
  'time', 'interaction', 'minzoom', 'maxzoom', 'legend', 'metadata'
])

const SOURCE_KEYS = new Set([
  'data', 'url', 'tiles', 'wms', 'format', 'connection', 'options', 'tileSize', 'attribution', 'bounds',
  'layer', 'promoteId', 'minzoom', 'maxzoom'
])

const TIME_KEYS = new Set(['strategy', 'field', 'step', 'urlTemplate'])

const INTERACTION_KEYS = new Set(['clickable', 'popup'])

const FILTER_KEYS = new Set(['id', 'name', 'active', 'expression', 'style'])

/**
 * Temporal strategies, see `Layer.setTime()`:
 * - `'reload'`: the dataset is fetched again from the provider for the new time
 * - `'filter'`: the dataset is loaded once, the features of the current time window are filtered client-side
 * - `'renderer'`: the renderer itself requests the data of the new time (tile url template, streamed data)
 */
export const TEMPORAL_STRATEGIES = ['reload', 'filter', 'renderer']

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * Error raised for an invalid layer definition.
 */
export class LayerDefinitionError extends Error {
  /**
   * @param {string} layerId
   * @param {string[]} problems
   */
  constructor (layerId, problems) {
    super(`[LayerDefinition] Invalid definition of layer "${layerId ?? '?'}":\n  - ${problems.join('\n  - ')}`)
    this.name = 'LayerDefinitionError'
    this.layerId = layerId
    this.problems = problems
  }
}

/**
 * @param {Object} definition
 * @returns {string | null} the scheme of `definition.source.url` without the
 *   trailing colon (e.g. `'kazarr'`, `'https'`), or `null`
 */
export function getUrlProtocol (definition) {
  const url = definition?.source?.url
  if (!url) return null
  try {
    return new URL(url).protocol.replace(':', '')
  } catch {
    return null
  }
}

/**
 * Format of the data of a source, when not given explicitly:
 * - `kazarr://` and `kml://` urls → `'kazarr'`, `'kml'`
 * - a known file extension (`.geojson`, `.json`, `.kml`, `.las`, `.laz`)
 * - inline GeoJSON `data` object (with a `type`) → `'geojson'`
 * @param {Object} source
 * @returns {string | undefined}
 */
export function inferSourceFormat (source) {
  if (!source) return undefined
  if (source.format) return source.format
  const url = source.url
  if (typeof url === 'string') {
    const scheme = url.split(':')[0]
    if (scheme === 'kazarr' || scheme === 'kml') return scheme
    const path = url.split(/[?#]/)[0].toLowerCase()
    if (path.endsWith('.geojson') || path.endsWith('.json')) return 'geojson'
    if (path.endsWith('.kml')) return 'kml'
    if (path.endsWith('.las') || path.endsWith('.laz')) return 'las'
  }
  if (isPlainObject(source.data) && typeof source.data.type === 'string') return 'geojson'
  return undefined
}

/**
 * Checks a layer definition and returns its normalized, frozen copy (the
 * original object is never modified):
 * - `visible` defaults to `true`, `source.options` to `{}`, `filters` to `[]`
 * - `source.format` is inferred when possible (see `inferSourceFormat()`)
 * - `filters[].active` defaults to `true`
 * - `time` is `null` for a non-temporal layer
 * - `interaction` is `{ clickable, popup }`, `clickable` defaulting to whether a popup is
 *   configured, `popup` to `null` (not set: the application default popup applies)
 *
 * @param {Object} definition
 * @param {Object} [options]
 * @param {string[]} [options.typeKeys] - additional top-level keys accepted by the layer type
 * @param {(definition: Object) => string[]} [options.validate] - type-specific checks on the
 *   normalized definition, returning the problems found
 * @param {(source: Object) => string | undefined} [options.inferFormat] - type-specific
 *   inference of `source.format`, used instead of `inferSourceFormat()` when not explicit
 * @returns {Object} the normalized definition
 * @throws {LayerDefinitionError}
 */
export function normalizeLayerDefinition (definition, { typeKeys = [], validate, inferFormat, styleTypes } = {}) {
  if (!isPlainObject(definition)) {
    throw new LayerDefinitionError(undefined, ['a layer definition must be an object'])
  }
  const problems = []
  const id = definition.id
  if (typeof id !== 'string' || id.length === 0) problems.push('"id" must be a non-empty string')
  if (typeof definition.type !== 'string' || definition.type.length === 0) problems.push('"type" must be a non-empty string')

  const allowed = new Set([...COMMON_KEYS, ...typeKeys])
  for (const key of Object.keys(definition)) {
    if (allowed.has(key)) continue
    problems.push(`unknown key "${key}"`)
  }

  if (definition.name !== undefined && typeof definition.name !== 'string') problems.push('"name" must be a string')
  if (definition.renderer !== undefined && typeof definition.renderer !== 'string') problems.push('"renderer" must be a string')
  if (definition.visible !== undefined && typeof definition.visible !== 'boolean') problems.push('"visible" must be a boolean')
  for (const key of ['minzoom', 'maxzoom']) {
    if (definition[key] !== undefined && !Number.isFinite(definition[key])) problems.push(`"${key}" must be a number`)
  }
  problems.push(...validateStyleLayers(definition.style, 'style', styleTypes ? { types: styleTypes } : {}))

  const source = normalizeSource(definition.source, problems, inferFormat)
  const filters = normalizeFilters(definition.filters, problems, styleTypes)
  const time = normalizeTime(definition.time, problems)
  const interaction = normalizeInteraction(definition.interaction, problems)
  const legend = normalizeLegend(definition.legend, problems)

  const normalized = {
    ...definition,
    visible: definition.visible !== false,
    source,
    filters,
    time,
    interaction,
    legend
  }

  if (problems.length === 0 && validate) problems.push(...(validate(normalized) ?? []))
  if (problems.length > 0) throw new LayerDefinitionError(id, problems)
  return deepFreeze(normalized)
}

// ── Sections ─────────────────────────────────────────────────────────────────

function normalizeSource (source, problems, inferFormat = inferSourceFormat) {
  if (source === undefined) return { options: {} }
  if (!isPlainObject(source)) {
    problems.push('"source" must be an object')
    return { options: {} }
  }
  for (const key of Object.keys(source)) {
    if (!SOURCE_KEYS.has(key)) problems.push(`unknown key "source.${key}"`)
  }
  if (source.url !== undefined && typeof source.url !== 'string') problems.push('"source.url" must be a string')
  if (source.tiles !== undefined && (!Array.isArray(source.tiles) || source.tiles.some(t => typeof t !== 'string'))) {
    problems.push('"source.tiles" must be an array of url templates')
  }
  if (source.wms !== undefined) {
    if (!isPlainObject(source.wms) || typeof source.wms.url !== 'string' || !source.wms.layers) {
      problems.push('"source.wms" must be an object { url, layers, params? }')
    }
  }
  if (source.connection !== undefined && typeof source.connection !== 'string') problems.push('"source.connection" must be a connection name')
  if (source.options !== undefined && !isPlainObject(source.options)) problems.push('"source.options" must be an object')
  if (source.layer !== undefined && typeof source.layer !== 'string') problems.push('"source.layer" must be a string')
  if (source.promoteId !== undefined && typeof source.promoteId !== 'string' && !isPlainObject(source.promoteId)) {
    problems.push('"source.promoteId" must be a property name (or an object { [layer]: property })')
  }
  for (const key of ['minzoom', 'maxzoom']) {
    if (source[key] !== undefined && !Number.isFinite(source[key])) problems.push(`"source.${key}" must be a number`)
  }
  const origins = ['data', 'url', 'tiles', 'wms'].filter(key => source[key] !== undefined)
  if (origins.length > 1) problems.push(`"source" must have only one of data, url, tiles, wms (got ${origins.join(', ')})`)

  // Copied: the caller's objects are never frozen nor modified
  const normalized = { ...source, options: { ...source.options } }
  const format = source.format ?? inferFormat(source)
  if (format) normalized.format = format
  return normalized
}

function normalizeFilters (filters, problems, styleTypes) {
  if (filters === undefined) return []
  if (!Array.isArray(filters)) {
    problems.push('"filters" must be an array')
    return []
  }
  const ids = new Set()
  return filters.map((filter, index) => {
    const normalized = normalizeFilter(filter, { path: `filters[${index}]`, styleTypes, problems })
    if (typeof filter?.id === 'string' && filter.id.length > 0) {
      if (ids.has(filter.id)) problems.push(`duplicate filter id "${filter.id}"`)
      ids.add(filter.id)
    }
    return normalized
  })
}

/**
 * Validates and normalizes one business filter `{ id, name?, expression, active?, style? }`
 * (of a definition, or added with `Layer.addFilter()`).
 * @param {Object} filter
 * @param {Object} [options]
 * @param {string} [options.path] - for the messages, e.g. `'filters[0]'`
 * @param {string[]} [options.styleTypes] - the style layer types the layer can draw
 * @param {string[]} [options.problems] - where the problems are pushed
 * @returns {Object} the normalized copy (`active` defaults to `true`)
 */
export function normalizeFilter (filter, { path = 'filter', styleTypes, problems = [] } = {}) {
  if (!isPlainObject(filter)) {
    problems.push(`"${path}" must be an object`)
    return filter
  }
  for (const key of Object.keys(filter)) {
    if (!FILTER_KEYS.has(key)) problems.push(`unknown key "${path}.${key}"`)
  }
  if (typeof filter.id !== 'string' || filter.id.length === 0) problems.push(`"${path}.id" must be a non-empty string`)
  if (filter.name !== undefined && typeof filter.name !== 'string') problems.push(`"${path}.name" must be a string`)
  if (!Array.isArray(filter.expression)) problems.push(`"${path}.expression" must be a MapLibre expression (array)`)
  if (filter.active !== undefined && typeof filter.active !== 'boolean') problems.push(`"${path}.active" must be a boolean`)
  problems.push(...validateStyleLayers(filter.style, `${path}.style`, styleTypes ? { types: styleTypes } : {}))
  return { ...filter, active: filter.active !== false }
}

function normalizeTime (time, problems) {
  if (time === undefined || time === null || time === false) return null
  if (!isPlainObject(time)) {
    problems.push('"time" must be an object (e.g. "time: {}" for a temporal layer)')
    return null
  }
  for (const key of Object.keys(time)) {
    if (!TIME_KEYS.has(key)) problems.push(`unknown key "time.${key}"`)
  }
  if (time.strategy !== undefined && !TEMPORAL_STRATEGIES.includes(time.strategy)) {
    const strategies = TEMPORAL_STRATEGIES.map(strategy => `'${strategy}'`).join(', ')
    problems.push(`"time.strategy" must be one of ${strategies}`)
  }
  if (time.field !== undefined && typeof time.field !== 'string') problems.push('"time.field" must be a property name')
  if (time.step !== undefined && !Number.isFinite(time.step)) problems.push('"time.step" must be a duration in milliseconds')
  if (time.urlTemplate !== undefined && typeof time.urlTemplate !== 'string') problems.push('"time.urlTemplate" must be a string')
  return { ...time }
}

/**
 * `popup`: `null` when not set (the application default popup, if any, applies
 * to the clickable layer), `false` to disable it, `true` or a configuration.
 */
function normalizeInteraction (interaction, problems) {
  if (interaction === undefined) return { clickable: false, popup: null }
  if (!isPlainObject(interaction)) {
    problems.push('"interaction" must be an object { clickable?, popup? }')
    return { clickable: false, popup: null }
  }
  for (const key of Object.keys(interaction)) {
    if (!INTERACTION_KEYS.has(key)) problems.push(`unknown key "interaction.${key}"`)
  }
  if (interaction.clickable !== undefined && typeof interaction.clickable !== 'boolean') problems.push('"interaction.clickable" must be a boolean')
  const popup = interaction.popup ?? null
  if (popup !== null && typeof popup !== 'boolean' && !isPlainObject(popup)) problems.push('"interaction.popup" must be a boolean or a popup configuration')
  // A popup needs clicks, unless clicks are explicitly disabled
  const clickable = interaction.clickable ?? (popup !== null && popup !== false)
  return { clickable, popup }
}

/**
 * `legend`: `null` when not set (derived from the style, for the layer types
 * that support it), `false` for no legend, or KDK legend sections:
 *
 * ```js
 * [{ type: 'symbols', label?, minZoom?, maxZoom?,
 *    content: { [group]: [{ symbol: { 'media/KShape': { options } }, label, filter? }] } },
 *  { type: 'image' | ..., ... }]   // other types are passed through to the application
 * ```
 *
 * `filter` (a MapLibre expression, not part of the KDK format) ties an item to
 * the features it describes: it is only shown in the screen legend when such
 * a feature is rendered.
 */
function normalizeLegend (legend, problems) {
  if (legend === undefined || legend === null) return null
  if (legend === false) return false
  const sections = Array.isArray(legend) ? legend : [legend]
  return sections.map((section, index) => {
    const path = `legend[${index}]`
    if (!isPlainObject(section)) {
      problems.push(`"${path}" must be an object { type, label?, content? }`)
      return section
    }
    if (typeof section.type !== 'string' || section.type.length === 0) problems.push(`"${path}.type" must be a non-empty string`)
    if (section.label !== undefined && typeof section.label !== 'string') problems.push(`"${path}.label" must be a string`)
    for (const key of ['minZoom', 'maxZoom']) {
      if (section[key] !== undefined && !Number.isFinite(section[key])) problems.push(`"${path}.${key}" must be a number`)
    }
    if (section.type === 'symbols') {
      if (!isPlainObject(section.content)) {
        problems.push(`"${path}.content" must be an object { [group]: [{ symbol, label }] }`)
      } else {
        for (const [group, items] of Object.entries(section.content)) {
          if (!Array.isArray(items)) {
            problems.push(`"${path}.content.${group}" must be an array of { symbol, label }`)
            continue
          }
          items.forEach((item, i) => {
            const itemPath = `${path}.content.${group}[${i}]`
            if (!isPlainObject(item) || !isPlainObject(item.symbol)) problems.push(`"${itemPath}" must be an object { symbol, label }`)
            else if (item.filter !== undefined && !Array.isArray(item.filter)) problems.push(`"${itemPath}.filter" must be a MapLibre expression (array)`)
          })
        }
      }
    }
    return { ...section }
  })
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Freezes the definition structure (not the payloads it carries: inline data,
 * expressions and styles are left as is, since freezing a large GeoJSON is
 * costly and MapLibre may annotate it).
 */
function deepFreeze (definition) {
  Object.freeze(definition.source.options)
  Object.freeze(definition.source)
  definition.filters.forEach(Object.freeze)
  Object.freeze(definition.filters)
  if (definition.time) Object.freeze(definition.time)
  Object.freeze(definition.interaction)
  return Object.freeze(definition)
}
