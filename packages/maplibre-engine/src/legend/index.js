/**
 * @file legend/index.js
 * @description Legends of the layers, in the KDK legend format, for the
 * application to display them as the map draws them.
 *
 * The legend of a layer is the `legend` of its definition (KDK sections), or
 * what its renderer describes (`LayerAdapter.getLegendSections()`, e.g. the
 * `gradient` color scale of a `field`), or, for the layer types drawn from
 * the style model (`vector`), derived from its
 * style: one item per geometry kind drawn, per filter, and per class of the
 * data-driven values (`match`, `step`, `interpolate` on a feature property),
 * with the symbol evaluated by the same expressions as the map.
 *
 * Two scopes:
 * - `'all'`: every item of every layer that has a legend;
 * - `'screen'`: what is displayed — visible layers within their zoom range,
 *   active filters, and only the items whose features are rendered in the
 *   current view (`queryRenderedFeatures()`; a renderer that can't query its
 *   features, e.g. a raster, keeps all its items).
 *
 * @typedef {Object} LegendItem
 * @property {string} [label] - KDK: an i18n key; derived: the class values (`'a, b'`, `'10 – 20'`)
 * @property {Object} symbol - `{ 'media/KShape': { options } }` (`ShapeFactory` shape options)
 * @property {string | null} svg - the symbol rendered as SVG, `null` if it isn't a known shape
 * @property {'point' | 'line' | 'polygon'} [geometry] - derived items: the geometry kind drawn
 * @property {string} [filterId] - derived items: the filter whose features it describes
 * @property {string} [property] - derived items: the feature property classified
 * @property {*} [value] - derived items: the category or stop value
 * @property {[number | null, number | null]} [range] - derived items of a `step`: the interval
 * @property {boolean} [fallback] - derived items: the features of no category of a `match`
 *
 * @typedef {Object} LegendSection
 * @property {string} type - `'symbols'`, `'gradient'` (a color scale: `content: { colors, domain,
 *   domainSource, variable?, description?, units?, opacity?, svg }`), or a type passed through
 *   from the definition (`'image'`...)
 * @property {string} [label]
 * @property {number} [minZoom]
 * @property {number} [maxZoom]
 * @property {Object} [content] - `symbols`: items by group (`Object<string, LegendItem[]>`)
 * @property {boolean} [auto] - derived from the style
 *
 * @typedef {Object} LayerLegend
 * @property {string} layerId
 * @property {string} [name]
 * @property {boolean} visible
 * @property {LegendSection[]} sections
 */

/**
 * @param {import('../layers/Layer.js').Layer} layer
 * @param {{ scope?: 'all' | 'screen', zoom?: number, auto?: boolean }} [options] - see `./build.js`
 * @returns {Promise<LayerLegend | null>}
 */
export async function buildLayerLegend (layer, options) {
  const { buildLayerLegend: build } = await import('./build.js')
  return build(layer, options)
}
