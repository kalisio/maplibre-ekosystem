---
title: Connections
description: Authenticated requests, retries and timeouts
outline: [2, 3]
---

# Connections

A **connection** (`HttpClient`) authenticates the requests sent to one data service, for every layer using it: data providers (Kazarr, GeoJSON, KML), MapLibre sources (tiles, sprites) and deck.gl loaders. Logging in and refreshing tokens stays the application's job: it gives the connection values or getters.

```js
import { MapEngine, HttpClient, auth } from '@kalisio/maplibre-engine'

const kazarr = new HttpClient({
  origins: ['https://kazarr.kalisio.com'],          // credentials are only sent there
  auth: auth.bearer(() => api.getAccessToken()),    // value, or sync/async getter
  onUnauthorized: () => api.reauthenticate()        // on a 401, then the request is retried once
})

const engine = new MapEngine(container, { connections: { kazarr } })
engine.on('connection:unauthorized', () => router.push('/login'))
```

A layer uses the connection it names (`source.connection`), else the one whose `origins` match its url (`kazarr://` maps to `https`, or `http` for `localhost`). An unknown name makes `addLayer()` reject.

| Strategy | Sends |
|---|---|
| `auth.bearer(token)` | `Authorization: Bearer <token>`, nothing while empty |
| `auth.apiKey({ key, header?, query? })` | the key in a header (`X-API-Key` by default) or a query parameter |
| `auth.basic({ username, password })` | HTTP Basic |
| `auth.headers(values)` | arbitrary headers |
| `auth.cookies()` | the service cookies (`credentials: 'include'`, CORS must allow it) |

Strategies can be combined in an array. Other `HttpClient` options: `origins` (also url prefixes, `RegExp`s or functions; without origins, only the layers naming the connection use it), `request` (below), `fetch` (custom implementation, used as is, without retries).

Connections can be added later with `registerConnection(name, client)`.

::: warning MapLibre requests are synchronous
MapLibre can't wait for an async getter: tiles and sprites get the last known credentials. The engine resolves every connection before `engine:ready`. After a login, call `client.prepare()` (or `registerConnection()`) to refresh them.
:::

## Retries and timeouts

The engine's own requests (providers, deck.gl loaders) are retried on network errors, timeouts and `408`, `429`, `500`, `502`, `503`, `504` responses, with an increasing delay or the server's `Retry-After`. Only idempotent methods are retried (Kazarr probes are not), an aborted request stops at once, and a `401` goes to `onUnauthorized`. Layers without a connection get the same behaviour, without credentials.

```js
new MapEngine(container, {
  request: { retries: 2, timeout: 30000 },     // defaults of every connection
  connections: {
    kazarr: new HttpClient({ origins: ['https://kazarr.kalisio.com'], request: { retries: 1 } })  // wins
  }
})
```

| Option | Default | |
|---|---|---|
| `retries` | `2` | attempts after the first one |
| `retryDelay` | exponential from 1 s, with jitter | ms, or `(attempt) => ms` |
| `timeout` | none | per attempt, ms, or `(attempt) => ms` |
| `maxRetryAfter` | `60000` | longest `Retry-After` waited for |
| `shouldRetry` | see above | `({ error?, response?, method, headers, attempt }) => boolean` |

MapLibre's own requests (tiles, sprites, style) are sent by MapLibre itself and are not covered.
