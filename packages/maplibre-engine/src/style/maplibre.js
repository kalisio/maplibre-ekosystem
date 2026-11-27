/**
 * @file maplibre.js
 * @description The MapLibre style layers of a business layer: its style
 * layers (see `./model.js`), given an id, a source and the engine's filter,
 * visibility and zoom range.
 */

/** Drops the undefined values */
const defined = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined))

/**
 * Combines filters (`null`/`undefined` ones are left out).
 * @param {...(Array | null | undefined)} filters
 * @returns {Array | undefined}
 */
export function combineFilters (...filters) {
  const list = filters.filter(Boolean)
  if (list.length === 0) return undefined
  return list.length === 1 ? list[0] : ['all', ...list]
}

/**
 * @param {Object} entry - style layer `{ type, paint, layout, filter, minzoom, maxzoom, metadata }`
 * @param {Object} options
 * @param {string} options.id
 * @param {string} [options.source]
 * @param {string} [options.sourceLayer] - layer of a vector tile source (`source-layer`)
 * @param {Array} [options.filter] - the engine's filter, combined with the style layer's
 * @param {boolean} [options.visible=true]
 * @param {number} [options.minzoom] - zoom range of the business layer (the style layer's own one wins)
 * @param {number} [options.maxzoom]
 * @param {Object} [options.metadata] - merged over the style layer's
 * @returns {Object} the MapLibre layer specification
 */
export function toMapLibreLayer (entry, { id, source, sourceLayer, filter, visible = true, minzoom, maxzoom, metadata = {} }) {
  return defined({
    id,
    type: entry.type,
    source,
    'source-layer': sourceLayer,
    filter: combineFilters(entry.filter, filter),
    minzoom: entry.minzoom ?? minzoom,
    maxzoom: entry.maxzoom ?? maxzoom,
    paint: { ...entry.paint },
    layout: { ...entry.layout, visibility: visible ? 'visible' : 'none' },
    metadata: { ...entry.metadata, ...metadata }
  })
}
