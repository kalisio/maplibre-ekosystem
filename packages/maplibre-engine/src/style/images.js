/**
 * @file images.js
 * @description Images the style layers refer to by name (`icon-image`), made
 * from `@kalisio/common-graphics` shapes or from icon classes (Line Awesome,
 * Font Awesome...). The style itself stays MapLibre style: it only names the
 * images.
 *
 * - A shape (`ShapeFactory` options) is drawn as SVG then rasterized. Its icon,
 *   given by classes, is drawn over it (an SVG drawn as an image can't use the
 *   icon fonts of the page).
 * - Icon classes give the image of the map sprite with the matching name
 *   (`'las la-car'` → `'car-solid'`, as in the Line Awesome sprite), else the
 *   glyph of the icon font loaded by the page. Without a color, the icon is
 *   SDF: the style colors it with `icon-color`.
 *
 * The source of each image is kept by map so that the legend draws the shape
 * or the icon rather than a bitmap.
 */
import TinySDF from '@mapbox/tiny-sdf'
import { ShapeFactory } from '@kalisio/common-graphics/shapes'

/** Size of an icon glyph, in CSS pixels */
const DEFAULT_ICON_SIZE = 24

/** Size of a shape icon glyph when not given (`ShapeFactory` default) */
const DEFAULT_SHAPE_ICON_SIZE = 12

/** @type {ShapeFactory | null} */
let factory = null
const shapeFactory = () => (factory ??= new ShapeFactory())

// ── Sources of the images ─────────────────────────────────────────────────────

/** @type {WeakMap<Object, Map<string, ImageSource>>} */
const sources = new WeakMap()

/**
 * @typedef {{ shape: Object } | { icon: { classes: string, color?: string, size?: number } }} ImageSource
 */

/**
 * @param {Object} map
 * @param {string} id
 * @param {ImageSource | null} source - `null` to forget it
 */
export function setImageSource (map, id, source) {
  if (!map) return
  if (!sources.has(map)) sources.set(map, new Map())
  if (source) sources.get(map).set(id, source)
  else sources.get(map).delete(id)
}

/**
 * @param {Object} map
 * @param {string} id
 * @returns {ImageSource | undefined} how the image was made by `addShape()` / `addIcon()`
 */
export const getImageSource = (map, id) => (map ? sources.get(map)?.get(id) : undefined)

// ── Icon classes ──────────────────────────────────────────────────────────────

const ICON_CLASSES = /^\S+\s+(la|fa)-[\w-]+(\s+\S+)*$/

/**
 * @param {*} value
 * @returns {boolean} whether it looks like icon classes (`'las la-car'`, `'fa-solid fa-car'`)
 */
export const isIconClasses = (value) => typeof value === 'string' && ICON_CLASSES.test(value.trim())

const SOLID = new Set(['las', 'fas', 'fa-solid'])

/**
 * Name of the image of icon classes in a sprite made from the icon font (the
 * Line Awesome sprite): `'las la-car'` → `'car-solid'`, `'lar la-star'` → `'star'`.
 * A single class is returned as is.
 * @param {string} classes
 * @returns {string | null}
 */
export function iconClassesToName (classes) {
  if (!classes) return null
  const list = classes.trim().split(/\s+/)
  if (list.length === 1) return list[0]
  const name = list[1].replace(/^(la|fa)-/, '')
  return SOLID.has(list[0]) ? `${name}-solid` : name
}

/**
 * Glyph of icon classes in the icon font loaded by the page (its CSS).
 * @param {string} classes
 * @param {{ load?: boolean, size?: number }} [options] - `load`: waits for the font
 * @returns {Promise<Glyph | null> | Glyph | null} sync without `load`, `null` if
 *   the classes have no glyph or its font isn't loaded
 * @typedef {{ char: string, font: string }} Glyph - `font`: CSS font without the size
 */
export function iconGlyph (classes, { load = false, size = DEFAULT_ICON_SIZE } = {}) {
  if (typeof document === 'undefined' || !document.body) return null
  const element = document.createElement('i')
  element.className = classes
  element.setAttribute('aria-hidden', 'true')
  element.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none'
  document.body.appendChild(element)
  const style = window.getComputedStyle(element, '::before')
  const content = style.content
  const font = `${style.fontStyle} ${style.fontWeight} {size}px ${style.fontFamily}`
  element.remove()
  if (!content || content === 'none' || content === 'normal') return null
  const char = content.replace(/^["']|["']$/g, '')
  if (!char) return null
  const glyph = { char, font }
  const fontAt = font.replace('{size}', size)
  if (!document.fonts) return glyph
  if (!load) return document.fonts.check(fontAt, char) ? glyph : null
  return document.fonts.load(fontAt, char).then(() => (document.fonts.check(fontAt, char) ? glyph : null))
}

// ── Rendering ─────────────────────────────────────────────────────────────────

const pixelRatioOf = (pixelRatio) => pixelRatio ?? (typeof window !== 'undefined' ? window.devicePixelRatio : 1) ?? 1

function createCanvas (width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.ceil(width))
  canvas.height = Math.max(1, Math.ceil(height))
  return canvas
}

const toImage = (canvas) => {
  const { width, height } = canvas
  return { width, height, data: new Uint8Array(canvas.getContext('2d').getImageData(0, 0, width, height).data.buffer) }
}

/**
 * Draws an image of the map (`map.getImage()`) as the map does: an SDF icon is
 * colored with the icon color.
 * @param {{ data: { width: number, height: number, data: Uint8Array | Uint8ClampedArray }, sdf?: boolean }} image
 * @param {string} [color] - CSS color of an SDF icon
 * @param {number} [opacity]
 * @returns {HTMLCanvasElement | undefined} `undefined` outside a browser
 */
export function imageCanvas (image, color = '#000000', opacity = 1) {
  const { width, height, data } = image?.data ?? {}
  if (!width || !height || !data || typeof document === 'undefined') return undefined
  const canvas = createCanvas(width, height)
  const context = canvas.getContext('2d')
  if (!context) return undefined
  const pixels = context.createImageData(width, height)
  if (image.sdf) {
    // The color, opaque inside the shape edge (distance value 0.75)
    context.fillStyle = color
    context.fillRect(0, 0, 1, 1)
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data
    for (let i = 0; i < data.length; i += 4) {
      const coverage = Math.min(1, Math.max(0, (data[i + 3] / 255 - 0.7) / 0.1))
      pixels.data.set([r, g, b, Math.round(255 * coverage * opacity)], i)
    }
  } else {
    pixels.data.set(data)
    if (opacity !== 1) for (let i = 3; i < data.length; i += 4) pixels.data[i] = Math.round(data[i] * opacity)
  }
  context.clearRect(0, 0, width, height)
  context.putImageData(pixels, 0, 0)
  return canvas
}

/** SDF of a glyph, colored by `icon-color` (edge at 0.75, as MapLibre expects) */
function glyphSdf ({ char, font }, size, pixelRatio) {
  const [style, weight, , ...family] = font.split(' ')
  const sdf = new TinySDF({
    fontSize: Math.round(size * pixelRatio),
    buffer: Math.ceil(3 * pixelRatio),
    radius: Math.ceil(8 * pixelRatio),
    cutoff: 0.25,
    fontFamily: family.join(' '),
    fontWeight: weight,
    fontStyle: style
  })
  const { data, width, height } = sdf.draw(char)
  if (!width || !height) return null
  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0; i < data.length; i++) rgba.set([255, 255, 255, data[i]], i * 4)
  return { width, height, data: rgba }
}

/** Draws a glyph centered on a canvas context, at a size in canvas pixels */
function drawGlyph (context, { char, font }, size, color, x, y) {
  context.font = font.replace('{size}', size)
  context.fillStyle = color ?? '#000000'
  context.textAlign = 'left'
  context.textBaseline = 'alphabetic'
  // Centered on its ink rather than on its em box
  const { actualBoundingBoxLeft: left, actualBoundingBoxRight: right, actualBoundingBoxAscent: ascent, actualBoundingBoxDescent: descent } = context.measureText(char)
  context.fillText(char, x - (right - left) / 2, y + (ascent - descent) / 2)
}

/** A colored (not SDF) glyph */
function glyphBitmap (glyph, size, color, pixelRatio) {
  const px = Math.round(size * pixelRatio)
  const canvas = createCanvas(px * 1.25, px * 1.25)
  drawGlyph(canvas.getContext('2d'), glyph, px, color, canvas.width / 2, canvas.height / 2)
  return toImage(canvas)
}

/**
 * Image of icon classes: the sprite image of the same name, else the glyph of
 * the icon font of the page.
 * @param {Object} map - MapLibre map
 * @param {string} classes
 * @param {Object} [options]
 * @param {string} [options.color] - a colored icon; without it, the icon is SDF (colored by `icon-color`)
 * @param {number} [options.size=24] - glyph size, in CSS pixels (a sprite image keeps its size)
 * @param {number} [options.pixelRatio] - `window.devicePixelRatio` by default
 * @param {boolean} [options.load=true] - waits for the icon font (async)
 * @returns {Promise<RenderedImage | null> | RenderedImage | null} sync with `load: false`
 * @typedef {{ image: { width: number, height: number, data: Uint8Array }, pixelRatio: number, sdf: boolean }} RenderedImage
 */
export function renderIcon (map, classes, { color, size = DEFAULT_ICON_SIZE, pixelRatio, load = true } = {}) {
  const sprite = map?.getImage?.(iconClassesToName(classes))
  if (sprite?.data) {
    const result = color && sprite.sdf
      ? { image: toImage(imageCanvas(sprite, color)), pixelRatio: sprite.pixelRatio ?? 1, sdf: false }
      : { image: { width: sprite.data.width, height: sprite.data.height, data: new Uint8Array(sprite.data.data) }, pixelRatio: sprite.pixelRatio ?? 1, sdf: Boolean(sprite.sdf) }
    return load ? Promise.resolve(result) : result
  }
  const ratio = pixelRatioOf(pixelRatio)
  const render = (glyph) => {
    if (!glyph) return null
    if (color) return { image: glyphBitmap(glyph, size, color, ratio), pixelRatio: ratio, sdf: false }
    const image = glyphSdf(glyph, size, ratio)
    return image && { image, pixelRatio: ratio, sdf: true }
  }
  const glyph = iconGlyph(classes, { load, size })
  return load ? Promise.resolve(glyph).then(render) : render(glyph)
}

/**
 * `ShapeFactory` options as it wants them: integer sizes (a radius becomes a
 * square size), a rounded stroke width, a color dropped for a null opacity, the
 * image of an icon (`url`) rather than its classes when both are known.
 * @param {Object} options - shape options
 * @returns {Object}
 */
export function toShapeFactoryOptions (options) {
  const built = { ...options }
  if (built.size === undefined && Number.isFinite(built.radius)) {
    const size = Math.max(1, Math.round(built.radius * 2))
    built.size = [size, size]
    delete built.radius
  }
  if (built.size) built.size = built.size.map(size => Math.max(1, Math.round(size)))
  if (built.stroke) built.stroke = { ...built.stroke, width: Math.max(1, Math.round(built.stroke.width ?? 1)) }
  if (built.opacity === 0) built.color = 'none'
  if (built.icon?.url) built.icon = { url: built.icon.url, size: built.icon.size }
  return built
}

/**
 * @param {string} name - shape name
 * @returns {boolean} whether `ShapeFactory` knows it
 */
export const isShape = (name) => typeof name === 'string' && shapeFactory().has(name)

/** @returns {Promise<HTMLImageElement>} */
function loadSvg (svg) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => { URL.revokeObjectURL(url); resolve(image) }
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('invalid SVG')) }
    image.src = url
  })
}

/**
 * Image of a `@kalisio/common-graphics` shape, with its icon (classes or url)
 * and its text.
 * @param {Object} map - MapLibre map (its sprite gives the images of icon classes)
 * @param {Object} options - `ShapeFactory` options: `{ shape, color, opacity, radius | size, stroke, icon: { classes | url, color, size }, text }`
 * @param {{ pixelRatio?: number }} [rendering]
 * @returns {Promise<RenderedImage>}
 */
export async function renderShape (map, options, { pixelRatio } = {}) {
  if (!isShape(options?.shape)) throw new Error(`unknown shape "${options?.shape}" (known: ${shapeFactory().list().join(', ')})`)
  const ratio = pixelRatioOf(pixelRatio)
  const { classes, ...icon } = options.icon ?? {}
  const shape = shapeFactory().build(toShapeFactoryOptions({ ...options, icon: icon.url ? icon : undefined }))
  const canvas = createCanvas(shape.width * ratio, shape.height * ratio)
  const context = canvas.getContext('2d')
  context.drawImage(await loadSvg(shape.toSVG()), 0, 0, canvas.width, canvas.height)
  if (classes && !icon.url) {
    const size = (icon.size ?? DEFAULT_SHAPE_ICON_SIZE) * ratio
    const sprite = map?.getImage?.(iconClassesToName(classes))
    const spriteCanvas = sprite?.data && imageCanvas(sprite, icon.color)
    if (spriteCanvas) {
      const scale = size / Math.max(spriteCanvas.width, spriteCanvas.height)
      const width = spriteCanvas.width * scale
      const height = spriteCanvas.height * scale
      context.drawImage(spriteCanvas, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height)
    } else {
      const glyph = await iconGlyph(classes, { load: true, size: icon.size ?? DEFAULT_SHAPE_ICON_SIZE })
      if (glyph) drawGlyph(context, glyph, size, icon.color, canvas.width / 2, canvas.height / 2)
      else console.warn(`[Images] No image nor icon font glyph for the icon classes "${classes}" of the "${options.shape}" shape`)
    }
  }
  return { image: toImage(canvas), pixelRatio: ratio, sdf: false }
}
