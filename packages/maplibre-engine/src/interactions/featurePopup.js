/**
 * @file featurePopup.js
 * @description Content and position of the popup describing a clicked feature.
 *
 * The default content is a table of the feature properties, built with DOM
 * APIs and `textContent` only: property values come from data, never from
 * trusted code, so they are never interpreted as HTML.
 */

/**
 * @typedef {Object} FeaturePopupConfig
 * @property {Array<string | { key: string, label?: string }>} [properties] - properties to list,
 *   in this order (all of them by default)
 * @property {string | ((feature: Object) => string)} [title] - name of the property used as
 *   title, or a function returning it
 * @property {(feature: Object, context: { layerId: string, lngLat: [number, number] }) => string | HTMLElement} [template] -
 *   fully custom content; a returned string is inserted as HTML, so it must be escaped by the template
 * @property {string} [maxWidth='320px']
 * @property {string} [className]
 * @property {number | [number, number]} [offset]
 * @property {string} [anchor]
 * @property {boolean} [closeButton=true]
 */

/** Properties added by MapLibre clustering, not business properties */
const CLUSTER_PROPERTIES = ['cluster', 'cluster_id', 'point_count', 'point_count_abbreviated']

/**
 * @param {*} value
 * @returns {string}
 */
function formatValue (value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

/**
 * Builds the popup content for a feature.
 * @param {Object} feature - GeoJSON feature
 * @param {FeaturePopupConfig} [config]
 * @param {{ layerId: string, lngLat: [number, number] }} [context]
 * @returns {string | HTMLElement}
 */
export function buildFeaturePopupContent (feature, config = {}, context = {}) {
  if (typeof config.template === 'function') return config.template(feature, context)

  const properties = feature.properties ?? {}
  const container = document.createElement('div')
  container.className = 'kmaplibre-feature-popup'

  const title = typeof config.title === 'function' ? config.title(feature) : properties[config.title]
  if (title !== undefined && title !== null && title !== '') {
    const heading = document.createElement('div')
    heading.className = 'kmaplibre-feature-popup__title'
    heading.style.cssText = 'font-weight:600;margin-bottom:4px'
    heading.textContent = formatValue(title)
    container.appendChild(heading)
  }

  const entries = config.properties
    ? config.properties.map(entry => (typeof entry === 'string' ? { key: entry } : entry))
    : Object.keys(properties)
      // Not repeated when already shown as title
      .filter(key => !CLUSTER_PROPERTIES.includes(key) && key !== config.title)
      .map(key => ({ key }))

  const rows = entries.filter(({ key }) => properties[key] !== undefined)
  if (rows.length === 0) {
    if (container.firstChild) return container // title only
    const empty = document.createElement('em')
    empty.textContent = 'No properties'
    container.appendChild(empty)
    return container
  }

  const table = document.createElement('table')
  table.className = 'kmaplibre-feature-popup__properties'
  table.style.cssText = 'border-collapse:collapse;font-size:12px'
  for (const { key, label } of rows) {
    const row = table.insertRow()
    const name = row.insertCell()
    name.style.cssText = 'font-weight:600;padding:2px 8px 2px 0;vertical-align:top;white-space:nowrap'
    name.textContent = label ?? key
    const value = row.insertCell()
    value.style.cssText = 'padding:2px 0;word-break:break-word'
    value.textContent = formatValue(properties[key])
  }
  container.appendChild(table)
  return container
}

/**
 * @param {Object} feature - GeoJSON feature
 * @param {[number, number]} lngLat - clicked position
 * @returns {[number, number]} where to anchor the popup: the point itself for
 *   a point feature, the clicked position otherwise
 */
export function getFeaturePopupPosition (feature, lngLat) {
  const geometry = feature.geometry
  if (geometry?.type === 'Point' && Array.isArray(geometry.coordinates)) {
    return [geometry.coordinates[0], geometry.coordinates[1]]
  }
  return lngLat
}
