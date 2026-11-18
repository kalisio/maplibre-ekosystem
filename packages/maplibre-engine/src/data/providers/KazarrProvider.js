/**
 * @file KazarrProvider.js
 * @description Provider for multi-dimensional grid data served by a remote
 * Kazarr HTTP API ("Kazarr" = Kalisio + Zarr — Zarr being the N-dimensional,
 * cloud-native storage format the API serves from server-side).
 *
 * All Zarr decoding happens server-side: this provider only builds query
 * parameters/request bodies from its `options` (level, lat/lon, time(s),
 * interpolation, mesh settings, probe points...) and calls one of the API's
 * JSON endpoints (`/extract`, `/probe`, `/probes`, `/metadata`, `/select`),
 * returning the already-parsed JSON response — not a raw Zarr `ArrayBuffer`.
 * `get()`'s response shape is the `format` its caller asks for:
 * `'geojson'` (default — the dataset of a `'vector'` layer), `'raw'` (a flat
 * gridded response, see `GriddedFieldProtocol.js`'s file header for the exact
 * shape) or `'mesh'` (`{ vertices, indices, values }`, see
 * `GriddedFieldMeshLayer.js` / `GriddedFieldTiledMeshLayer.js`).
 *
 * The layer definition gives the dataset url (`source.url`, `kazarr://`
 * scheme) and the default query options (`source.options`: variable, level,
 * bbox...), overridden per request.
 */

import { normalizeUnit } from '../units.js'
import { resolveValueTransform, transformValues } from '../transform.js'
import { attributesDomain, missingValueOf } from '../fieldDomain.js'

export class KazarrProvider {
  /**
   * The provider applies the application's `transformValues` itself (it knows
   * the units of the variables): `Layer` doesn't transform its data again.
   * @type {boolean}
   */
  transformsValues = true

  /**
   * Kazarr data depends on the requested time: a temporal `'vector'` layer
   * backed by this provider reloads its data on each time change (`'reload'`
   * strategy, see the `'vector'` type in `../../layers/corePlugin.js`).
   * @type {boolean}
   */
  timeDependent = true

  _layerDefinition

  /**
   * Base URL of the dataset
   * @type {string}
   */
  _baseUrl

  /**
   * Cache of previously fetched metadata, keyed by store URL.
   */
  _metadataCache = null

  /** @type {Promise<Object> | null} metadata request in progress, shared by its concurrent callers */
  _metadataRequest = null

  /**
   * Parameters for the request
   */
  _parameters = {}

  /**
   * Body for the request (for POST requests)
   * @type {Object}
   */
  _body = {}

  /**
   * Connection used for every request (credentials), `null` for plain `fetch()`.
   * @type {{ fetch: typeof fetch } | null}
   */
  _client = null

  /**
   * @param {Object} definition - normalized layer definition; `source.url` must use
   *   the `kazarr://` protocol (rewritten to `http://` for `localhost`,
   *   `https://` otherwise), `source.options` gives the default query options
   * @param {{ client?: { fetch: typeof fetch } | null, transformValues?: import('../transform.js').ValueTransformFactory }} [options] -
   *   `client`: the connection (`HttpClient`) authenticating the requests; `transformValues`:
   *   the transformation of the values by the application (see `../transform.js`), applied
   *   to every response with the units of the metadata
   */
  constructor (definition, { client = null, transformValues = null } = {}) {
    this._layerDefinition = definition
    this._client = client
    this._transformValues = transformValues
    const url = definition.source.url
    const protocol = url.includes('localhost') ? 'http://' : 'https://'
    this._baseUrl = url.replace(/^kazarr:\/\//, protocol)
    if (this._baseUrl.endsWith('/')) {
      this._baseUrl = this._baseUrl.slice(0, -1)
    }
  }

  /** @returns {Object} default query options of the layer (`source.options`) */
  get _defaults () {
    return this._layerDefinition.source?.options ?? {}
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  /**
   * Fetches data for the given options (merged with the `source.options`
   * defaults), called by `Layer.loadData()` (or directly by the gridded-field renderers).
   * @param {Object} [options] - see the option shapes documented inline in `_parseOptions()`,
   *   plus `format`: `'geojson'` (default) | `'raw'` | `'mesh'`
   * @param {{ signal?: AbortSignal }} [requestOptions] - `signal`, if given, is
   * forwarded to the underlying `fetch()` so an in-flight request can be
   * cancelled (used by `GriddedFieldProtocol.js` to drop tiles MapLibre no
   * longer needs, e.g. panned/zoomed away from before the response arrives).
   * @returns {Promise<Object>} the parsed JSON response (GeoJSON or mesh data, per `_parameters.format`)
   * @throws {KazarrError} if the API responds with a structured error, or a generic `Error` if the response can't be parsed
   * @throws {DOMException} `AbortError`, if `requestOptions.signal` is aborted before the response arrives
   */
  async get (options = null, requestOptions = {}) {
    const { format = 'geojson', ...query } = { ...this._defaults, ...options }
    this._parseOptions(query)

    return await this._fetch(format, requestOptions.signal)
  }

  /**
   * Values of the dataset at one geographic position (`/probe` endpoint),
   * with the layer's `source.options` defaults (variable, level...)
   * overridden by `options`. Uses its own request state: the layer's data
   * requests (`get()`, which accumulate parameters) are not affected.
   * @param {{ longitude: number, latitude: number, time?: Date, level?: number, variable?: string, variables?: string[] }} options
   * @param {{ signal?: AbortSignal }} [requestOptions] - `signal` cancels the request
   * @returns {Promise<{ time: string | null, values: { name: string, value: *, label?: string, units?: string }[], response: Object }>}
   *   one entry per probed variable (the value at the first returned time), plus the raw response
   * @throws {KazarrError} if the API responds with a structured error
   */
  async probe (options, requestOptions = {}) {
    const { longitude, latitude, ...probeOptions } = options ?? {}
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
      throw new Error('[KazarrProvider] probe() requires numeric "longitude" and "latitude".')
    }
    // Only keep the defaults that make sense for a single point (not a bbox)
    const { latitude: _lat, longitude: _lon, points: _points, times: _times, format: _format, ...defaults } = this._defaults
    // Shares the metadata and the transformations: the values are transformed the same way
    const request = new KazarrProvider(this._layerDefinition, { client: this._client, transformValues: this._transformValues })
    request._metadataCache = this._metadataCache
    request._descriptions = this._descriptions
    // The coordinates are set directly: `_parseOptions()` treats 0 as missing
    // (and then skips the remaining options)
    const { format: _probeFormat, ...probeQuery } = probeOptions
    request._parseOptions({ ...defaults, ...probeQuery })
    request._parameters.lat = latitude
    request._parameters.lon = longitude
    request._parameters.format = 'geojson'
    const response = await request._request('probe', requestOptions.signal)
    return { ...KazarrProvider.parseProbeResponse(response), response }
  }

  /**
   * Normalizes a `/probe` GeoJSON response: the properties of its first
   * feature, described by `response.properties.variables`.
   * @param {Object} response
   * @returns {{ time: string | null, values: { name: string, value: *, label?: string, units?: string }[] }}
   */
  static parseProbeResponse (response) {
    const feature = response?.features?.[0] ?? (response?.type === 'Feature' ? response : null)
    const properties = feature?.properties ?? {}
    const descriptions = response?.properties?.variables ?? {}
    const time = response?.properties?.times?.[0] ?? null
    const names = Object.keys(descriptions).length > 0
      ? Object.keys(descriptions)
      : Object.keys(properties).filter(name => name !== 'id')
    const values = names
      .filter(name => properties[name] !== undefined)
      .map(name => {
        const raw = properties[name]
        const entry = { name, value: Array.isArray(raw) ? raw[0] : raw }
        if (descriptions[name]?.long_name) entry.label = descriptions[name].long_name
        // `units`: the symbol to display, `unitsCode`: the unit code (of the transformed values)
        if (descriptions[name]?.units) {
          const units = descriptions[name].units_symbol !== undefined
            ? { code: descriptions[name].units, symbol: descriptions[name].units_symbol }
            : normalizeUnit(descriptions[name].units)
          if (units) {
            entry.units = units.symbol
            entry.unitsCode = units.code
          }
        }
        return entry
      })
    return { time, values }
  }

  /**
   * @returns {Promise<{ variables: string[], coordinates: Object }>}
   */
  async getVariablesAndCoordinates () {
    return {
      variables: await this.getVariables(),
      coordinates: await this.getCoordinates()
    }
  }

  /**
   * @returns {Promise<string[]>} names of the data variables, fetching/caching metadata first if needed
   */
  async getVariables () {
    if (!this._metadataCache) {
      await this._fetchMetadata()
    }
    const variables = this._metadataCache?.variables
    if (Array.isArray(variables)) return variables.map(variable => typeof variable === 'string' ? variable : variable?.name).filter(Boolean)
    return variables && typeof variables === 'object' ? Object.keys(variables) : []
  }

  /**
   * @returns {Promise<[[number, number], [number, number]] | null>} extent of the dataset
   *   (`bounding_box` of the metadata), `null` if unknown
   */
  async getBoundingBox () {
    if (!this._metadataCache) await this._fetchMetadata()
    const { lon, lat } = this._metadataCache?.bounding_box ?? {}
    const values = [lon?.min, lat?.min, lon?.max, lat?.max]
    if (!values.every(Number.isFinite)) return null
    return [[lon.min, lat.min], [lon.max, lat.max]]
  }

  /**
   * @returns {Promise<{ min: Date, max: Date } | null>} time extent of the dataset
   *   (`time_bounds` of the metadata), `null` if unknown
   */
  async getTimeBounds () {
    if (!this._metadataCache) await this._fetchMetadata()
    const { min, max } = this._metadataCache?.time_bounds ?? {}
    // Nanosecond ISO strings, without time zone: UTC, to the millisecond
    const toDate = (value) => typeof value === 'string' ? new Date(value.replace(/(\.\d{3})\d*/, '$1').replace(/(Z|[+-]\d\d:?\d\d)?$/, (zone) => zone || 'Z')) : null
    const bounds = { min: toDate(min), max: toDate(max) }
    return bounds.min && bounds.max && !Number.isNaN(bounds.min.getTime()) && !Number.isNaN(bounds.max.getTime()) ? bounds : null
  }

  /**
   * @returns {Promise<Object>} available coordinate dimensions and their metadata, fetching/caching metadata first if needed
   */
  async getCoordinates () {
    if (!this._metadataCache) {
      await this._fetchMetadata()
    }
    return this._metadataCache?.coordinates || {}
  }

  /**
   * @param {string} coordinateName
   * @returns {Promise<{ values: Array, metadata: Object }>}
   */
  async getCoordinate (coordinateName) {
    return {
      values: (await this._fetchRaw(coordinateName)).data,
      metadata: (await this.getCoordinates())[coordinateName] || {}
    }
  }

  /**
   * Attributes the dataset declares for a variable (`units`, `long_name`,
   * `valid_min`/`valid_max`...), read from the metadata.
   * The metadata gives `variables: { [name]: { dimensions, shape, attributes } }`
   * (other shapes are tolerated: an array of `{ name, attributes }`, `data_vars`).
   * @param {string} name
   * @returns {Promise<Object>} `{}` if none
   */
  async getVariableAttributes (name) {
    if (!this._metadataCache) await this._fetchMetadata()
    const metadata = this._metadataCache ?? {}
    const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
    const { variables, attributes, data_vars: dataVars } = metadata
    let found
    if (Array.isArray(variables)) {
      const entry = variables.find(variable => isObject(variable) && variable.name === name)
      found = entry && (entry.attributes ?? entry.attrs ?? entry)
    } else if (isObject(variables)) {
      found = variables[name]
    }
    found ??= attributes?.[name] ?? dataVars?.[name]?.attrs ?? dataVars?.[name]
    return isObject(found) ? (found.attributes ?? found.attrs ?? found) : {}
  }

  /**
   * A variable as the layer displays it: its description, its unit (after the
   * application's `transformValues`, see `../transform.js`), its missing value
   * and declared range (transformed).
   * @param {string} name
   * @returns {Promise<{ name: string, description?: string, units: { code: string, symbol: string } | null,
   *   sourceUnits: { code: string, symbol: string } | null, transform: ((value: number) => number) | null,
   *   missingValue?: number, domain: [number, number] | null }>}
   */
  describeVariable (name) {
    this._descriptions ??= new Map()
    if (!this._descriptions.has(name)) {
      // Without metadata, the variable is described without its unit
      const attributes = this.getVariableAttributes(name).catch(() => ({}))
      this._descriptions.set(name, attributes.then(attributes => {
        const sourceUnits = normalizeUnit(attributes.units)
        const { transform, units } = resolveValueTransform(this._transformValues, {
          layerId: this._layerDefinition.id,
          definition: this._layerDefinition,
          variable: name,
          units: sourceUnits
        })
        const domain = attributesDomain(attributes)
        return {
          name,
          description: attributes.long_name,
          units,
          sourceUnits,
          transform,
          missingValue: missingValueOf(attributes),
          domain: domain && transform ? domain.map(transform).sort((a, b) => a - b) : domain
        }
      }))
    }
    return this._descriptions.get(name)
  }

  /**
   * Clears the request parameters/body accumulated by `_parseOptions()`
   * across prior `get()` calls, so the next `get()` starts from a clean slate.
   */
  reset () {
    this._parameters = {}
    this._body = {}
  }

  // ── Private Methods ────────────────────────────────────────────────────────

  /**
   * Requests the accumulated query in the given response format.
   *
   * @param {'geojson' | 'raw' | 'mesh'} format - GeoJSON features, a flat gridded
   *   response (see GriddedFieldProtocol.js's file header) or a mesh
   *   `{ vertices, indices, values }` already triangulated server-side
   * @param {AbortSignal} [signal] forwarded to `fetch()`, if given
   * @returns {Promise<Object>} the parsed JSON response
   * @throws {Error} if the store is inaccessible or the format is invalid
   */
  async _fetch (format, signal) {
    if (!['geojson', 'raw', 'mesh'].includes(format)) {
      throw new Error(`[KazarrProvider] Unsupported response format "${format}", use 'geojson', 'raw' or 'mesh'.`)
    }
    this._parameters.format = format

    let endpoint = 'extract'
    if (this._body?.type === 'FeatureCollection') endpoint = 'probes'
    else if (this._parameters.lat !== undefined && this._parameters.lon !== undefined) endpoint = 'probe'

    return this._request(endpoint, signal)
  }

  /**
   * Sends the request accumulated in `_parameters`/`_body` to an endpoint.
   * @param {'extract' | 'probe' | 'probes'} endpoint
   * @param {AbortSignal} [signal]
   * @returns {Promise<Object>} the parsed JSON response
   * @throws {KazarrError} if the API responds with a structured error
   */
  async _request (endpoint, signal) {
    const params = new URLSearchParams(this._parameters).toString()
    const options = { method: endpoint === 'probes' ? 'POST' : 'GET', signal }
    if (endpoint === 'probes') {
      options.body = JSON.stringify(this._body)
      options.headers = { 'Content-Type': 'application/json' }
    }

    const fullUrl = `${this._baseUrl}/${endpoint}?${params}`

    const response = await this._http(fullUrl, options)
    try {
      const json = await response.json()
      if (!response.ok) {
        throw new KazarrError(json)
      }
      return await this._transformResponse(json)
    } catch (e) {
      if (e instanceof KazarrError) {
        throw e
      } else {
        throw new Error(`[KazarrProvider] Cannot parse response from kazarr at ${fullUrl}: ${e.message}`)
      }
    }
  }

  /**
   * Transforms the values of a response with the application's
   * `transformValues` (see `describeVariable()`); missing values become `null`.
   * @param {Object} json - response, in the requested `format`
   * @returns {Promise<Object>} the response, transformed in place
   */
  async _transformResponse (json) {
    if (!this._transformValues || !json || typeof json !== 'object') return json
    try {
      if (!this._metadataCache) await this._fetchMetadata()
    } catch (error) {
      // Without metadata, the variables are transformed without their units
      if (!this._metadataWarned) console.warn('[KazarrProvider] No metadata, the units of the variables are unknown:', error.message)
      this._metadataWarned = true
    }
    const format = this._parameters.format
    if (format === 'raw' && json.values && typeof json.values === 'object' && !Array.isArray(json.values)) {
      const names = Object.keys(json.values)
      const variables = await Promise.all(names.map(name => this.describeVariable(name)))
      names.forEach((name, index) => {
        const { transform, missingValue } = variables[index]
        if (transform) json.values[name] = transformValues(json.values[name], transform, missingValue)
      })
    } else if (format === 'mesh' && Array.isArray(json.values)) {
      const variable = this._parameters.variable && await this.describeVariable(this._parameters.variable)
      if (variable?.transform) json.values = transformValues(json.values, variable.transform, variable.missingValue)
    } else if (format === 'geojson') {
      const features = Array.isArray(json.features) ? json.features : json.type === 'Feature' ? [json] : []
      const descriptions = json.properties?.variables ?? {}
      const known = Object.keys(this._metadataCache?.variables ?? {})
      const names = [...new Set([...Object.keys(descriptions), ...known.filter(name => features.some(f => f.properties?.[name] !== undefined))])]
      const variables = await Promise.all(names.map(name => this.describeVariable(name)))
      names.forEach((name, index) => {
        const { transform, missingValue, units } = variables[index]
        if (!transform) return
        for (const feature of features) {
          if (feature.properties?.[name] !== undefined) feature.properties[name] = transformValues(feature.properties[name], transform, missingValue)
        }
        if (descriptions[name]) {
          descriptions[name] = { ...descriptions[name], units: units?.code, units_symbol: units?.symbol, source_units: descriptions[name].units }
        }
      })
    }
    return json
  }

  /**
   * `fetch()` through the connection, if any.
   * @param {string} url
   * @param {RequestInit} [init]
   * @returns {Promise<Response>}
   */
  _http (url, init) {
    return this._client ? this._client.fetch(url, init) : fetch(url, init)
  }

  /**
   * Fetches and caches the dataset metadata from the /metadata endpoint.
   *
   * @returns {Promise<Object>} Parsed store metadata
   */
  _fetchMetadata () {
    // One request for the concurrent callers
    this._metadataRequest ??= this._requestMetadata().finally(() => { this._metadataRequest = null })
    return this._metadataRequest
  }

  /** @returns {Promise<Object>} the metadata, requested */
  async _requestMetadata () {
    const metadataUrl = `${this._baseUrl}/metadata`

    const response = await this._http(metadataUrl)
    if (!response.ok) {
      throw new Error(`[KazarrProvider] Cannot fetch Zarr metadata at ${metadataUrl}: ${response.statusText}`)
    }

    const rawMetadata = await response.json()
    this._metadataCache = rawMetadata // cache for future use
    return rawMetadata
  }

  /**
   * Fetches the raw values of one variable/coordinate from the `/select` endpoint.
   * @param {string} targetVariable
   * @returns {Promise<{ data: Array }>}
   * @throws {Error} if the request fails
   */
  async _fetchRaw (targetVariable) {
    const targetUrl = `${this._baseUrl}/select?variable=${targetVariable}`
    const response = await this._http(targetUrl)
    if (!response.ok) {
      throw new Error(`[KazarrProvider] Cannot fetch Zarr raw data at ${targetUrl}: ${response.statusText}`)
    }

    return await response.json()
  }

  /**
   * Translates the business `options` object into `_parameters` (query
   * string) and `_body` (POST body, for probe requests), used by `_fetch()`.
   * Accepted option shapes are documented inline below (`level`, `latitude`/
   * `longitude`, `time`/`times`, `variable`/`variables`, `interpolation`,
   * `mesh`, `additional`, `is3D`, `points`).
   * @param {Object} options
   */
  _parseOptions (options) {
    // level => float | { min: float, max: float }
    // latitude => float | { min: float, max: float }
    // longitude => float | { min: float, max: float }
    // time => Date | { start: Date, end: Date }
    // times => Date[] | [{ start: Date, end: Date }]
    // variable => string
    // variables => string[]
    // interpolation => { variables: { method: 'nearest', list: [], options: {} }, spatial: { method: 'nearest', options: {} } }
    // mesh => { tileSize: number, dataMapping: 'vertices' | 'cells' }
    // additional => { [key: string]: any | { value: any, isDimension: boolean } }
    // is3D => boolean
    // points => GeoJSON FeatureCollection or array of { latitude, longitude, level? }

    if (!options) return

    if (options.variable) {
      this._parameters.variable = options.variable
    }
    if (options.variables) {
      if (Array.isArray(options.variables)) {
        this._parameters.variables = options.variables
      } else {
        console.warn('[KazarrProvider] "variables" option must be an array of strings.')
      }
    }

    if (options.latitude) {
      if (!Number.isNaN(Number.parseFloat(options.latitude))) {
        this._parameters.lat = Number.parseFloat(options.latitude)
      } else if (typeof options.latitude === 'object') {
        if (!Number.isNaN(Number.parseFloat(options.latitude.min))) {
          this._parameters.lat_min = Number.parseFloat(options.latitude.min)
        }
        if (!Number.isNaN(Number.parseFloat(options.latitude.max))) {
          this._parameters.lat_max = Number.parseFloat(options.latitude.max)
        }
      }
    }
    if (options.longitude) {
      if (!Number.isNaN(Number.parseFloat(options.longitude))) {
        this._parameters.lon = Number.parseFloat(options.longitude)
      } else if (typeof options.longitude === 'object') {
        if (!Number.isNaN(Number.parseFloat(options.longitude.min))) {
          this._parameters.lon_min = Number.parseFloat(options.longitude.min)
        }
        if (!Number.isNaN(Number.parseFloat(options.longitude.max))) {
          this._parameters.lon_max = Number.parseFloat(options.longitude.max)
        }
      }
    }
    if (options.level) {
      if (!Number.isNaN(Number.parseFloat(options.level))) {
        this._parameters.level = Number.parseFloat(options.level)
      } else if (typeof options.level === 'object') {
        if (!Number.isNaN(Number.parseFloat(options.level.min))) {
          this._parameters.level_min = Number.parseFloat(options.level.min)
        }
        if (!Number.isNaN(Number.parseFloat(options.level.max))) {
          this._parameters.level_max = Number.parseFloat(options.level.max)
        }
      }
    }

    if ((options.latitude && !options.longitude) || (!options.latitude && options.longitude)) {
      console.warn('[KazarrProvider] Both latitude and longitude must be provided together for spatial filtering.')
      return
    }

    const isProbe = options.points || (options.latitude && options.longitude)

    if (options.time) {
      if (isProbe && options.times) {
        // Can't have both a single time and multiple times for a probe request
        delete this._parameters.time
      } else if (options.time instanceof Date) {
        this._parameters.time = options.time.toISOString()
      } else if (typeof options.time === 'object' && options.time.start && options.time.end) {
        this._parameters.time = `${options.time.start.toISOString()}/${options.time.end.toISOString()}`
      } else {
        console.warn('[KazarrProvider] Time option must be a Date object or an object with start and end Dates.')
      }
    }
    if (options.times) {
      const times = []
      for (const t of options.times) {
        if (t instanceof Date) {
          times.push(t.toISOString())
        } else if (typeof t === 'object' && t.start && t.end) {
          times.push(`${t.start.toISOString()}/${t.end.toISOString()}`)
        } else {
          console.warn('[KazarrProvider] Each entry in times must be a Date or an object with start and end Dates.')
        }
      }

      if (this._body?.type === 'FeatureCollection') {
        this._body.times = times
      } else {
        this._body = { type: 'FeatureCollection', features: [], times }
      }
    }

    if (options.interpolation) {
      if (typeof options.interpolation === 'object') {
        if (options.interpolation.variables?.method) {
          this._parameters.interp_vars_method = options.interpolation.variables.method
        }
        if (options.interpolation.variables?.list) {
          this._parameters.interp_vars = options.interpolation.variables.list
        }
        if (options.interpolation.variables?.options) {
          this._parameters.interp_vars_params = options.interpolation.variables.options
        }

        if (options.interpolation.spatial?.method) {
          this._parameters.interp_spatial_method = options.interpolation.spatial.method
        }
        if (options.interpolation.spatial?.options) {
          this._parameters.interp_spatial_params = options.interpolation.spatial.options
        }
      } else {
        console.warn('[KazarrProvider] Interpolation option must be an object with variables and/or spatial properties.')
      }
    }

    if (options.mesh) {
      if (typeof options.mesh === 'object') {
        if (options.mesh.tileSize && !Number.isNaN(Number.parseInt(options.mesh.tileSize))) {
          this._parameters.mesh_tile_size = Number.parseInt(options.mesh.tileSize)
        }
        if (options.mesh.dataMapping && ['vertices', 'cells'].includes(options.mesh.dataMapping)) {
          this._parameters.mesh_data_mapping = options.mesh.dataMapping
        }
      } else {
        console.warn('[KazarrProvider] Mesh option must be an object with tileSize and dataMapping properties.')
      }
    }

    if (options.additional) {
      if (typeof options.additional === 'object') {
        Object.assign(this._parameters, options.additional)
      } else {
        console.warn('[KazarrProvider] Additional option must be an object with key-value pairs.')
      }
    }

    if (options.is3D !== undefined) {
      this._parameters.is3D = Boolean(options.is3D)
    }

    if (options.points) {
      if (Array.isArray(options.points)) {
        const features = options.points.map((pt) => {
          if (typeof pt === 'object' && pt.latitude !== undefined && pt.longitude !== undefined) {
            const coords = [pt.longitude, pt.latitude]
            if (pt.level !== undefined) {
              coords.push(pt.level)
            }
            return {
              type: 'Feature',
              geometry: {
                type: 'Point',
                coordinates: coords
              },
              properties: {}
            }
          }

          return null
        })

        if (this._body?.type === 'FeatureCollection') {
          this._body.features = features
        } else {
          this._body = { type: 'FeatureCollection', features }
        }
      } else if (typeof options.points === 'object' && options.points.type === 'FeatureCollection') {
        if (this._body?.type === 'FeatureCollection') {
          this._body.features = options.points.features
        } else {
          this._body = { type: 'FeatureCollection', features: options.points.features }
        }
      } else {
        console.warn('[KazarrProvider] Points option must be an array of coordinates or a GeoJSON FeatureCollection.')
      }
    }
  }

  /**
   * Expands a probe-response `FeatureCollection` whose features carry
   * per-time arrays (`geojson.times` plus matching array-valued properties)
   * into one feature per `(original feature, time)` pair, each with a scalar
   * `time` property and scalar values for the expanded properties.
   * @param {Object} geojson - a `FeatureCollection` with a top-level `times` array
   * @param {string[]} [properties] - property names to expand; all matching array-valued properties if omitted
   * @returns {Object} a new `FeatureCollection`, or the input unchanged if it isn't a valid `FeatureCollection` with `times`
   */
  _toOneTimePerFeature (geojson, properties = null) {
    if (geojson?.type !== 'FeatureCollection') {
      console.warn('[KazarrProvider] Input must be a GeoJSON FeatureCollection.')
      return geojson
    }

    if (!geojson.times || !Array.isArray(geojson.times)) {
      console.warn('[KazarrProvider] FeatureCollection must have a "times" array.')
      return geojson
    }

    const features = []
    for (const feature of geojson.features) {
      if (!feature.properties) continue

      const targetProperties = []
      for (const property in feature.properties) {
        const isValidArray = Array.isArray(feature.properties[property]) && feature.properties[property].length === geojson.times.length
        const isInTargetProperties = !properties || properties.includes(property)
        if (isValidArray && isInTargetProperties) {
          targetProperties.push(property)
        }
      }

      for (let i = 0; i < geojson.times.length; i++) {
        const newFeature = { ...feature }
        newFeature.properties.time = geojson.times[i]
        for (const targetProperty of targetProperties) {
          newFeature.properties[targetProperty] = feature.properties[targetProperty][i]
        }
        features.push(newFeature)
      }
    }
    return {
      type: 'FeatureCollection',
      features
    }
  }
}

/**
 * Structured error thrown when the Kazarr API responds with a non-OK status
 * and a `{ detail: { message, error_code, payload } }` JSON body.
 */
class KazarrError extends Error {
  /**
   * @param {{ detail: { message: string, error_code: string, payload?: * } }} response - parsed JSON error response
   */
  constructor (response) {
    // Unexpected error bodies (e.g. from a proxy) must still give a KazarrError
    const detail = response?.detail ?? {}
    super(detail.message ?? response?.message ?? 'Kazarr request failed')
    this.name = 'KazarrError'
    this.type = detail.error_code
    this.payload = detail.payload
  }
}
