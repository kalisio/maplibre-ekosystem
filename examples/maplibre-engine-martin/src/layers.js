/**
 * Vector tile layers served by a Martin server (its url: `VITE_MARTIN_URL`).
 *
 * The tile urls are given explicitly rather than through the TileJSON of each
 * source (`<martin>/<source>`): behind the `/martin` proxy, the TileJSON
 * announces `http://<host>/<source>/{z}/{x}/{y}` (no `/martin` prefix, nor
 * https), which don't exist. The zoom range and bounds are the TileJSON's.
 * The JWT is added to every request by the `martin` connection (main.js).
 */
/** Bounds of the Martin sources (metropolitan France), from their TileJSON */
const FRANCE_BOUNDS = [-5.15, 41.33, 9.57, 51.09]

/** A style drawing the polygons, lines and points of the tiles in one color */
const featureStyle = (color) => [
  { type: 'fill', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': color, 'fill-opacity': ['case', ['boolean', ['feature-state', 'selected'], false], 0.7, 0.3] } },
  { type: 'line', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': color, 'line-width': 0.8 } },
  { type: 'line', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': color, 'line-width': 1.5 } },
  { type: 'circle', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-color': color, 'circle-radius': 4, 'circle-stroke-color': '#fff', 'circle-stroke-width': 1 } }
]

/**
 * Population of a 200 m cell (`ind`: number of inhabitants, INSEE gridded
 * data), in classes from light yellow to dark red (thresholds checked on Paris). A `step` on the property:
 * the engine derives the legend of the classes from it.
 */
const populationStyle = () => [{
  type: 'fill',
  paint: {
    'fill-color': [
      'step', ['to-number', ['get', 'ind'], 0],
      '#ffffb2',
      10, '#fed976',
      50, '#feb24c',
      100, '#fd8d3c',
      250, '#fc4e2a',
      500, '#e31a1c',
      1000, '#b10026',
      // Paris: most cells have 1000 to 2000 inhabitants
      2000, '#67000d'
    ],
    'fill-opacity': ['case', ['boolean', ['feature-state', 'selected'], false], 0.95, 0.7]
  }
}]

/**
 * @param {string} martinUrl - base url of the Martin server (no trailing slash)
 * @param {Object} options
 * @param {string} options.source - Martin source id (also the layer of its tiles)
 * @param {string} options.name
 * @param {string} options.storage - how Martin stores the source (display only)
 * @param {string} options.color
 * @param {number} options.minzoom - zoom range of the tiles
 * @param {number} options.maxzoom
 * @param {boolean} [options.visible=false]
 * @param {() => Object[]} [options.style] - the style, by default all the features in `color`
 * @param {boolean} [options.classified=false] - whether the style draws classes (shown in the panel)
 */
const martinLayer = (martinUrl, { source, name, storage, color, minzoom, maxzoom, visible = false, style, classified = false }) => ({
  id: source,
  name,
  type: 'vector-tiles',
  visible,
  source: {
    tiles: [`${martinUrl}/${source}/{z}/{x}/{y}`],
    layer: source,
    minzoom,
    maxzoom,
    bounds: FRANCE_BOUNDS,
    connection: 'martin'
  },
  style: style ? style() : featureStyle(color),
  interaction: { popup: true },
  metadata: { storage, color, classified }
})

/** The sources of the layers, as Martin publishes them */
const SOURCES = [
  // PMTiles on S3
  { source: 'bdtopage-hydrographic-basins', name: 'BD TOPAGE – bassins hydrographiques', storage: 'PMTiles', color: '#16a085', minzoom: 0, maxzoom: 14, visible: true },
  // `bdtopage-top2` (asked for) doesn't exist in the Martin catalog:
  // `bdtopage-topographic-watersheds` is the closest source
  { source: 'bdtopage-topographic-watersheds', name: 'BD TOPAGE – bassins versants topographiques', storage: 'PMTiles', color: '#2980b9', minzoom: 0, maxzoom: 14 },
  // GeoParquet on S3
  { source: 'communes-fr', name: 'Communes', storage: 'GeoParquet', color: '#8e44ad', minzoom: 5, maxzoom: 14 },
  { source: 'population-metropole', name: 'Population (habitants par carreau de 200 m)', storage: 'GeoParquet', color: '#fd8d3c', minzoom: 9, maxzoom: 14, style: populationStyle, classified: true }
]

/**
 * @param {string} martinUrl - base url of the Martin server
 * @returns {Object[]} the layer definitions
 */
export function createMartinLayers (martinUrl) {
  const base = martinUrl.replace(/\/+$/, '')
  return SOURCES.map(options => martinLayer(base, options))
}
