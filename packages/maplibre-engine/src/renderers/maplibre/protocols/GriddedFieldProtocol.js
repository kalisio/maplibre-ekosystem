/**
 * @file GriddedFieldProtocol.js
 * @description Registers the `kazarr-field://` MapLibre protocol
 * (`addProtocol()`) used by `GriddedFieldLayerAdapter`
 * to render a Kazarr-served gridded scalar field (e.g. a full AROME/ARPEGE
 * model output, a `type: 'field'` layer with `rendering: 'raster'`) as
 * native MapLibre raster tiles, computed on demand as MapLibre requests
 * each tile.
 *
 * This is one of THREE renderings for a gridded field, selected
 * by `definition.rendering`: `'raster'` (this file), `'mesh'` — a single
 * GPU-colored triangle mesh, refetched per viewport instead of per-tile,
 * see `GriddedFieldMeshLayer.js` for that alternative and its trade-offs
 * versus this one — or `'tiled-mesh'`, the same GPU-mesh idea as `'mesh'`
 * but split into a self-managed z/x/y tile cache instead of one whole-
 * viewport mesh, see `GriddedFieldTiledMeshLayer.js`. This file's
 * `tileToBBox()` (now in the shared `tileGrid.js`) is reused by
 * `GriddedFieldTiledMeshLayer.js` for the same deterministic-bbox-per-tile
 * property that makes this raster path's tile requests cacheable.
 * (Unrelated: the deck.gl plugin's `'mesh'` layer type renders an explicit,
 * user-supplied static mesh — a different, single-object-with-real-relief
 * use case entirely.)
 *
 * Why raster tiles can still make sense over a mesh: AROME/ARPEGE outputs
 * are already gridded (regular for AROME, a stretched/reduced Gaussian grid
 * for global ARPEGE), not an arbitrary irregular triangulation, and the
 * display is a flat colormap (no relief) — so there's nothing inherently
 * gained from an explicit triangle mesh. Rendering as MapLibre-native
 * raster tiles reuses its battle-tested tiling/culling/zoom pipeline for
 * free. In practice this path shows visible seams between
 * independently-sampled tiles (see `GriddedFieldMeshLayer.js`'s header for
 * the fuller performance/seam trade-off) — prefer `'mesh'` unless there's a
 * specific reason not to.
 *
 * How one tile is produced: MapLibre requests
 * `kazarr-field://<key>/{z}/{x}/{y}`. `<key>` — unique per adapter, returned
 * by `registerGriddedFieldSource()`, so that two maps showing a layer with
 * the same id don't collide — is looked up in `_registry` (cleared by
 * `unregisterGriddedFieldSource()`) to find that layer's `KazarrProvider`,
 * variable, and color mapping. `z/x/y` is converted to a lon/lat bounding
 * box (`tileToBBox()`), used to call Kazarr's `format=raw` endpoint, which
 * returns:
 *   - `shape`: `[latCount, lonCount]`
 *   - `longitudes` / `latitudes`: FLAT arrays of length `latCount * lonCount`,
 *     one coordinate pair per flattened grid cell, in row-major order (the
 *     `lonCount` distinct longitudes repeat every `lonCount` entries; each
 *     of the `latCount` distinct latitudes holds constant for `lonCount`
 *     consecutive entries)
 *   - `values`: an OBJECT keyed by variable name (e.g. `values.temperature`),
 *     each entry itself a flat array of length `latCount * lonCount`
 *     (`null` where data is missing/out of domain)
 * This is unwrapped into per-axis coordinate arrays (`_axesFromFlatGrid()`)
 * and a flat per-cell value array for the requested variable, then
 * rasterized pixel-by-pixel into the tile via nearest-neighbor sampling
 * (the colors read from a lookup table of the ramp, see `colorLookupTable()`)
 * and returned as an `ImageBitmap`.
 *
 * @todo Sampling assumes the grid is rectangular — a fixed `lonCount` of
 * distinct longitudes repeated identically for every one of `latCount` rows
 * (true for AROME and for any bbox Kazarr has already resampled to a
 * regular sub-grid). It is NOT true of a raw, un-resampled reduced/stretched
 * Gaussian ARPEGE row (varying point count per latitude band) — if Kazarr
 * ever returns that shape directly, sampling would need to search the
 * nearest lon within each lat row instead of doing direct index math, or
 * Kazarr could be adapted server-side to resample before responding.
 * Color scale: every tile of a layer is colored over the same domain (a
 * `FieldDomain`, see `../../../data/fieldDomain.js`) — the domain of the
 * style or of the dataset, else the range of the values of the tiles
 * received so far, which each new tile may extend. The values of the last
 * tiles are cached (`config.cache`), so that the adapter can recolor every
 * tile with the new domain or color ramp by changing the tile URL
 * (`v=<version>`), without requesting the data again. A time change also
 * changes the tile URL (`time=`), the cache being keyed by the time.
 */
import { addProtocol } from 'maplibre-gl'
import { tileToBBox } from '../tileGrid.js'
import { isValidValue } from '../../../data/fieldDomain.js'
import { DEFAULT_COLOR_RANGE, colorLookupTable, lookupIndex, lookupScale } from '../../../style/ramp.js'
/* global createImageBitmap, ImageData */

/**
 * @typedef {Object} FieldSourceConfig
 * @property {import('../../../data/providers/KazarrProvider.js').KazarrProvider} provider
 * @property {string} [variable]
 * @property {string[]} [colorRange] - read on every tile: the adapter may change it
 * @property {import('../../../data/fieldDomain.js').FieldDomain} domain - shared color scale
 * @property {number} tileSize
 * @property {() => Date | null} [getTime]
 * @property {number} [missingValue] - value marking the missing data
 * @property {Map<string, Object>} [cache] - last tile responses, by tile and time
 */

/** Number of tile responses kept per source, to recolor them without a request */
const CACHE_SIZE = 256

/**
 * @type {Map<string, FieldSourceConfig>}
 */
const _registry = new Map()

let _nextKey = 0

let _protocolRegistered = false

/**
 * Registers the `kazarr-field://` protocol handler, once per process.
 * Safe to call repeatedly — later calls are no-ops.
 */
export function ensureGriddedFieldProtocol () {
  if (_protocolRegistered) return
  _protocolRegistered = true
  addProtocol('kazarr-field', async (params, abortController) => {
    try {
      return await _handleTileRequest(params.url, abortController?.signal)
    } catch (e) {
      // An aborted tile is expected/routine (MapLibre cancelled it because the
      // viewport moved on before Kazarr responded) — only genuine failures
      // are worth logging as errors.
      if (e?.name !== 'AbortError') {
        console.error('[GriddedFieldProtocol] Tile request failed for', params.url, e)
      }
      throw e
    }
  })
}

/**
 * @param {FieldSourceConfig} config - kept by reference: `colorRange` may be changed later
 * @returns {string} the unique key of the source, to use in its tile urls
 */
export function registerGriddedFieldSource (config) {
  const key = `field-${++_nextKey}`
  config.cache ??= new Map()
  _registry.set(key, config)
  return key
}

/**
 * @param {string} key - returned by `registerGriddedFieldSource()`
 */
export function unregisterGriddedFieldSource (key) {
  _registry.delete(key)
}

/**
 * Index of the entry closest to `value` in a monotonic (ascending or
 * descending) array, via binary search.
 * @param {number[]} arr
 * @param {number} value
 * @returns {number}
 */
function nearestIndex (arr, value) {
  const n = arr.length
  if (n === 1) return 0
  const ascending = arr[n - 1] >= arr[0]
  const at = (i) => (ascending ? arr[i] : -arr[i])
  const v = ascending ? value : -value

  let lo = 0; let hi = n - 1
  if (v <= at(lo)) return lo
  if (v >= at(hi)) return hi
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (at(mid) < v) lo = mid; else hi = mid
  }
  return v - at(lo) <= at(hi) - v ? lo : hi
}

/**
 * Kazarr's `format=raw` response gives `longitudes`/`latitudes` as FLAT
 * arrays (one coordinate pair per flattened `[latCount, lonCount]` grid
 * cell, row-major), not two independent 1D coordinate axes. This derives
 * the per-axis coordinate arrays `nearestIndex()` needs: the longitude axis
 * is just the first row (`lonCount` entries), and the latitude axis is one
 * entry per row (the value held constant across that row).
 * @param {number[]} longitudes flat, length `latCount * lonCount`
 * @param {number[]} latitudes flat, length `latCount * lonCount`
 * @param {[number, number]} shape `[latCount, lonCount]`
 * @returns {{ lonAxis: number[], latAxis: number[] }}
 */
function _axesFromFlatGrid (longitudes, latitudes, shape) {
  const [latCount, lonCount] = shape
  const lonAxis = longitudes.slice(0, lonCount)
  const latAxis = new Array(latCount)
  for (let i = 0; i < latCount; i++) {
    latAxis[i] = latitudes[i * lonCount]
  }
  return { lonAxis, latAxis }
}

/**
 * @param {string} url `kazarr-field://<key>/<z>/<x>/<y>`
 * @param {AbortSignal} [signal] MapLibre's own per-tile abort signal — if the
 * tile is panned/zoomed away from before the Kazarr response arrives,
 * MapLibre aborts it, which is forwarded into `KazarrProvider.get()` so the
 * underlying `fetch()` itself is cancelled (not just the CPU-heavy
 * rasterization work below it, which is skipped for free since
 * we never reach it — the `await` rejects with an `AbortError` instead).
 * @returns {Promise<{ data: ImageBitmap }>}
 */
async function _handleTileRequest (url, signal) {
  const match = url.match(/^kazarr-field:\/\/([^/]+)\/(\d+)\/(\d+)\/(\d+)/)
  if (!match) {
    throw new Error(`[GriddedFieldProtocol] Malformed tile URL: ${url}`)
  }
  const [, encodedKey, zStr, xStr, yStr] = match
  const key = decodeURIComponent(encodedKey)
  const config = _registry.get(key)
  if (!config) {
    throw new Error(`[GriddedFieldProtocol] No gridded field registered under "${key}" (removed while a tile was in flight?).`)
  }

  const z = Number(zStr); const x = Number(xStr); const y = Number(yStr)
  const { lonMin, lonMax, latMin, latMax } = tileToBBox(z, x, y)

  // `KazarrProvider.get()` merges `{ ...definition.source.options, ...options }` —
  // an explicit `variable: undefined` key here would still win that merge
  // and silently wipe out a `source.options.variable` default, so only
  // include it when actually set on this layer's config.
  const options = {
    format: 'raw',
    longitude: { min: lonMin, max: lonMax },
    latitude: { min: latMin, max: latMax }
  }
  if (config.variable) options.variable = config.variable
  // Always resolve the app's current global time at request time (not once
  // at layer-registration time), so long-lived tiles at least request the
  // freshest time available — though switching time later still won't force
  // already-cached tiles to re-fetch (see the file header's @todo).
  const time = config.getTime?.()
  if (time) options.time = time
  const level = config.getLevel?.()
  if (level !== undefined) options.level = level

  // The response of the same tile, time and level, if the tile is only recolored
  const cacheKey = `${z}/${x}/${y}@${time instanceof Date ? time.toISOString() : ''}@${level ?? ''}`
  let response = config.cache.get(cacheKey)
  if (response) {
    config.cache.delete(cacheKey)
  } else {
    response = await config.provider.get(options, { signal })
    if (config.cache.size >= CACHE_SIZE) config.cache.delete(config.cache.keys().next().value)
  }
  config.cache.set(cacheKey, response)
  const { longitudes, latitudes, shape, values: valuesByVariable } = response

  if (!Array.isArray(shape) || shape.length !== 2) {
    throw new Error(`[GriddedFieldProtocol] Unexpected Kazarr response for ${url}: missing/invalid "shape".`)
  }
  const [, lonCount] = shape

  // `values` is an object keyed by variable name (e.g. `{ temperature: [...] }`),
  // not a directly-indexable array — resolve the flat per-cell array for the
  // variable this layer actually wants. Fall back to the only/first key when
  // no `variable` was configured, so a single-variable request still works.
  const variableName = config.variable || Object.keys(valuesByVariable || {})[0]
  const values = valuesByVariable?.[variableName]
  if (!Array.isArray(values)) {
    throw new Error(`[GriddedFieldProtocol] Unexpected Kazarr response for ${url}: no values for variable "${variableName}".`)
  }

  const { lonAxis, latAxis } = _axesFromFlatGrid(longitudes, latitudes, shape)

  const tileSize = config.tileSize
  const colorRange = config.colorRange || DEFAULT_COLOR_RANGE

  // Extends the shared color scale with this tile's values (unless known in advance)
  if (!config.domain.isFixed) {
    let min = Infinity; let max = -Infinity
    for (let i = 0; i < values.length; i++) {
      const v = values[i]
      if (isValidValue(v, config.missingValue)) {
        if (v < min) min = v
        if (v > max) max = v
      }
    }
    config.domain.observe(min, max)
  }
  const domain = config.domain.value ?? [0, 1]

  const pixels = new Uint8ClampedArray(tileSize * tileSize * 4)
  // Computed once per tile, not per pixel: the colors of the ramp, and the
  // grid column of each pixel column (the grid row is computed per pixel row)
  const table = colorLookupTable(colorRange)
  const [min] = domain
  const scale = lookupScale(domain)
  const columns = new Int32Array(tileSize)
  for (let px = 0; px < tileSize; px++) {
    columns[px] = nearestIndex(lonAxis, lonMin + ((px + 0.5) / tileSize) * (lonMax - lonMin))
  }
  const { missingValue } = config

  for (let py = 0; py < tileSize; py++) {
    const tileLat = latMax - ((py + 0.5) / tileSize) * (latMax - latMin)
    const rowStart = nearestIndex(latAxis, tileLat) * lonCount
    for (let px = 0; px < tileSize; px++) {
      const value = values[rowStart + columns[px]]
      const i = (py * tileSize + px) * 4
      // No data at this grid cell: transparent (the image data starts all zeros)
      if (!isValidValue(value, missingValue)) continue
      const color = lookupIndex(value, min, scale)
      pixels[i] = table[color]
      pixels[i + 1] = table[color + 1]
      pixels[i + 2] = table[color + 2]
      pixels[i + 3] = 255 // overall transparency is the layer's own raster-opacity paint property
    }
  }

  // An image bitmap is given to MapLibre as is: no PNG to encode here, then to
  // decode by MapLibre (most of the time of a tile, on the main thread)
  return { data: await createImageBitmap(new ImageData(pixels, tileSize, tileSize)) }
}
