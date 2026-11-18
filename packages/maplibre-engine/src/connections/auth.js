/**
 * @file auth.js
 * @description Authentication strategies for `HttpClient`.
 *
 * A strategy decorates a request `{ url, headers, credentials }` (`headers`
 * being a plain object):
 * - `apply(request)` (async) — used for the requests the engine sends itself
 *   (providers, deck.gl loaders): credentials can be fetched/refreshed here.
 * - `applyCached(request)` (sync) — used where the caller can't wait, i.e.
 *   MapLibre's `transformRequest` (tiles, sprites...): applies the last known
 *   credentials, or the current ones when they can be read synchronously.
 * - `prepare()` (optional, async) — reads the credentials once, so that
 *   `applyCached()` has them before the first request (see `HttpClient.prepare()`).
 * - `reset()` (optional) — forgets cached credentials, e.g. after a 401.
 *
 * Credentials are given as values or as getter functions (sync or async),
 * so the application stays in charge of obtaining/refreshing them.
 */

/**
 * @typedef {{ url: string, headers: Record<string, string>, credentials?: RequestCredentials }} AuthRequest
 * @typedef {{ apply: (request: AuthRequest) => Promise<AuthRequest>, applyCached: (request: AuthRequest) => AuthRequest,
 *   prepare?: () => Promise<void>, reset?: () => void }} AuthStrategy
 */

const isPromise = value => typeof value?.then === 'function'

/**
 * Value holder for a credential given as a value or a (sync/async) getter.
 * @param {*} source
 */
function credential (source) {
  let cached = typeof source === 'function' ? undefined : source
  return {
    /** @returns {Promise<*>} the current value (refreshes the cache) */
    async get () {
      cached = typeof source === 'function' ? await source() : source
      return cached
    },
    /** @returns {*} the current value if it can be read synchronously, else the cached one */
    peek () {
      if (typeof source !== 'function') return source
      try {
        const value = source()
        if (!isPromise(value)) {
          cached = value
          return value
        }
        value.then(v => { cached = v }, () => {}) // refresh the cache for next time
      } catch (error) {
        // a failing getter must not break MapLibre's request pipeline
      }
      return cached
    },
    reset () {
      if (typeof source === 'function') cached = undefined
    }
  }
}

/**
 * Builds a strategy from a function setting the credentials on a request.
 * @param {Object<string, ReturnType<typeof credential>>} values
 * @param {(request: AuthRequest, values: Object) => AuthRequest} decorate
 * @returns {AuthStrategy}
 */
function strategy (values, decorate) {
  const entries = Object.entries(values)
  return {
    async apply (request) {
      const values = await Promise.all(entries.map(([, holder]) => holder.get()))
      const resolved = Object.fromEntries(entries.map(([name], index) => [name, values[index]]))
      return decorate(request, resolved)
    },
    applyCached (request) {
      const resolved = {}
      for (const [name, holder] of entries) resolved[name] = holder.peek()
      return decorate(request, resolved)
    },
    async prepare () {
      await Promise.all(entries.map(([, holder]) => holder.get()))
    },
    reset () {
      for (const [, holder] of entries) holder.reset()
    }
  }
}

/**
 * `Authorization: Bearer <token>` (e.g. a Feathers/KDK JWT). No header is
 * sent while the token is empty.
 * @param {string | (() => string | null | Promise<string | null>)} token
 * @returns {AuthStrategy}
 */
export function bearer (token) {
  return strategy({ token: credential(token) }, (request, { token }) => {
    if (token) request.headers.Authorization = `Bearer ${token}`
    return request
  })
}

/**
 * API key, sent as a header (`X-API-Key` by default) or as a query parameter.
 * Prefer the header: query parameters end up in server and proxy logs.
 * @param {{ key: string | (() => string | Promise<string>), header?: string, query?: string }} options
 * @returns {AuthStrategy}
 */
export function apiKey ({ key, header, query } = {}) {
  const headerName = header ?? (query ? null : 'X-API-Key')
  return strategy({ key: credential(key) }, (request, { key }) => {
    if (!key) return request
    if (headerName) request.headers[headerName] = key
    if (query) {
      const url = new URL(request.url)
      url.searchParams.set(query, key)
      request.url = url.toString()
    }
    return request
  })
}

/**
 * @param {string} text
 * @returns {string} base64 of the UTF-8 bytes of `text`
 */
function toBase64 (text) {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return globalThis.btoa(binary)
}

/**
 * HTTP Basic authentication.
 * @param {{ username: string | Function, password: string | Function }} options
 * @returns {AuthStrategy}
 */
export function basic ({ username, password } = {}) {
  return strategy({ username: credential(username), password: credential(password) }, (request, { username, password }) => {
    if (username !== undefined && username !== null) {
      const userPass = `${username}:${password ?? ''}`
      request.headers.Authorization = `Basic ${toBase64(userPass)}`
    }
    return request
  })
}

/**
 * Arbitrary headers.
 * @param {Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>)} values
 * @returns {AuthStrategy}
 */
export function headers (values) {
  return strategy({ values: credential(values) }, (request, { values }) => {
    Object.assign(request.headers, values ?? {})
    return request
  })
}

/**
 * Sends the browser cookies of the service (`credentials: 'include'`), for
 * session-based authentication. The service must allow it through CORS
 * (`Access-Control-Allow-Credentials`).
 * @returns {AuthStrategy}
 */
export function cookies () {
  const decorate = (request) => {
    request.credentials = 'include'
    return request
  }
  return { apply: (request) => Promise.resolve(decorate(request)), applyCached: decorate }
}

/** Namespace export: `auth.bearer(...)`, `auth.apiKey(...)`... */
export const auth = { bearer, apiKey, basic, headers, cookies }
