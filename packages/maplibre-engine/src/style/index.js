/**
 * @file style/index.js
 * @description MapLibre style of the layers (`./model.js`): validation, the
 * renderer-neutral style model, the MapLibre style layers. The other
 * renderers' translations live in their plugins (so that a 2D application
 * doesn't bundle the JavaScript expression evaluator).
 */
export {
  validateStyleLayers, mergeStyleLayers, readStyleModel, entryKind, isExpression, warnStyle, globalStateRefs,
  DEFAULT_STYLE, STYLE_LAYER_TYPES
} from './model.js'
export { toMapLibreLayer, combineFilters } from './maplibre.js'
export { resolveFieldStyle, loadFieldStyle, stopsDomain, DEFAULT_COLOR_RANGE } from './ramp.js'
export { renderShape, renderIcon, iconClassesToName, isIconClasses, iconGlyph, setImageSource, getImageSource, toShapeFactoryOptions } from './images.js'
