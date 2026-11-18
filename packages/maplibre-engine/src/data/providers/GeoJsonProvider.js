/**
 * @file GeoJsonProvider.js
 * @description Provider of a GeoJSON file downloaded from `source.url`
 * (`source.format: 'geojson'`, inferred from a `.geojson`/`.json` url), or
 * given as text in `source.data`. An inline GeoJSON object needs no provider.
 */
export class GeoJsonProvider {
  /** @type {Object} */
  _definition

  /** @type {{ fetch: typeof fetch } | null} connection authenticating the download */
  _client = null

  /**
   * @param {Object} definition - normalized layer definition
   * @param {{ client?: { fetch: typeof fetch } | null }} [options]
   */
  constructor (definition, { client = null } = {}) {
    this._definition = definition
    this._client = client
  }

  /**
   * @param {Object} [options] - unused: the file doesn't depend on the time
   * @param {{ signal?: AbortSignal }} [requestOptions]
   * @returns {Promise<Object>} the GeoJSON
   */
  async get (options = {}, { signal } = {}) {
    const { data, url } = this._definition.source
    if (typeof data === 'string') return JSON.parse(data)
    const init = { headers: { Accept: 'application/geo+json, application/json' }, signal }
    const response = await (this._client ? this._client.fetch(url, init) : fetch(url, init))
    if (!response.ok) {
      throw new Error(`[GeoJsonProvider] Cannot fetch GeoJSON at ${url}: ${response.status} ${response.statusText}`)
    }
    return response.json()
  }
}
