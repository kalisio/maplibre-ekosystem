/**
 * @file symbols.js
 * @description Legend symbols, in the KDK format — `{ 'media/KShape': { options } }`,
 * the shape options of `@kalisio/common-graphics`' `ShapeFactory` — and
 * their SVG rendering, for the applications that don't use KDK components.
 *
 * A symbol is built from the values of the style model evaluated for one
 * class of features, the same way the MapLibre renderer draws them (see
 * `../style/model.js`): a circle, an icon (over its circle, if any) for points, a
 * line, a filled rectangle with its outline for polygons.
 */
import { ShapeFactory } from '@kalisio/common-graphics/shapes'
import { imageCanvas, toShapeFactoryOptions } from '../style/images.js'

/** Key of a KDK shape symbol */
export const KSHAPE = 'media/KShape'

/** Size of a legend line or polygon symbol, in pixels */
const SYMBOL_SIZE = 20

/** Size of a sprite icon when the map doesn't know it (Line Awesome sprite) */
const DEFAULT_ICON_SIZE = 32

/** @type {ShapeFactory | null} */
let factory = null

/** Drops the undefined values */
const defined = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined))

/**
 * @param {*} color - evaluated color: `[r, g, b, a]` (0–1) or a CSS color
 * @returns {{ color: string, alpha: number } | undefined}
 */
export function toCssColor (color) {
  if (Array.isArray(color)) {
    const [r, g, b, a = 1] = color
    const hex = '#' + [r, g, b].map(c => Math.round(c * 255).toString(16).padStart(2, '0')).join('')
    return { color: hex, alpha: a }
  }
  if (typeof color === 'string') return { color, alpha: 1 }
  return undefined
}

/** Opacity of a color with its own alpha */
const opacityOf = (opacity, css) => {
  const value = (opacity ?? 1) * (css?.alpha ?? 1)
  return value === 1 ? undefined : value
}

/**
 * Shape options of the legend symbol of one geometry kind.
 * @param {'point' | 'line' | 'polygon'} kind
 * @param {Object<string, *>} values - evaluated model values, by path (`'point.color'`...)
 * @param {Object} [options]
 * @param {(name: string) => number | undefined} [options.iconSize] - size of a sprite icon, in pixels
 * @param {(name: string, color?: string, opacity?: number) => string | undefined} [options.iconUrl] - image
 *   (data URL) of a sprite icon, as the map draws it
 * @param {(name: string) => Object | undefined} [options.imageSource] - how an image was made
 *   (`engine.addShape()` / `engine.addIcon()`): the legend draws the shape or the icon classes
 * @returns {Object} `ShapeFactory` / `KShape` options
 */
export function shapeOptions (kind, values, { iconSize, iconUrl, imageSource } = {}) {
  if (kind === 'line') {
    const color = toCssColor(values['line.color'])
    return defined({ shape: 'polyline', color: color?.color, opacity: opacityOf(values['line.opacity'], color), radius: SYMBOL_SIZE / 2 })
  }
  if (kind === 'polygon') {
    const color = toCssColor(values['polygon.color'])
    return defined({
      shape: 'rect',
      color: color?.color,
      opacity: opacityOf(values['polygon.opacity'], color),
      size: [SYMBOL_SIZE, SYMBOL_SIZE],
      stroke: stroke(values, 'polygon.stroke')
    })
  }
  const circle = values['point.color'] !== undefined
  const iconName = values['point.icon.name']
  if (typeof iconName === 'string' && iconName !== '') {
    const source = imageSource?.(iconName)
    // A shape image: the shape itself
    if (source?.shape) return scaleShape(source.shape, values['point.icon.size'] ?? 1)
    const color = toCssColor(values['point.icon.color'])
    const size = Math.round((iconSize?.(iconName) ?? DEFAULT_ICON_SIZE) * (values['point.icon.size'] ?? 1))
    const opacity = opacityOf(values['point.icon.opacity'], color)
    const icon = defined({
      name: iconName,
      // The classes of an icon image, for the applications drawing them with the icon font
      classes: source?.icon?.classes,
      color: source?.icon?.color ?? color?.color,
      opacity,
      size,
      url: iconUrl?.(iconName, color?.color, opacity)
    })
    if (!circle) return { shape: 'circle', color: 'transparent', radius: size / 2, icon }
    // The icon over its circle (two style layers)
    const background = shapeOptions(kind, { ...values, 'point.icon.name': undefined })
    return { ...background, radius: Math.max(background.radius ?? 0, size / 2), icon }
  }
  const color = toCssColor(values['point.color'])
  return defined({
    shape: 'circle',
    color: color?.color,
    opacity: opacityOf(values['point.opacity'], color),
    radius: values['point.size'],
    stroke: stroke(values, 'point.stroke')
  })
}

/** Shape options scaled by the icon size */
function scaleShape (shape, scale) {
  if (scale === 1) return shape
  const scaled = { ...shape }
  if (Number.isFinite(scaled.radius)) scaled.radius *= scale
  if (Array.isArray(scaled.size)) scaled.size = scaled.size.map(size => size * scale)
  if (scaled.icon?.size) scaled.icon = { ...scaled.icon, size: scaled.icon.size * scale }
  if (scaled.text?.size) scaled.text = { ...scaled.text, size: scaled.text.size * scale }
  return scaled
}

/** Stroke options, `undefined` without a visible stroke */
function stroke (values, path) {
  const width = values[`${path}.width`]
  if (!(width > 0)) return undefined
  const color = toCssColor(values[`${path}.color`])
  return defined({ color: color?.color, width, opacity: opacityOf(values[`${path}.opacity`], color) })
}

/**
 * Renders an image of the map style (a sprite icon) as the map draws it: an
 * SDF icon is colored with the icon color.
 * @param {Object} image - as returned by `map.getImage()`
 * @param {string} [color] - CSS color of an SDF icon
 * @param {number} [opacity]
 * @returns {string | undefined} a PNG data URL, `undefined` outside a browser
 */
export function imageDataUrl (image, color, opacity) {
  return imageCanvas(image, color, opacity)?.toDataURL('image/png')
}

/**
 * @param {Object} options - shape options
 * @returns {Object} the KDK symbol
 */
export const kshapeSymbol = (options) => ({ [KSHAPE]: { options } })

/**
 * @param {Object} symbol - a legend symbol (KDK format)
 * @returns {string | null} its SVG, `null` if it isn't a shape known to `ShapeFactory`
 */
export function symbolSvg (symbol) {
  const options = symbol?.[KSHAPE]?.options
  if (!options?.shape) return null
  try {
    factory ??= new ShapeFactory()
    if (!factory.has(options.shape)) return null
    return factory.build(toShapeFactoryOptions(options)).toSVG()
  } catch (error) {
    console.warn(`[Legend] Cannot render the "${options.shape}" shape:`, error.message)
    return null
  }
}
