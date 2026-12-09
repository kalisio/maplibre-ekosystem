/**
 * @file model.js
 * @description The style of a layer is **MapLibre style**: a list of MapLibre
 * style layers, without `id` nor `source` (the engine gives them), drawn in
 * order. Converting another style format is done upstream, by the application.
 *
 * ```js
 * style: [
 *   { type: 'fill', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': 'green', 'fill-opacity': 0.5 } },
 *   { type: 'line', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': 'black', 'line-width': 2 } },
 *   { type: 'circle', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-color': ['match', ['get', 'kind'], 'a', 'red', 'grey'] } }
 * ]
 * ```
 *
 * Each entry is `{ type, paint?, layout?, filter?, minzoom?, maxzoom?, metadata? }`.
 * The MapLibre renderer adds them as they are (MapLibre semantics: a `line`
 * layer also outlines the polygons, a `circle` layer also marks the vertices of
 * lines... unless filtered by `['geometry-type']`). The `field` type uses the
 * `color-relief` layer type: `color-relief-color` is an expression of
 * `['elevation']`, the value of the field. Its `metadata.domain` sets how the
 * stops are read: `'absolute'` (default, field values) or `'relative'`
 * (positions in [0, 1] between the minimum and maximum of the data).
 *
 * The other renderers (Three.js, deck.gl) and the legend read a simplified,
 * renderer-neutral view of it, the **style model** (`readStyleModel()`):
 *
 * ```js
 * {
 *   point:   { color, opacity, size, stroke: { color, width, opacity }, icon: { name, color, opacity, size }, filter },
 *   line:    { color, width, opacity, filter },
 *   polygon: { color, opacity, stroke: { color, width, opacity }, filter },
 *   raster:  { opacity },
 *   field:   { color, opacity, domain },     // color: expression of ['elevation'], domain: 'absolute' | 'relative'
 *   maplibre: { paint: { ... }, layout: { ... } }   // what the model doesn't describe (MapLibre-only)
 * }
 * ```
 *
 * Every value is a constant or a MapLibre expression, evaluated by MapLibre or,
 * for the other renderers, in JavaScript (see `./evaluator.js`).
 */

/** MapLibre layer types a style layer can have */
export const STYLE_LAYER_TYPES = ['fill', 'line', 'symbol', 'circle', 'heatmap', 'fill-extrusion', 'raster', 'hillshade', 'color-relief']

/** Property prefixes of each MapLibre layer type */
const PREFIXES = {
  fill: ['fill-'],
  line: ['line-'],
  symbol: ['icon-', 'text-', 'symbol-'],
  circle: ['circle-'],
  heatmap: ['heatmap-'],
  'fill-extrusion': ['fill-extrusion-'],
  raster: ['raster-'],
  hillshade: ['hillshade-'],
  'color-relief': ['color-relief-']
}

/** Keys of a style layer */
const ENTRY_KEYS = new Set(['type', 'paint', 'layout', 'filter', 'minzoom', 'maxzoom', 'metadata'])

/** Keys of a MapLibre layer the engine gives itself */
const ENGINE_KEYS = new Set(['id', 'source', 'source-layer'])

/**
 * Built-in style of a `vector` layer without one: points, lines, polygons
 * (fill and outline).
 */
export const DEFAULT_STYLE = Object.freeze([
  { type: 'fill', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#ff0000', 'fill-opacity': 0.5 } },
  { type: 'line', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': '#ff0000', 'line-width': 1 } },
  { type: 'line', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#ff0000', 'line-width': 1 } },
  { type: 'circle', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-color': '#ff0000', 'circle-opacity': 0.5, 'circle-radius': 5 } }
].map(entry => Object.freeze(entry)))

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * @param {*} value
 * @returns {boolean} whether a style value is a MapLibre expression (data-driven)
 */
export function isExpression (value) {
  return Array.isArray(value) && typeof value[0] === 'string'
}

/**
 * @param {*} value - a style value, a style layer, a filter, a list of them...
 * @param {Set<string>} [refs] - completed with the names found
 * @returns {Set<string>} the names of the global state variables it reads (`['global-state', name]`)
 */
export function globalStateRefs (value, refs = new Set()) {
  if (Array.isArray(value)) {
    if (value[0] === 'global-state' && typeof value[1] === 'string') refs.add(value[1])
    else if (value[0] !== 'literal') for (const item of value) globalStateRefs(item, refs)
  } else if (isPlainObject(value)) {
    for (const item of Object.values(value)) globalStateRefs(item, refs)
  }
  return refs
}

const warned = new Set()

/**
 * Logs a style warning once (the same style is read for every layer and
 * filter using it).
 * @param {string} message
 */
export function warnStyle (message) {
  if (warned.has(message)) return
  warned.add(message)
  console.warn(`[Style] ${message}`)
}

/**
 * Checks that a style is MapLibre style: a list of style layers whose types,
 * keys and properties are MapLibre's. The values themselves are validated by
 * MapLibre when the layers are added (an invalid one is reported by the
 * engine's `'engine:error'`).
 * @param {*} style
 * @param {string} [path] - for the messages, e.g. `'style'`, `'filters[0].style'`
 * @param {{ types?: string[] }} [options] - `types`: the layer types allowed (all by default)
 * @returns {string[]} the problems found
 */
export function validateStyleLayers (style, path = 'style', { types = STYLE_LAYER_TYPES } = {}) {
  if (style === undefined || style === null) return []
  if (!Array.isArray(style)) return [`"${path}" must be a list of MapLibre style layers [{ type, paint, layout, filter }]`]
  const problems = []
  style.forEach((entry, index) => {
    const at = `${path}[${index}]`
    if (!isPlainObject(entry)) {
      problems.push(`"${at}" must be a MapLibre style layer { type, paint, layout, filter }`)
      return
    }
    if (!STYLE_LAYER_TYPES.includes(entry.type)) {
      problems.push(`"${at}.type" must be a MapLibre layer type (${STYLE_LAYER_TYPES.join(', ')})`)
      return
    }
    if (!types.includes(entry.type)) problems.push(`"${at}.type": a "${entry.type}" style layer can't draw this layer (use ${types.join(', ')})`)
    for (const key of Object.keys(entry)) {
      if (ENGINE_KEYS.has(key)) problems.push(`"${at}.${key}" is set by the engine, remove it`)
      else if (!ENTRY_KEYS.has(key)) problems.push(`unknown key "${at}.${key}"`)
    }
    for (const bucket of ['paint', 'layout']) {
      if (entry[bucket] === undefined) continue
      if (!isPlainObject(entry[bucket])) {
        problems.push(`"${at}.${bucket}" must be an object`)
        continue
      }
      for (const property of Object.keys(entry[bucket])) {
        if (bucket === 'layout' && property === 'visibility') continue
        if (!PREFIXES[entry.type].some(prefix => property.startsWith(prefix))) {
          problems.push(`"${at}.${bucket}.${property}" is not a property of a "${entry.type}" layer`)
        }
      }
    }
    if (entry.filter !== undefined && !Array.isArray(entry.filter)) problems.push(`"${at}.filter" must be a MapLibre filter expression`)
    for (const key of ['minzoom', 'maxzoom']) {
      if (entry[key] !== undefined && !Number.isFinite(entry[key])) problems.push(`"${at}.${key}" must be a number`)
    }
  })
  return problems
}

/**
 * Overrides style layers by type: the `paint` and `layout` of each override
 * entry are merged over the first base entry of the same type (its `filter`,
 * if given, replaces the base one); the override entries of other types are
 * added. Used for the style of a filter, over the style of its layer.
 * @param {Object[]} base
 * @param {Object[] | undefined} override
 * @returns {Object[]} a new list
 */
export function mergeStyleLayers (base, override) {
  const result = base.map(entry => ({ ...entry }))
  if (!override) return result
  const used = new Set()
  for (const entry of override) {
    const index = result.findIndex((candidate, i) => !used.has(i) && candidate.type === entry.type)
    if (index === -1) {
      result.push({ ...entry })
      continue
    }
    used.add(index)
    const target = result[index]
    result[index] = {
      ...target,
      ...entry,
      paint: { ...target.paint, ...entry.paint },
      layout: { ...target.layout, ...entry.layout }
    }
  }
  return result
}

/** GeoJSON geometry type → kind of geometry drawn */
const KIND_OF_GEOMETRY = { Point: 'point', MultiPoint: 'point', LineString: 'line', MultiLineString: 'line', Polygon: 'polygon', MultiPolygon: 'polygon' }

/** Kind of geometry a style layer type draws, when its filter doesn't say */
const KIND_OF_TYPE = { circle: 'point', symbol: 'point', heatmap: 'point', line: 'line', fill: 'polygon', 'fill-extrusion': 'polygon', raster: 'raster', hillshade: 'raster', 'color-relief': 'field' }

/**
 * @param {*} filter
 * @returns {string | undefined} the geometry type a filter restricts to
 *   (`['==', ['geometry-type'], 'Polygon']`, possibly within an `all`)
 */
function filterGeometry (filter) {
  if (!Array.isArray(filter)) return undefined
  const [operator, ...args] = filter
  if (operator === 'all') {
    for (const arg of args) {
      const geometry = filterGeometry(arg)
      if (geometry) return geometry
    }
    return undefined
  }
  if (operator === '==' && args.length === 2) {
    const [a, b] = args
    if (isExpression(a) && a[0] === 'geometry-type' && typeof b === 'string') return b
    if (isExpression(b) && b[0] === 'geometry-type' && typeof a === 'string') return a
    if (a === '$type' && typeof b === 'string') return b // legacy filter syntax
  }
  return undefined
}

/**
 * @param {Object} entry - style layer
 * @returns {'point' | 'line' | 'polygon' | 'raster' | 'field' | undefined} the kind of
 *   geometry it draws: from its `['geometry-type']` filter, else from its type
 */
export function entryKind (entry) {
  const geometry = filterGeometry(entry?.filter)
  if (geometry && KIND_OF_GEOMETRY[geometry]) {
    // A line layer filtered on polygons draws their outline
    return KIND_OF_GEOMETRY[geometry]
  }
  return KIND_OF_TYPE[entry?.type]
}

/** Style layer property → model property, by type and kind */
const MODEL_PROPERTIES = {
  circle: {
    point: {
      'circle-color': 'point.color',
      'circle-opacity': 'point.opacity',
      'circle-radius': 'point.size',
      'circle-stroke-color': 'point.stroke.color',
      'circle-stroke-width': 'point.stroke.width',
      'circle-stroke-opacity': 'point.stroke.opacity'
    }
  },
  symbol: {
    point: {
      'icon-image': 'point.icon.name',
      'icon-color': 'point.icon.color',
      'icon-opacity': 'point.icon.opacity',
      'icon-size': 'point.icon.size'
    }
  },
  line: {
    line: { 'line-color': 'line.color', 'line-width': 'line.width', 'line-opacity': 'line.opacity' },
    polygon: { 'line-color': 'polygon.stroke.color', 'line-width': 'polygon.stroke.width', 'line-opacity': 'polygon.stroke.opacity' }
  },
  fill: {
    polygon: { 'fill-color': 'polygon.color', 'fill-opacity': 'polygon.opacity', 'fill-outline-color': 'polygon.stroke.color' }
  },
  raster: { raster: { 'raster-opacity': 'raster.opacity' } },
  'color-relief': { field: { 'color-relief-color': 'field.color', 'color-relief-opacity': 'field.opacity' } }
}

/** MapLibre defaults of the properties the model describes (a style layer draws with them) */
const MAPLIBRE_DEFAULTS = {
  circle: { 'circle-color': '#000000', 'circle-opacity': 1, 'circle-radius': 5, 'circle-stroke-color': '#000000', 'circle-stroke-width': 0, 'circle-stroke-opacity': 1 },
  symbol: { 'icon-color': '#000000', 'icon-opacity': 1, 'icon-size': 1 },
  line: { 'line-color': '#000000', 'line-width': 1, 'line-opacity': 1 },
  fill: { 'fill-color': '#000000', 'fill-opacity': 1 },
  raster: { 'raster-opacity': 1 },
  'color-relief': { 'color-relief-opacity': 1 }
}

/** Sets `path` (`'point.stroke.color'`) in `model` if not set yet (the first style layer wins) */
function setOnce (model, path, value) {
  const keys = path.split('.')
  let target = model
  for (const key of keys.slice(0, -1)) target = (target[key] ??= {})
  if (target[keys.at(-1)] === undefined) target[keys.at(-1)] = value
}

const models = new WeakMap()

/**
 * The renderer-neutral view of a MapLibre style (see the file header). The
 * first style layer of each kind and role gives its values; the properties
 * the model doesn't describe go to its `maplibre` section.
 * @param {Object[]} style - style layers
 * @returns {Object} the style model (shared: not to be modified)
 */
export function readStyleModel (style) {
  if (!Array.isArray(style)) return {}
  let model = models.get(style)
  if (model) return model
  model = {}
  for (const entry of style) {
    const kind = entryKind(entry)
    const mapping = MODEL_PROPERTIES[entry.type]?.[kind] ??
      // a circle or symbol layer without geometry filter still draws points
      MODEL_PROPERTIES[entry.type]?.[KIND_OF_TYPE[entry.type]]
    const section = mapping ? Object.values(mapping)[0].split('.')[0] : null
    // The section's filter: the one of its first style layer
    if (section && kind === section && model[section]?.filter === undefined && entry.filter !== undefined && !(entry.type === 'line' && kind === 'polygon')) {
      setOnce(model, `${section}.filter`, entry.filter)
    }
    // A symbol layer without icon (only text) doesn't make the points icons
    const drawsModel = mapping && !(entry.type === 'symbol' && entry.layout?.['icon-image'] === undefined)
    for (const bucket of ['paint', 'layout']) {
      for (const [property, value] of Object.entries(entry[bucket] ?? {})) {
        if (property === 'visibility') continue
        const path = drawsModel ? mapping[property] : undefined
        if (path) {
          // `fill-outline-color` is a 1 px outline
          if (property === 'fill-outline-color') setOnce(model, 'polygon.stroke.width', 1)
          setOnce(model, path, value)
        } else {
          setOnce(model, `maplibre.${bucket}.${property}`, value)
        }
      }
    }
    // How the stops of the color ramp are read (see the file header)
    if (drawsModel && entry.type === 'color-relief' && entry.metadata?.domain !== undefined) {
      setOnce(model, 'field.domain', entry.metadata.domain)
    }
    if (drawsModel) {
      for (const [property, value] of Object.entries(MAPLIBRE_DEFAULTS[entry.type] ?? {})) {
        if (mapping[property]) setOnce(model, mapping[property], value)
      }
    }
  }
  models.set(style, model)
  return model
}
