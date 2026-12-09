/**
 * @file GriddedFieldLayerAdapter.js
 * @description `LayerAdapter` for a gridded scalar field (`type: 'field'`,
 * e.g. a full AROME/ARPEGE model output served by Kazarr, potentially
 * whole-earth coverage), colored by `style: { colorRange, domain, opacity }`.
 * The color ramp may also be an expression of the value
 * (`style: { field: { color: ['interpolate', ['linear'], ['get', 'value'], ...] } }`),
 * sampled into a ramp. Three renderings, selected by `definition.rendering`:
 *
 *  - `'mesh'` (default): a single GPU-colored triangle mesh, refetched per
 *    viewport — see `GriddedFieldMeshLayer.js`.
 *  - `'tiled-mesh'`: same GPU-mesh idea split into a self-managed z/x/y tile
 *    cache, so a pan only fetches the newly-exposed tiles — see
 *    `GriddedFieldTiledMeshLayer.js`.
 *  - `'raster'`: native MapLibre raster tiles, computed on demand per z/x/y
 *    from a bbox query — see `GriddedFieldProtocol.js`.
 *
 * The data is streamed: each rendering requests what it needs (per tile or
 * viewport) from the layer's provider, asking for the response format it
 * consumes (`'raw'` or `'mesh'`), and time changes use the `'renderer'`
 * strategy (`setTime()` below).
 *
 * Every rendering colors the field over one domain shared by all its tiles
 * (`FieldDomain`): the domain of the style, else the range the dataset
 * declares for the variable, else the range of the values received for the
 * current time and level — always the latter for a `'relative'` style domain
 * (see `../../style/ramp.js`). The legend (`getLegendSections()`) shows that color scale.
 */
import { MapLibreLayerAdapter } from './MapLibreLayerAdapter.js'
import { INTERNAL_EVENTS } from '../../layers/InternalEvents.js'
import { loadFieldStyle } from '../../style/ramp.js'
import { FieldDomain } from '../../data/fieldDomain.js'
import { ensureGriddedFieldProtocol, registerGriddedFieldSource, unregisterGriddedFieldSource } from './protocols/GriddedFieldProtocol.js'
import { GriddedFieldMeshLayer } from './customLayers/GriddedFieldMeshLayer.js'
import { GriddedFieldTiledMeshLayer } from './customLayers/GriddedFieldTiledMeshLayer.js'

const WORLD_BOUNDS = [[-180, -90], [180, 90]]

/** Delay before recoloring the raster tiles after the domain changed (it changes as tiles arrive) */
const RECOLOR_DELAY = 250

/** Values of `definition.rendering` for a `'field'` layer */
export const FIELD_RENDERINGS = ['mesh', 'tiled-mesh', 'raster']

export class GriddedFieldLayerAdapter extends MapLibreLayerAdapter {
  /**
   * `{ reloadData(time, level), refresh?() }` — the object actually fetching the data
   * (the custom GL layer, or a small wrapper around the raster source).
   */
  _renderer = null

  /** @type {string | null} key of the source registered on the `kazarr-field://` protocol */
  _protocolKey = null

  /** @type {{ colorRange: string[], domain?: [number, number], opacity?: number }} resolved field style */
  _fieldStyleValues = null

  /** @type {FieldDomain} color scale shared by every tile of the rendering */
  _domain = new FieldDomain()

  /**
   * @type {{ description?: string, units?: { code: string, symbol: string } | null, missingValue?: number,
   *   domain?: [number, number] | null }} the variable as the provider describes it (metadata, `transformValues`)
   */
  _variable = {}

  /** @type {[[number, number], [number, number]] | null} extent of the dataset */
  _bounds = null

  /** @type {Object | null} config of the raster source (protocol), kept by reference */
  _rasterConfig = null

  /** Version of the raster tile URL, changed to recolor the tiles */
  _rasterVersion = 0

  /** @type {Date | null} time of the current raster tile URLs */
  _rasterTime = null

  /** Level of the current raster tile URLs */
  _rasterLevel = undefined

  _recolorTimer = null

  _offDomain = null

  /**
   * Loads the color ramp and describes the variable before adding the rendering.
   * @returns {Promise<void>}
   */
  async _initialize () {
    const { _map: map, _id: id, _definition: definition } = this
    // `field` section of the style model: a color ramp, or an expression of
    // ['get', 'value'] sampled into one (see `../style/ramp.js`)
    this._fieldStyleValues = await loadFieldStyle(this._layer.getStyleModel().field, `layer "${id}"`, { globalState: this._layer.getGlobalState?.() })
    this._variable = await this._describeVariable()
    this._bounds = await this._datasetBounds()
    this._applyFixedDomain()
    this._offDomain = this._domain.onChange(() => this._onDomainChange())
    switch (definition.rendering ?? 'mesh') {
      case 'raster':
        this._addRasterField(map, id, definition)
        break
      case 'mesh':
        this._addCustomLayer(new GriddedFieldMeshLayer(id, this._meshConfig(definition)))
        break
      case 'tiled-mesh':
        this._addCustomLayer(new GriddedFieldTiledMeshLayer(id, {
          ...this._meshConfig(definition),
          minzoom: definition.minzoom,
          maxzoom: definition.maxzoom
        }))
        break
    }
  }

  setVisibility (visible) {
    super.setVisibility(visible)
    // The GPU-mesh renderings fetch on `moveend`: catch up with the current
    // viewport when shown again (the raster rendering has no `refresh()`,
    // MapLibre's tile pipeline handles it).
    if (visible) this._renderer?.refresh?.()
  }

  /**
   * @param {Date} time
   * @returns {Promise<void>}
   */
  async setTime (time) {
    // New data: its values replace the observed color scale
    this._domain.reset()
    await this._renderer?.reloadData(time, this._currentLevel())
  }

  /**
   * @param {*} level
   * @returns {Promise<void>}
   */
  async setLevel (level) {
    // New data: its values replace the observed color scale
    this._domain.reset()
    await this._renderer?.reloadData(this._currentTime(), level)
  }

  /**
   * The color ramp is sampled in JavaScript from `color-relief-color`: resampled
   * when a global state variable it reads changes.
   * @returns {boolean}
   */
  get evaluatesGlobalState () {
    return true
  }

  /**
   * The layer's style changed: new color ramp, domain and opacity, applied
   * without requesting the data again.
   * @returns {Promise<void>}
   */
  async applyStyle () {
    const values = await loadFieldStyle(this._layer.getStyleModel().field, `layer "${this._id}"`, { globalState: this._layer.getGlobalState?.() })
    if (!this._map) return // destroyed meanwhile
    this._fieldStyleValues = values
    this._applyFixedDomain()
    const opacity = values.opacity ?? 1
    if (this._rasterConfig) {
      this._rasterConfig.colorRange = values.colorRange
      if (this._map.getLayer(this._id)) this._map.setPaintProperty(this._id, 'raster-opacity', opacity)
      this._recolorRaster()
    } else {
      this._renderer?.setColorRange?.(values.colorRange)
      this._renderer?.setOpacity?.(opacity)
    }
    this._legendUpdated()
  }

  /**
   * The legend of the field: its color scale (see `getLegend()` of `Layer`).
   * @returns {Promise<import('../../legend/index.js').LegendSection[]>} a `gradient` section
   */
  async getLegendSections () {
    // Not shown yet: the color ramp of the style, the domain is unknown until then
    const values = this._fieldStyleValues ?? await loadFieldStyle(this._layer.getStyleModel().field, `layer "${this._id}"`, { globalState: this._layer.getGlobalState?.() })
    const { units, description, domain: declared } = this.isInitialized() ? this._variable : await this._describeVariable()
    // A relative scale only has a domain once data is received
    const domain = this._domain.value ?? (values.relative ? null : values.domain ?? declared ?? null)
    const content = {
      colors: values.colorRange,
      domain,
      domainSource: this._domain.source ?? (values.relative ? undefined : values.domain ? 'style' : declared ? 'metadata' : undefined),
      variable: this._definition.source.options.variable,
      description,
      units: units?.symbol,
      unitsCode: units?.code,
      opacity: values.opacity
    }
    for (const key of Object.keys(content)) if (content[key] === undefined) delete content[key]
    content.svg = gradientSvg(values.colorRange, values.opacity)
    const section = { type: 'gradient', label: this._definition.name, content }
    if (this._definition.minzoom !== undefined) section.minZoom = this._definition.minzoom
    if (this._definition.maxzoom !== undefined) section.maxZoom = this._definition.maxzoom
    if (section.label === undefined) delete section.label
    return [section]
  }

  /**
   * Raster tiles and custom GL layers have no queryable features.
   * @returns {string[]}
   */
  getQueryableLayerIds () {
    return []
  }

  /**
   * @returns {[[number, number], [number, number]]} the extent of the dataset (metadata),
   *   the whole world if unknown
   */
  getBounds () {
    return this._bounds ?? WORLD_BOUNDS
  }

  destroy () {
    clearTimeout(this._recolorTimer)
    this._offDomain?.()
    if (this._protocolKey) unregisterGriddedFieldSource(this._protocolKey)
    this._protocolKey = null
    this._rasterConfig = null
    super.destroy()
    this._renderer = null
  }

  // ── Private ────────────────────────────────────────────────────────────────

  /** @returns {Date} time to request, defaults to now like the provider-backed layers */
  _currentTime () {
    return this._layer.getTime() ?? new Date()
  }

  /** @returns {* | undefined} level to request, `undefined` for the `source.options` default */
  _currentLevel () {
    return this._layer.getLevel?.()
  }

  /** @returns {{ variable?: string, colorRange: string[], domain: FieldDomain, opacity?: number, missingValue?: number }} */
  _fieldStyle (definition) {
    return {
      variable: definition.source.options.variable,
      ...this._fieldStyleValues,
      domain: this._domain,
      missingValue: this._variable.missingValue
    }
  }

  /**
   * The variable as the provider describes it (description, units after the
   * application's `transformValues`, missing value, declared range), `{}` if unknown or the request fails.
   * @returns {Promise<Object>}
   */
  async _describeVariable () {
    const provider = this._layer.provider
    const variable = this._definition.source.options.variable
    if (!provider?.describeVariable || !variable) return {}
    try {
      return (await provider.describeVariable(variable)) ?? {}
    } catch (error) {
      console.warn(`[GriddedFieldLayerAdapter] Cannot describe the variable "${variable}" (layer "${this._id}"):`, error.message)
      return {}
    }
  }

  /** @returns {Promise<[[number, number], [number, number]] | null>} the extent of the dataset, if known */
  async _datasetBounds () {
    try {
      return (await this._layer.provider?.getBoundingBox?.()) ?? null
    } catch {
      return null
    }
  }

  /**
   * The domain known in advance: the style's, else the dataset's — none for a
   * relative scale, colored over the range of the data received
   */
  _applyFixedDomain () {
    const style = this._fieldStyleValues?.domain
    if (this._fieldStyleValues?.relative) this._domain.setFixed(null)
    else if (style) this._domain.setFixed(style, 'style')
    else this._domain.setFixed(this._variable.domain ?? null, 'metadata')
  }

  _onDomainChange () {
    // The mesh renderings read the domain on each frame
    this._map?.triggerRepaint()
    if (this._rasterConfig) this._scheduleRecolor()
    this._legendUpdated()
  }

  /** Recolors the raster tiles once the domain settles (tiles arrive one by one) */
  _scheduleRecolor () {
    clearTimeout(this._recolorTimer)
    this._recolorTimer = setTimeout(() => this._recolorRaster(), RECOLOR_DELAY)
  }

  /** New tile URLs: MapLibre requests the tiles again, the protocol recolors their cached values */
  _recolorRaster () {
    clearTimeout(this._recolorTimer)
    this._rasterVersion++
    const source = this._map?.getSource(this._id)
    if (source && 'setTiles' in source) source.setTiles([this._rasterTileUrl(this._rasterTime, this._rasterLevel)])
  }

  _legendUpdated () {
    this._map?.fire(INTERNAL_EVENTS.LAYER_LEGEND_UPDATED, { layerId: this._id })
  }

  _meshConfig (definition) {
    return {
      provider: this._layer.provider,
      ...this._fieldStyle(definition),
      time: this._currentTime(),
      level: this._currentLevel()
    }
  }

  _addCustomLayer (customLayer) {
    this._addStyleLayer(customLayer)
    this._renderer = customLayer
  }

  /**
   * Native MapLibre raster tiles served by the `kazarr-field://` protocol
   * (registered lazily, once per process). Each adapter registers its source
   * under a unique key, so that several maps can show a layer with the same id.
   */
  _addRasterField (map, id, definition) {
    ensureGriddedFieldProtocol()
    this._rasterConfig = {
      provider: this._layer.provider,
      ...this._fieldStyle(definition),
      tileSize: definition.source.tileSize ?? 256,
      // Read fresh on every tile request
      getTime: () => this._currentTime(),
      getLevel: () => this._currentLevel()
    }
    this._protocolKey = registerGriddedFieldSource(this._rasterConfig)
    this._rasterLevel = this._currentLevel()

    // The field style (colorRange, domain) is applied by the protocol: the
    // MapLibre raster layer only gets the opacity
    const opacity = this._fieldStyleValues.opacity ?? 1
    this._addRasterLayer(map, id, definition, [this._rasterTileUrl(this._rasterTime, this._rasterLevel)], { 'raster-opacity': opacity })

    // MapLibre caches raster tiles by URL: folding the time and level into
    // the URL makes it a new tile identity, forcing fresh requests.
    // Called on a time change (`setTime()`) and on a level change (`setLevel()`).
    this._renderer = {
      reloadData: (time, level) => {
        this._rasterTime = time
        this._rasterLevel = level
        const source = map.getSource(id)
        if (source && 'setTiles' in source) source.setTiles([this._rasterTileUrl(this._rasterTime, this._rasterLevel)])
      }
    }
  }

  /**
   * @param {Date} [time]
   * @param {*} [level]
   *   Both only change the URL: the protocol handler reads the time and level
   *   to request from the layer itself (`getTime()`/`getLevel()` of the config).
   * @returns {string}
   */
  _rasterTileUrl (time = null, level = undefined) {
    const base = `kazarr-field://${encodeURIComponent(this._protocolKey)}/{z}/{x}/{y}`
    const params = new URLSearchParams()
    if (time) params.set('time', time.toISOString())
    if (level !== undefined) params.set('level', String(level))
    if (this._rasterVersion) params.set('v', String(this._rasterVersion))
    const query = params.toString()
    return query ? `${base}?${query}` : base
  }

  /** Never use the plain-raster `time.urlTemplate` mechanism */
  isTemporalUrl () {
    return false
  }
}

/**
 * @param {string[]} colors - spread evenly from left to right
 * @param {number} [opacity]
 * @returns {string} an SVG color bar
 */
let gradientCount = 0

function gradientSvg (colors, opacity = 1) {
  const id = `field-legend-gradient-${++gradientCount}`
  const stops = colors.map((color, i) => `<stop offset="${colors.length > 1 ? (i / (colors.length - 1)).toFixed(4) : 0}" stop-color="${color}"/>`).join('')
  return '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="12" viewBox="0 0 200 12" preserveAspectRatio="none">' +
    `<defs><linearGradient id="${id}">${stops}</linearGradient></defs>` +
    `<rect width="200" height="12" fill="url(#${id})" fill-opacity="${opacity ?? 1}"/></svg>`
}
