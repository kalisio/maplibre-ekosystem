/**
 * @file HttpClient.js
 * @description Authenticated access to one remote service, shared by every
 * layer (provider, MapLibre source, deck.gl loader) fetching data from it.
 *
 * `HttpClient` only knows how to authenticate requests: obtaining and
 * refreshing credentials (login form, OAuth flow, token storage) is the
 * application's job, which hands the client getter functions (see `./auth.js`).
 *
 * The requests go through a requester of `@kalisio/common-core`: a request
 * failing on a network error, a timeout or a 408/429/5xx response is sent
 * again (idempotent methods only: GET, HEAD, OPTIONS, PUT, DELETE), after an
 * increasing delay or the server's `Retry-After`, until the `signal` of the
 * request aborts it. The engine gives every connection its defaults
 * (`request` option of `MapEngine`), a connection can override them.
 *
 * @example
 * const kazarr = new HttpClient({
 *   origins: ['https://kazarr.kalisio.com'],
 *   auth: auth.bearer(() => api.getAccessToken()),
 *   onUnauthorized: () => api.reauthenticate(), // then the request is retried once
 *   request: { retries: 1, timeout: 30000 }
 * })
 */
import { createRequester } from '@kalisio/common-core/runtime'

/**
 * Options of the requests, those of `createRequester()` of `@kalisio/common-core`.
 * @typedef {Object} RequestOptions
 * @property {number} [retries] - attempts after the first one (0: none)
 * @property {number | ((attempt: number) => number)} [retryDelay] - delay before an attempt, in ms
 *   (default: exponential, from 1 s, with jitter)
 * @property {number} [maxRetryAfter] - longest `Retry-After` waited for, in ms (longer: no retry)
 * @property {number | ((attempt: number) => number)} [timeout] - of each attempt, in ms (default: none)
 * @property {(context: Object) => boolean} [shouldRetry] - whether to retry a failed attempt
 *   (`{ error?, response?, method, headers, attempt }`)
 */

/** Default request options of a connection, unless the engine gives others */
export const DEFAULT_REQUEST_OPTIONS = Object.freeze({ retries: 2 })

const REQUEST_OPTIONS = ['retries', 'retryDelay', 'maxRetryAfter', 'timeout', 'shouldRetry']

/** @returns {RequestOptions} the request options in `options`, without the undefined ones */
const pickRequestOptions = (options = {}) => Object.fromEntries(
  REQUEST_OPTIONS.filter(name => options[name] !== undefined).map(name => [name, options[name]])
)

/**
 * @typedef {string | RegExp | ((url: string) => boolean)} OriginMatcher
 *   `'https://host'` matches that origin, `'https://host/path/'` that URL
 *   prefix, a `RegExp` or a function the full URL
 */

/**
 * @param {OriginMatcher} matcher
 * @returns {(href: string) => boolean}
 */
function toMatcher (matcher) {
  if (typeof matcher === 'function') return matcher
  if (matcher instanceof RegExp) return href => matcher.test(href)
  const reference = new URL(matcher)
  if (reference.pathname === '/' && !reference.search) {
    return href => {
      try {
        return new URL(href).origin === reference.origin
      } catch {
        return false
      }
    }
  }
  return href => href.startsWith(reference.href)
}

/**
 * @param {string | URL} url
 * @returns {string} absolute URL (relative URLs are resolved against the page)
 */
function toAbsolute (url) {
  try {
    return new URL(String(url), globalThis.location?.href).href
  } catch {
    return String(url)
  }
}

export class HttpClient {
  /** @type {((href: string) => boolean)[]} */
  _origins

  /** @type {import('./auth.js').AuthStrategy[]} */
  _auth

  /** @type {((context: { url: string, status: number }) => unknown) | null} */
  _onUnauthorized

  /** @type {typeof fetch | null} fetch implementation given by the application */
  _fetch

  /** @type {RequestOptions} own request options */
  _requestOptions

  /** @type {RequestOptions} defaults given by the engine */
  _requestDefaults = DEFAULT_REQUEST_OPTIONS

  /** @type {{ fetch: (url: string, init: RequestInit) => Promise<Response> } | null} */
  _requester = null

  /** @type {Map<string, Set<Function>>} */
  _listeners = new Map()

  /**
   * @param {Object} [options]
   * @param {OriginMatcher[]} [options.origins] - where the credentials may be sent. Without
   *   origins, the client is only used by the layers explicitly referencing it
   *   (`definition.connection`), for all their requests.
   * @param {import('./auth.js').AuthStrategy | import('./auth.js').AuthStrategy[]} [options.auth]
   * @param {(context: { url: string, status: number }) => unknown} [options.onUnauthorized] - called
   *   on a 401 (e.g. to refresh the token); the request is then retried once,
   *   unless it returns `false`
   * @param {RequestOptions} [options.request] - retries and timeout of the requests, over
   *   the defaults of the engine (`{ retries: 2 }` without engine)
   * @param {typeof fetch} [options.fetch] - fetch implementation, used as is: the
   *   `request` options don't apply to it (default: the global `fetch`, through the requester)
   */
  constructor ({ origins = [], auth = [], onUnauthorized = null, request = {}, fetch: fetchImpl = null } = {}) {
    this._origins = origins.map(toMatcher)
    this._auth = [auth].flat().filter(Boolean)
    this._onUnauthorized = onUnauthorized
    this._requestOptions = pickRequestOptions(request)
    this._fetch = fetchImpl
  }

  // ── Request options ────────────────────────────────────────────────────────

  /**
   * Request options of the engine, under the connection's own ones.
   * @param {RequestOptions} defaults
   */
  setRequestDefaults (defaults) {
    this._requestDefaults = pickRequestOptions(defaults)
    this._requester = null
  }

  /** @returns {RequestOptions} the request options in use */
  getRequestOptions () {
    return { ...this._requestDefaults, ...this._requestOptions }
  }

  // ── Scope ──────────────────────────────────────────────────────────────────

  /** @returns {boolean} whether the client is restricted to declared origins */
  isRestricted () {
    return this._origins.length > 0
  }

  /**
   * @param {string | URL} url
   * @returns {boolean} whether `url` belongs to one of the declared origins
   */
  matches (url) {
    const href = toAbsolute(url)
    return this._origins.some(matcher => matcher(href))
  }

  /**
   * @param {string | URL} url
   * @returns {boolean} whether credentials may be sent to `url`: always for
   *   an unrestricted client, only to its origins otherwise
   */
  canAuthorize (url) {
    return !this.isRestricted() || this.matches(url)
  }

  // ── Requests ───────────────────────────────────────────────────────────────

  /**
   * `fetch()` with the credentials added (when allowed for `url`). On a 401,
   * `onUnauthorized` is called and the request retried once. A final 401/403
   * emits `'unauthorized'`. Resolves to the `Response` like `fetch()` (no
   * throw on HTTP errors).
   * @param {string | URL} url
   * @param {RequestInit} [init]
   * @returns {Promise<Response>}
   */
  async fetch (url, init = {}) {
    const send = async () => {
      const request = await this.authorize(url, init)
      return this._send(request.url, request.init)
    }

    let response = await send()
    if (response.status === 401 && this._onUnauthorized && this.canAuthorize(url)) {
      const retry = await this._onUnauthorized({ url: String(url), status: response.status })
      if (retry !== false) {
        this.reset()
        response = await send()
      }
    }
    if ((response.status === 401 || response.status === 403) && this.canAuthorize(url)) {
      this._emit('unauthorized', { url: String(url), status: response.status })
    }
    return response
  }

  /**
   * Adds the credentials to a request (when allowed for `url`).
   * @param {string | URL} url
   * @param {RequestInit} [init]
   * @returns {Promise<{ url: string, init: RequestInit }>}
   */
  async authorize (url, init = {}) {
    if (!this.canAuthorize(url)) return { url: String(url), init }
    // In order: each strategy decorates the request of the previous one
    const request = await this._auth.reduce(
      (decorated, strategy) => decorated.then(previous => strategy.apply(previous)),
      Promise.resolve({ url: String(url), headers: {} })
    )
    return { url: request.url, init: this._mergeInit(init, request) }
  }

  /**
   * Synchronous variant, for callers that can't wait (MapLibre's
   * `transformRequest`): uses the last known credentials.
   * @param {string | URL} url
   * @returns {{ url: string, headers?: Record<string, string>, credentials?: RequestCredentials } | null}
   *   `null` if credentials may not be sent to `url`
   */
  authorizeSync (url) {
    if (!this.canAuthorize(url)) return null
    let request = { url: String(url), headers: {} }
    for (const strategy of this._auth) request = strategy.applyCached(request)
    const result = { url: request.url }
    if (Object.keys(request.headers).length > 0) result.headers = request.headers
    if (request.credentials) result.credentials = request.credentials
    return result
  }

  /**
   * Resolves every credential once, so that `authorizeSync()` has values
   * before the first asynchronous request (called by `MapEngine` before the
   * map loads; call it again e.g. after a login). A strategy without
   * `prepare()` is left as is: its `applyCached()` reads its credentials itself.
   * @returns {Promise<void>}
   */
  async prepare () {
    await Promise.all(this._auth.map(strategy => strategy.prepare?.()))
  }

  /**
   * Forgets the cached credentials (they are fetched again on the next request).
   */
  reset () {
    for (const strategy of this._auth) strategy.reset?.()
  }

  // ── Events ─────────────────────────────────────────────────────────────────

  /**
   * @param {'unauthorized'} type - `{ url, status }` after a final 401/403
   * @param {Function} listener
   * @returns {() => void} unsubscribe function
   */
  on (type, listener) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set())
    this._listeners.get(type).add(listener)
    return () => this._listeners.get(type)?.delete(listener)
  }

  // ── Private ────────────────────────────────────────────────────────────────

  /**
   * Sends a request: with the application's fetch if given, else through the
   * requester (retries, timeout). The 401 is handled by `fetch()`, not retried here.
   * @param {string} url
   * @param {RequestInit} init
   * @returns {Promise<Response>}
   */
  _send (url, init) {
    if (this._fetch) return this._fetch(url, init)
    this._requester ??= createRequester(this.getRequestOptions())
    return this._requester.fetch(url, init)
  }

  _emit (type, event) {
    for (const listener of this._listeners.get(type) ?? []) {
      try {
        listener(event)
      } catch (error) {
        console.error(`[HttpClient] Error in "${type}" listener:`, error)
      }
    }
  }

  /**
   * @param {RequestInit} init
   * @param {import('./auth.js').AuthRequest} request
   * @returns {RequestInit}
   */
  _mergeInit (init, request) {
    const merged = { ...init }
    const headers = new Headers(init.headers)
    for (const [name, value] of Object.entries(request.headers)) headers.set(name, value)
    merged.headers = headers
    if (request.credentials) merged.credentials = request.credentials
    return merged
  }
}
