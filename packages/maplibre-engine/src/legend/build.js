/**
 * @file build.js
 * @description Builds the legend of one layer (see `./index.js`): the
 * sections of its definition, or sections derived from its style.
 *
 * Loaded on demand: it needs the expression evaluator (`../style/evaluator.js`),
 * which a 2D application otherwise never bundles.
 */
import { latest } from '@maplibre/maplibre-gl-style-spec'
import { compileStyleValue, compileFilter, toEvaluationFeature } from '../style/evaluator.js'
import { isExpression, warnStyle, entryKind } from '../style/model.js'
import { findClassifier, readsProperties } from './classify.js'
import { shapeOptions, kshapeSymbol, symbolSvg, imageDataUrl } from './symbols.js'
import { getImageSource } from '../style/images.js'

/** Geometry kinds of a legend, in display order */
const KINDS = ['point', 'line', 'polygon']

/** Model values drawing each geometry kind */
const PATHS = {
  point: [
    'point.color', 'point.opacity', 'point.size', 'point.stroke.color', 'point.stroke.width', 'point.stroke.opacity',
    'point.icon.name', 'point.icon.color', 'point.icon.opacity', 'point.icon.size'
  ],
  line: ['line.color', 'line.width', 'line.opacity'],
  polygon: ['polygon.color', 'polygon.opacity', 'polygon.stroke.color', 'polygon.stroke.width', 'polygon.stroke.opacity']
}

/** GeoJSON geometry type → legend kind */
const KIND_OF_GEOMETRY = {
  Point: 'point',
  MultiPoint: 'point',
  LineString: 'line',
  MultiLineString: 'line',
  Polygon: 'polygon',
  MultiPolygon: 'polygon'
}

/** Legend kind → GeoJSON geometry type of its evaluation feature */
const GEOMETRY_OF_KIND = { point: 'Point', line: 'LineString', polygon: 'Polygon' }

/** MapLibre style kind (`metadata.styleKind` of a style layer) → legend kind */
const KIND_OF_STYLE = { point: 'point', line: 'line', polygon: 'polygon', 'polygon-outline': 'polygon' }

/** Drops the undefined values */
const defined = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined))

const getPath = (model, path) => path.split('.').reduce((object, key) => object?.[key], model)

/**
 * @param {number} zoom
 * @param {number} [min]
 * @param {number} [max]
 * @param {boolean} [maxIncluded]
 */
const inRange = (zoom, min, max, maxIncluded) =>
  (min === undefined || zoom >= min) && (max === undefined || (maxIncluded ? zoom <= max : zoom < max))

/**
 * @param {import('../layers/Layer.js').Layer} layer
 * @param {Object} options
 * @param {'all' | 'screen'} [options.scope='all'] - `'screen'`: what is displayed —
 *   visible layer within its zoom range, active filters, and only the items
 *   whose features are rendered in the current view
 * @param {number} [options.zoom] - zoom the symbols are evaluated at (default: the map's)
 * @param {boolean} [options.auto] - whether the legend can be derived from the style
 * @returns {Promise<import('./index.js').LayerLegend | null>}
 */
export async function buildLayerLegend (layer, { scope = 'all', zoom, auto = false } = {}) {
  const definition = layer.definition
  if (definition.legend === false) return null
  const adapter = layer.getAdapter()
  if (definition.legend === null && !auto && !adapter.getLegendSections) return null
  zoom ??= layer.map?.getZoom?.() ?? 0
  const screen = scope === 'screen'
  if (screen && (!layer.isVisible() || !layer.getAdapter().isInitialized() || !inRange(zoom, definition.minzoom, definition.maxzoom))) return null

  // Features in the view, `null` when the renderer can't tell (e.g. a raster):
  // the layer is then considered displayed as a whole
  const rendered = screen ? layer.getAdapter().queryRenderedFeatures() : null
  if (rendered && rendered.length === 0) return null

  const context = { layer, zoom, screen, rendered, globalState: layer.getGlobalState(), warnContext: `layer "${layer.id}"` }
  let sections
  if (definition.legend) sections = explicitSections(definition.legend, context)
  else if (adapter.getLegendSections) {
    // The renderer describes what it draws (e.g. the color scale of a field)
    sections = ((await adapter.getLegendSections()) ?? [])
      .filter(section => !screen || inRange(zoom, section.minZoom, section.maxZoom))
  } else sections = autoSections(context)
  if (sections.length === 0) return null
  return defined({ layerId: layer.id, name: definition.name, visible: layer.isVisible(), sections })
}

// ── Sections of the definition ───────────────────────────────────────────────

function explicitSections (sections, { zoom, screen, rendered, globalState }) {
  const result = []
  for (const section of sections) {
    if (screen && !inRange(zoom, section.minZoom, section.maxZoom, true)) continue
    if (section.type !== 'symbols') {
      result.push({ ...section })
      continue
    }
    const content = {}
    for (const [group, items] of Object.entries(section.content)) {
      const kept = items
        .filter(item => !rendered || !item.filter || matchesSome(compiledFilter(item.filter, 'legend item', globalState), rendered.map(r => r.feature), zoom))
        .map(item => ({ ...item, svg: symbolSvg(item.symbol) }))
      if (kept.length > 0 || !screen) content[group] = kept
    }
    if (Object.keys(content).length > 0) result.push({ ...section, content })
  }
  return result
}

// ── Sections derived from the style ──────────────────────────────────────────

function autoSections (context) {
  const { layer, screen, rendered } = context
  const definition = layer.definition
  const filters = layer.getFilters()
  const units = filters.length > 0
    ? filters
      .filter(filter => !screen || layer.isFilterActive(filter.id))
      .map(filter => ({ filterId: filter.id, name: filter.name ?? filter.id, expression: filter.expression, model: layer.getStyleModel(filter.id) }))
    : [{ filterId: null, name: definition.name ?? layer.id, model: layer.getStyleModel() }]

  const content = {}
  for (const unit of units) {
    // The distinct values of the classified properties among the rendered features of this unit
    const renderedValues = new Map()
    // Rendered features of this unit, by legend kind (`unknown`: drawn by a
    // style layer that isn't a geometry sub-layer, e.g. a cluster)
    let features = null
    if (rendered) {
      features = { unknown: false }
      for (const { feature, styleKind, filterId } of rendered) {
        const kind = KIND_OF_STYLE[styleKind]
        if (!kind) features.unknown = true
        else if ((filterId ?? null) === unit.filterId) (features[kind] ??= []).push(feature)
      }
      if (features.unknown) features = null
      else if (!KINDS.some(kind => features[kind])) continue
    }
    // A feature of each kind drawn, whose properties complete the evaluation
    // of the symbols (values the legend can't classify)
    const samples = features
      ? Object.fromEntries(KINDS.filter(kind => features[kind]).map(kind => [kind, features[kind][0].properties ?? {}]))
      : dataSamples(layer, unit, context) ?? Object.fromEntries(styleKinds(layer, unit).map(kind => [kind, {}]))
    for (const group of unitGroups(unit, samples, context)) {
      const items = features
        ? group.items.filter(item => isRendered(item, features[item.geometry], context, renderedValues))
        : group.items
      if (items.length > 0) content[group.key] = items.map(({ test, ...item }) => item)
    }
  }
  if (Object.keys(content).length === 0) return []
  return [defined({
    type: 'symbols',
    label: definition.name,
    minZoom: definition.minzoom,
    maxZoom: definition.maxzoom,
    auto: true,
    content
  })]
}

/**
 * @returns {Object<string, Object> | null} the properties of the first feature of
 *   each geometry kind of the layer's data drawn by the unit (filter), `null` if
 *   the data isn't loaded GeoJSON or nothing is drawn
 */
function dataSamples (layer, unit, { zoom, globalState }) {
  const data = layer.getData()
  if (data?.type !== 'FeatureCollection') return null
  const drawn = unit.expression ? compileFilter(unit.expression, `filter "${unit.filterId}"`, { globalState }) : null
  const samples = {}
  for (const feature of data.features ?? []) {
    const kind = KIND_OF_GEOMETRY[feature?.geometry?.type]
    if (!kind || samples[kind]) continue
    if (drawn && !drawn(toEvaluationFeature(feature), { zoom })) continue
    samples[kind] = feature.properties ?? {}
    if (Object.keys(samples).length === KINDS.length) break
  }
  return Object.keys(samples).length > 0 ? samples : null
}

/** Geometry kinds the style layers of the layer (or the filter's) draw, else all of them */
function styleKinds (layer, unit) {
  const kinds = new Set(layer.getStyleLayers(unit.filterId).map(entryKind))
  const styled = KINDS.filter(kind => kinds.has(kind))
  return styled.length > 0 ? styled : KINDS
}

/**
 * The groups of legend items of one unit (the layer, or one of its filters):
 * one group per feature property a style value is classified on, and one for
 * the geometry kinds drawn with constant values.
 */
function unitGroups (unit, samples, context) {
  const { warnContext } = context
  const kinds = KINDS.filter(kind => samples[kind])
  const classifiers = new Map() // property → { classifier, kinds }
  const constantKinds = []
  for (const kind of kinds) {
    let classified = false
    for (const path of PATHS[kind]) {
      const value = getPath(unit.model, path)
      if (!isExpression(value)) continue
      const classifier = findClassifier(value)
      if (classifier) {
        const entry = classifiers.get(classifier.property) ?? { classifier, kinds: new Set() }
        entry.kinds.add(kind)
        classifiers.set(classifier.property, entry)
        classified = true
      } else if (readsProperties(value)) {
        warnStyle(`${warnContext}: the legend can't describe "${path}" from the style (only a match, step or interpolate on a property), set the layer "legend" to describe it.`)
      }
    }
    if (!classified) constantKinds.push(kind)
  }

  const evaluate = valueEvaluator(unit.model, context)
  const item = (kind, properties, fields) => {
    const symbol = kshapeSymbol(evaluate(kind, { ...samples[kind], ...properties }))
    return defined({ ...fields, symbol, svg: symbolSvg(symbol), geometry: kind, filterId: unit.filterId ?? undefined })
  }

  const groups = []
  for (const [property, { classifier, kinds: classifiedKinds }] of classifiers) {
    const key = unit.filterId === null ? property : classifiers.size > 1 ? `${unit.name} – ${property}` : unit.name
    const items = classifier.classes.flatMap(({ label, value, range, fallback, test }) =>
      KINDS.filter(kind => classifiedKinds.has(kind)).map(kind =>
        item(kind, { [property]: classifier.toProperty(value) }, { label, property, value: fallback ? undefined : value, range, fallback, test })))
    groups.push({ key, items })
  }
  if (constantKinds.length > 0) {
    groups.push({ key: unit.name, items: constantKinds.map(kind => item(kind, {}, { label: unit.name, test: true })) })
  }
  return groups
}

/**
 * @returns {(kind: string, properties: Object) => Object} the shape options of
 *   the symbol drawn for a feature of a kind with the given properties
 */
function valueEvaluator (model, { layer, zoom, globalState, warnContext }) {
  const compiled = new Map()
  const compile = (path) => {
    if (!compiled.has(path)) {
      const value = getPath(model, path)
      compiled.set(path, path === 'point.icon.name'
        ? compileIconName(value, warnContext, globalState)
        : compileStyleValue(path, value, warnContext, { globalState }))
    }
    return compiled.get(path)
  }
  const image = (name) => layer.map?.getImage?.(name)
  const iconSize = (name) => {
    const { data, pixelRatio = 1 } = image(name) ?? {}
    return data?.width ? data.width / pixelRatio : undefined
  }
  const iconUrl = (name, color, opacity) => imageDataUrl(image(name), color, opacity)
  const imageSource = (name) => getImageSource(layer.map, name)
  return (kind, properties) => {
    const feature = toEvaluationFeature({ properties }, GEOMETRY_OF_KIND[kind])
    const values = {}
    for (const path of PATHS[kind]) values[path] = compile(path).evaluate(feature, { zoom })
    return shapeOptions(kind, values, { iconSize, iconUrl, imageSource })
  }
}

/** The icon name (`icon-image`): a constant or an expression, the name of an image of the map */
function compileIconName (value, warnContext, globalState) {
  if (!isExpression(value)) return { evaluate: () => (typeof value === 'string' ? value : undefined) }
  const compiled = compileStyleValue('point.icon.name', value, warnContext, { spec: latest.layout_symbol['icon-image'], globalState })
  return {
    evaluate (feature, globals) {
      const image = compiled.evaluate(feature, globals)
      const name = image?.name ?? image
      return typeof name === 'string' ? name : undefined
    }
  }
}

// ── Screen ───────────────────────────────────────────────────────────────────

/**
 * Compiled filters, by global state (an engine's: they read its values) and by
 * expression (the classes of a style are the same from a legend to the next)
 */
const compiledFiltersByState = new WeakMap()
/** Filters compiled without a global state */
const NO_GLOBAL_STATE = {}
/** Number of compiled filters kept per global state */
const COMPILED_FILTERS_KEPT = 512

/**
 * `compileFilter()`, cached: a legend tests the same expressions each time
 * @param {Array} expression
 * @param {string} context
 * @param {Object} [globalState] - the values of `['global-state', name]`
 */
function compiledFilter (expression, context, globalState = NO_GLOBAL_STATE) {
  let compiledFilters = compiledFiltersByState.get(globalState)
  if (!compiledFilters) compiledFiltersByState.set(globalState, (compiledFilters = new Map()))
  const key = JSON.stringify(expression)
  let predicate = compiledFilters.get(key)
  if (!predicate) {
    predicate = compileFilter(expression, context, { globalState })
    if (compiledFilters.size >= COMPILED_FILTERS_KEPT) compiledFilters.delete(compiledFilters.keys().next().value)
    compiledFilters.set(key, predicate)
  }
  return predicate
}

/**
 * Whether some rendered feature is one of the item's class. The test of a
 * class only reads the classified property: it is evaluated once per
 * distinct value of the property among the rendered features (a few classes),
 * not once per rendered feature (thousands).
 * @param {Object} item
 * @param {Object[]} [features] - rendered features of the item's geometry kind
 * @param {{ zoom: number, globalState?: Object }} context
 * @param {Map<string, Object[]>} renderedValues - cache of `distinctValues()`, per unit
 */
function isRendered (item, features, { zoom, globalState }, renderedValues) {
  if (!features) return false
  if (item.test === true) return true
  const geometryType = GEOMETRY_OF_KIND[item.geometry]
  const predicate = compiledFilter(item.test, 'legend', globalState)
  if (item.property === undefined) return matchesSome(predicate, features, zoom, geometryType)
  const key = `${item.geometry}|${item.property}`
  let values = renderedValues.get(key)
  if (!values) {
    values = distinctValues(features, item.property, geometryType)
    renderedValues.set(key, values)
  }
  return values.some(feature => predicate(feature, { zoom }))
}

/**
 * @param {Object[]} features - rendered features
 * @param {string} property
 * @param {string} geometryType
 * @returns {Object[]} one evaluation feature per distinct value of the property
 *   (non primitive values, e.g. arrays, are kept as they are)
 */
function distinctValues (features, property, geometryType) {
  const seen = new Set()
  const result = []
  for (const feature of features) {
    const value = feature.properties?.[property]
    const primitive = value === null || typeof value !== 'object'
    if (primitive) {
      if (seen.has(value)) continue
      seen.add(value)
    }
    result.push(toEvaluationFeature({ properties: value === undefined ? {} : { [property]: value } }, geometryType))
  }
  return result
}

/**
 * @param {Function} predicate - see `compileFilter()`
 * @param {Object[]} features - rendered features
 * @param {number} zoom
 * @param {string} [geometryType]
 */
function matchesSome (predicate, features, zoom, geometryType) {
  return features.some(feature => predicate(toEvaluationFeature(feature, geometryType), { zoom }))
}
