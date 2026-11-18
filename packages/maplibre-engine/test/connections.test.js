import { describe, it, expect, vi, afterEach } from 'vitest'
import { HttpClient } from '../src/connections/HttpClient.js'
import { ConnectionRegistry, toHttpUrl } from '../src/connections/ConnectionRegistry.js'
import { auth } from '../src/connections/auth.js'

/** fetch stub recording requests, answering with the given statuses in turn */
function createFetch (...statuses) {
  const calls = []
  const fetch = vi.fn(async (url, init = {}) => {
    calls.push({ url, headers: Object.fromEntries(new Headers(init.headers)), credentials: init.credentials })
    return { status: statuses.length > 1 ? statuses.shift() : (statuses[0] ?? 200), ok: true }
  })
  return { fetch, calls }
}

describe('HttpClient', () => {
  it('only sends the credentials to its origins', async () => {
    const { fetch, calls } = createFetch()
    const client = new HttpClient({ origins: ['https://api.kalisio.com'], auth: auth.bearer('t0k3n'), fetch })

    await client.fetch('https://api.kalisio.com/datasets/x')
    await client.fetch('https://tile.openstreetmap.org/1/2/3.png')

    expect(calls[0].headers.authorization).toBe('Bearer t0k3n')
    expect(calls[1].headers.authorization).toBeUndefined()
  })

  it('supports origin, url prefix, RegExp and function matchers', () => {
    const client = new HttpClient({
      origins: ['https://a.com', 'https://b.com/api/', /^https:\/\/c\.com\/v\d\//, url => url.includes('d.com')]
    })
    expect(client.matches('https://a.com/anything')).toBe(true)
    expect(client.matches('https://a.com.evil.org/')).toBe(false)
    expect(client.matches('https://b.com/api/x')).toBe(true)
    expect(client.matches('https://b.com/other')).toBe(false)
    expect(client.matches('https://c.com/v2/x')).toBe(true)
    expect(client.matches('https://d.com/')).toBe(true)
  })

  it('authorizes everything when it has no origins (explicit use only)', async () => {
    const { fetch, calls } = createFetch()
    const client = new HttpClient({ auth: auth.apiKey({ key: 'k' }), fetch })
    await client.fetch('https://anywhere.org/data', { headers: { Accept: 'application/json' } })
    expect(calls[0].headers).toEqual({ 'x-api-key': 'k', accept: 'application/json' })
  })

  it('resolves async getters on each request', async () => {
    const { fetch, calls } = createFetch()
    let token = 'first'
    const client = new HttpClient({ auth: auth.bearer(async () => token), fetch })
    await client.fetch('https://x.org')
    token = 'second'
    await client.fetch('https://x.org')
    expect(calls.map(c => c.headers.authorization)).toEqual(['Bearer first', 'Bearer second'])
  })

  it('combines strategies: api key in query, basic, custom headers, cookies', async () => {
    const { fetch, calls } = createFetch()
    const client = new HttpClient({
      auth: [auth.apiKey({ key: 'k1', query: 'apikey' }), auth.basic({ username: 'émile', password: 'pw' }), auth.headers({ 'X-App': 'kdk' }), auth.cookies()],
      fetch
    })
    await client.fetch('https://x.org/wms?SERVICE=WMS')
    expect(calls[0].url).toBe('https://x.org/wms?SERVICE=WMS&apikey=k1')
    expect(calls[0].headers.authorization).toBe(`Basic ${Buffer.from('émile:pw').toString('base64')}`)
    expect(calls[0].headers['x-app']).toBe('kdk')
    expect(calls[0].credentials).toBe('include')
  })

  it('calls onUnauthorized on a 401 and retries once with fresh credentials', async () => {
    const { fetch, calls } = createFetch(401, 200)
    let token = 'expired'
    const onUnauthorized = vi.fn(async () => { token = 'fresh' })
    const client = new HttpClient({ auth: auth.bearer(() => token), onUnauthorized, fetch })
    const unauthorized = vi.fn()
    client.on('unauthorized', unauthorized)

    const response = await client.fetch('https://x.org/data')

    expect(response.status).toBe(200)
    expect(onUnauthorized).toHaveBeenCalledWith({ url: 'https://x.org/data', status: 401 })
    expect(calls.map(c => c.headers.authorization)).toEqual(['Bearer expired', 'Bearer fresh'])
    expect(unauthorized).not.toHaveBeenCalled()
  })

  it('emits unauthorized when the service still refuses the request', async () => {
    const { fetch } = createFetch(403)
    const client = new HttpClient({ auth: auth.bearer('t'), fetch })
    const unauthorized = vi.fn()
    const off = client.on('unauthorized', unauthorized)
    await client.fetch('https://x.org/data')
    expect(unauthorized).toHaveBeenCalledWith({ url: 'https://x.org/data', status: 403 })
    off()
    await client.fetch('https://x.org/data')
    expect(unauthorized).toHaveBeenCalledTimes(1)
  })

  it('authorizes synchronously with sync getters, or the credentials cached by prepare()', async () => {
    const sync = new HttpClient({ origins: ['https://a.com'], auth: auth.bearer(() => 'sync') })
    expect(sync.authorizeSync('https://a.com/tiles/1/2/3.png')).toEqual({ url: 'https://a.com/tiles/1/2/3.png', headers: { Authorization: 'Bearer sync' } })
    expect(sync.authorizeSync('https://elsewhere.com/x')).toBeNull()

    const asyncClient = new HttpClient({ origins: ['https://a.com'], auth: auth.bearer(async () => 'async') })
    expect(asyncClient.authorizeSync('https://a.com/x')).toEqual({ url: 'https://a.com/x' }) // not known yet
    await asyncClient.prepare()
    expect(asyncClient.authorizeSync('https://a.com/x').headers).toEqual({ Authorization: 'Bearer async' })
  })

  it('prepares the credentials without building a request', async () => {
    const getKey = vi.fn(async () => 'k3y')
    const custom = { apply: vi.fn(async (request) => request), applyCached: (request) => request }
    const client = new HttpClient({ auth: [auth.apiKey({ key: getKey, query: 'apikey' }), custom] })
    await client.prepare()
    expect(getKey).toHaveBeenCalledTimes(1)
    expect(custom.apply).not.toHaveBeenCalled()
    expect(client.authorizeSync('https://x.org/a')).toEqual({ url: 'https://x.org/a?apikey=k3y' })
  })

  it('does not send empty tokens', async () => {
    const { fetch, calls } = createFetch()
    const client = new HttpClient({ auth: auth.bearer(() => null), fetch })
    await client.fetch('https://x.org')
    expect(calls[0].headers.authorization).toBeUndefined()
  })
})

describe('ConnectionRegistry', () => {
  const kazarr = new HttpClient({ origins: ['http://localhost:5000'], auth: auth.bearer('k') })
  const wms = new HttpClient({ origins: ['https://wms.example.com'], auth: auth.apiKey({ key: 'w', query: 'key' }) })
  const explicit = new HttpClient({ auth: auth.bearer('e') })
  const registry = new ConnectionRegistry({ kazarr, wms, explicit })

  it('maps custom schemes to http(s) like the providers do', () => {
    expect(toHttpUrl('kazarr://localhost:5000/datasets/a')).toBe('http://localhost:5000/datasets/a')
    expect(toHttpUrl('kazarr://kazarr.kalisio.com/datasets/a')).toBe('https://kazarr.kalisio.com/datasets/a')
    expect(toHttpUrl('https://x.org/a')).toBe('https://x.org/a')
    expect(toHttpUrl('not a url')).toBeNull()
  })

  it('resolves a layer connection by name, then by url', () => {
    expect(registry.resolve({ id: 'a', connection: 'explicit', url: 'kazarr://localhost:5000/x' })).toBe(explicit)
    expect(registry.resolve({ id: 'b', url: 'kazarr://localhost:5000/x' })).toBe(kazarr)
    expect(registry.resolve({ id: 'c', url: 'https://other.org/x' })).toBeNull()
    expect(registry.resolve({ id: 'd', type: 'vector', data: {} })).toBeNull()
    expect(() => registry.resolve({ id: 'e', connection: 'nope' })).toThrow(/Unknown connection "nope"/)
  })

  it('builds MapLibre request parameters for the matching connection only', () => {
    expect(registry.transformRequest('https://wms.example.com/wms?SERVICE=WMS')).toEqual({ url: 'https://wms.example.com/wms?SERVICE=WMS&key=w' })
    expect(registry.transformRequest('https://tile.openstreetmap.org/1/2/3.png')).toBeUndefined()
  })

  it('forwards unauthorized events with the connection name', async () => {
    const client = new HttpClient({ fetch: async () => ({ status: 401 }) })
    const local = new ConnectionRegistry({ secured: client })
    const listener = vi.fn()
    local.onUnauthorized(listener)
    await client.fetch('https://x.org/a')
    expect(listener).toHaveBeenCalledWith({ connection: 'secured', url: 'https://x.org/a', status: 401 })
    local.destroy()
    await client.fetch('https://x.org/a')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('rejects invalid connections', () => {
    expect(() => new ConnectionRegistry({ bad: {} })).toThrow(/must be an HttpClient/)
  })
})

describe('requests through the requester of common-core', () => {
  afterEach(() => vi.unstubAllGlobals())

  /** global fetch answering the given statuses in turn, recording the requests */
  function stubFetch (...statuses) {
    const calls = []
    vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method ?? 'GET', authorization: new Headers(init.headers).get('authorization') })
      const status = statuses.length > 1 ? statuses.shift() : (statuses[0] ?? 200)
      return new Response(null, { status })
    }))
    return calls
  }

  it('sends again the idempotent requests failing on a 5xx, with the credentials', async () => {
    const calls = stubFetch(503, 502, 200)
    const client = new HttpClient({ auth: auth.bearer('t0k3n'), request: { retryDelay: 0 } })
    expect((await client.fetch('https://api.kalisio.com/x')).status).toBe(200)
    expect(calls).toHaveLength(3)
    expect(calls.every(call => call.authorization === 'Bearer t0k3n')).toBe(true)
  })

  it('does not send again a POST, nor a 401 (handled by onUnauthorized)', async () => {
    let calls = stubFetch(503, 200)
    const client = new HttpClient({ request: { retryDelay: 0 } })
    expect((await client.fetch('https://api.kalisio.com/probe', { method: 'POST', body: '{}' })).status).toBe(503)
    expect(calls).toHaveLength(1)

    calls = stubFetch(401, 200)
    const onUnauthorized = vi.fn()
    const authenticated = new HttpClient({ auth: auth.bearer('t0k3n'), onUnauthorized, request: { retryDelay: 0 } })
    expect((await authenticated.fetch('https://api.kalisio.com/x')).status).toBe(200)
    expect(calls).toHaveLength(2)
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
  })

  it('gives up after the retries, and stops when the request is aborted', async () => {
    const calls = stubFetch(503)
    const client = new HttpClient({ request: { retries: 1, retryDelay: 0 } })
    expect((await client.fetch('https://api.kalisio.com/x')).status).toBe(503)
    expect(calls).toHaveLength(2)

    const controller = new AbortController()
    controller.abort()
    await expect(client.fetch('https://api.kalisio.com/x', { signal: controller.signal })).rejects.toThrow()
  })

  it('takes the defaults of the engine, under the options of the connection', () => {
    const own = new HttpClient({ request: { timeout: 5000 } })
    const plain = new HttpClient()
    expect(plain.getRequestOptions()).toEqual({ retries: 2 })
    const registry = new ConnectionRegistry({ own, plain }, { request: { retries: 0, timeout: 1000 } })
    expect(own.getRequestOptions()).toEqual({ retries: 0, timeout: 5000 })
    expect(plain.getRequestOptions()).toEqual({ retries: 0, timeout: 1000 })
    expect(registry.anonymous.getRequestOptions()).toEqual({ retries: 0, timeout: 1000 })
    expect(registry.anonymous.authorizeSync('https://x.org/')).toEqual({ url: 'https://x.org/' })
  })

  it('uses the fetch of the application as is', async () => {
    const calls = stubFetch(200)
    const { fetch } = createFetch(503)
    const client = new HttpClient({ fetch, request: { retryDelay: 0 } })
    expect((await client.fetch('https://api.kalisio.com/x')).status).toBe(503)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(calls).toHaveLength(0)
  })
})
