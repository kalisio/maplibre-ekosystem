/**
 * @file ConnectionRegistry.js
 * @description Named `HttpClient`s of an engine, and which one a layer or a
 * request uses.
 *
 * Layer definitions stay serializable: they reference a connection by name
 * (`definition.connection`), never hold credentials. Without a name, the
 * connection whose origins match the layer url is used, else an anonymous
 * connection (no credentials) for the requests to have the same retries.
 */
import { HttpClient } from './HttpClient.js'

/**
 * @param {string} url
 * @returns {string | null} an http(s) URL for `url`: custom schemes
 *   (`kazarr://`, `kml://`...) are mapped the way the providers do (`http`
 *   for `localhost`, `https` otherwise); `null` if `url` can't be parsed
 */
export function toHttpUrl (url) {
  if (!url) return null
  const match = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(String(url))
  if (!match) return null
  const [, scheme, rest] = match
  if (/^https?$/i.test(scheme)) return String(url)
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(rest)
  return `${isLocal ? 'http' : 'https'}://${rest}`
}

export class ConnectionRegistry {
  /** @type {Map<string, import('./HttpClient.js').HttpClient>} */
  _clients = new Map()

  /** @type {Set<(event: { connection: string, url: string, status: number }) => void>} */
  _unauthorizedListeners = new Set()

  /** @type {Map<string, () => void>} */
  _unsubscribes = new Map()

  /** @type {import('./HttpClient.js').RequestOptions | undefined} */
  _requestDefaults

  /** @type {HttpClient} the connection of the requests without a connection of their own */
  _anonymous

  /**
   * @param {Object<string, import('./HttpClient.js').HttpClient>} [clients]
   * @param {{ request?: import('./HttpClient.js').RequestOptions }} [options] - `request`: the
   *   default request options of every connection (retries, timeout)
   */
  constructor (clients = {}, { request } = {}) {
    this._requestDefaults = request
    this._anonymous = new HttpClient()
    if (request) this._anonymous.setRequestDefaults(request)
    for (const [name, client] of Object.entries(clients)) this.register(name, client)
  }

  /**
   * @returns {import('./HttpClient.js').HttpClient} the connection without credentials,
   *   for the requests no connection applies to
   */
  get anonymous () {
    return this._anonymous
  }

  /**
   * Registers (or replaces) a named connection.
   * @param {string} name
   * @param {import('./HttpClient.js').HttpClient} client
   */
  register (name, client) {
    if (!name) throw new Error('[ConnectionRegistry] A connection must have a name.')
    if (typeof client?.fetch !== 'function') {
      throw new Error(`[ConnectionRegistry] Connection "${name}" must be an HttpClient (an object with a fetch() method).`)
    }
    this._unsubscribes.get(name)?.()
    this._clients.set(name, client)
    if (this._requestDefaults) client.setRequestDefaults?.(this._requestDefaults)
    const off = client.on?.('unauthorized', ({ url, status }) => {
      for (const listener of this._unauthorizedListeners) listener({ connection: name, url, status })
    })
    if (off) this._unsubscribes.set(name, off)
  }

  /** @param {string} name */
  get (name) {
    return this._clients.get(name)
  }

  /** @returns {string[]} */
  names () {
    return Array.from(this._clients.keys())
  }

  /**
   * The connection used by a layer: the one named by `definition.connection`,
   * else the first one whose origins match `definition.url`, else `null`.
   * @param {Object} definition
   * @returns {import('./HttpClient.js').HttpClient | null}
   * @throws {Error} if `definition.connection` names an unknown connection
   */
  resolve (definition) {
    if (definition?.connection) {
      const client = this._clients.get(definition.connection)
      if (!client) {
        throw new Error(`[ConnectionRegistry] Unknown connection "${definition.connection}" (layer "${definition.id}"). Known connections: ${this.names().join(', ') || 'none'}.`)
      }
      return client
    }
    return this.findByUrl(definition?.url)
  }

  /**
   * @param {string} url
   * @returns {import('./HttpClient.js').HttpClient | null} the first restricted
   *   connection whose origins match `url`
   */
  findByUrl (url) {
    const httpUrl = toHttpUrl(url)
    if (!httpUrl) return null
    for (const client of this._clients.values()) {
      if (client.isRestricted?.() && client.matches(httpUrl)) return client
    }
    return null
  }

  /**
   * Request parameters for MapLibre's `transformRequest` (tiles, sprites,
   * GeoJSON urls...): the credentials of the restricted connection matching
   * `url`, `undefined` if none.
   * @param {string} url
   * @returns {{ url: string, headers?: Object, credentials?: string } | undefined}
   */
  transformRequest (url) {
    for (const client of this._clients.values()) {
      if (!client.isRestricted?.() || !client.matches(url)) continue
      return client.authorizeSync(url) ?? undefined
    }
    return undefined
  }

  /**
   * Resolves the credentials of every connection (see `HttpClient.prepare()`).
   * A failing connection is logged, not thrown: the others stay usable.
   * @returns {Promise<void>}
   */
  async prepare () {
    await Promise.all(Array.from(this._clients.entries(), async ([name, client]) => {
      try {
        await client.prepare?.()
      } catch (error) {
        console.error(`[ConnectionRegistry] Cannot prepare the credentials of connection "${name}":`, error)
      }
    }))
  }

  /**
   * @param {(event: { connection: string, url: string, status: number }) => void} listener
   * @returns {() => void} unsubscribe function
   */
  onUnauthorized (listener) {
    this._unauthorizedListeners.add(listener)
    return () => this._unauthorizedListeners.delete(listener)
  }

  /**
   * Unsubscribes from every connection (the connections themselves belong to the application).
   */
  destroy () {
    for (const off of this._unsubscribes.values()) off()
    this._unsubscribes.clear()
    this._unauthorizedListeners.clear()
    this._clients.clear()
  }
}
