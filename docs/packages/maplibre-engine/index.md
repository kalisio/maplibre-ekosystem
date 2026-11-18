---
title: maplibre-engine
description: Kalisio map engine based on MapLibre
---

# maplibre-engine

_Kalisio map engine based on MapLibre: layers, styles, legends, interactions_

## Overview

::: info
`@kalisio/maplibre-engine` is a single package: the `MapEngine` facade and everything it orchestrates — [layers](/packages/maplibre-engine/layers) (definitions, providers, renderers, style, legend), [interactions](/packages/maplibre-engine/interactions) (popups, selection, drawing), connections and state. The renderers and formats needing a heavy library are optional plugins on their own sub-paths (`./three`, `./deckgl`, `./kml`). The event bus is `createEventBus()` of `@kalisio/common-core/runtime`.
:::

[`MapEngine`](#mapengine) is the **only** entry point a host application (typically a Vue component) needs. It wraps a MapLibre GL JS map instance and orchestrates the layers and the interactions (popups/selection/drawing, as [plugins](#plugins)) behind one façade, so the host application never imports MapLibre GL JS, deck.gl, or Three.js directly.

```mermaid
flowchart TB
    App["VueJS Application"] -->|"addLayer · setTime · setFilterActive · moveLayer · getPlugin · on/off"| Engine

    subgraph Engine["MapEngine (facade)"]
        direction LR
        EventBus["event bus\n(@kalisio/common-core)"]
        StateManager
        Plugins["plugins: popups · selection · draw · three · deckgl · kml · ..."]
    end

    Engine -->|"read-only context + layer plugins"| LayerManager["LayerManager\n(layers/)"]
    Engine --> MapLibre["maplibre-gl Map"]
```

Two design choices shape the whole package:

- **One-way state ownership.** `StateManager` only holds state that is genuinely global to the engine: the current time and the application default style. It knows nothing about individual layers — that state lives in the layers (see [the architecture doc](/packages/maplibre-engine/architecture) for why).
- **Narrow context, not raw managers.** `MapEngine` never hands its `StateManager` instance to `LayerManager`. It builds a frozen, read-only context object exposing only what `LayerManager` needs (`map`, `getTime()`, `getAppDefaultStyle()`). This is deliberate: it keeps `LayerManager` from being able to reach into state it has no business mutating.
- **Only install what you use.** Out of the box the engine only renders what MapLibre renders natively. Other renderers (Three.js, deck.gl) and heavy formats are optional [plugins](#plugins) on their own sub-paths, so a 2D-only application never installs nor bundles Three.js, deck.gl or loaders.gl.
- **One renderer per layer, no global 2D/3D mode.** MapLibre already draws in perspective (pitch, terrain, extrusions). Each layer is drawn by the renderer of its type — or the one its definition names (`renderer: 'threejs'`) — whatever the camera pitch.

## Installation

Install with your preferred package manager:

::: code-group

```bash [pnpm]
pnpm add @kalisio/maplibre-engine maplibre-gl
```

```bash [npm]
npm install @kalisio/maplibre-engine maplibre-gl
```

```bash [yarn]
yarn add @kalisio/maplibre-engine maplibre-gl
```

:::

The optional plugins need their own libraries, installed by the application (optional peer dependencies, see [Plugins](#plugins)): `three` for `./three`; `@deck.gl/*` **9.3 or later** and `@loaders.gl/las` for `./deckgl`; `@loaders.gl/core` and `@loaders.gl/kml` for `./kml`.

## Quick start

```js
import { MapEngine } from '@kalisio/maplibre-engine'

const engine = new MapEngine(containerRef.value, {
  style: 'https://demotiles.maplibre.org/style.json',
  center: [2.3522, 48.8566],
  zoom: 10,
})

engine.on('layer:added', ({ data }) => console.log('Layer added:', data.layerId))

await engine.addLayer({
  id: 'cities',
  type: 'vector',
  source: { url: 'https://example.com/cities.geojson' },
  style: { type: 'circle', color: '#e74c3c' },
  interaction: { popup: { title: 'name' } }
})

// Always release resources when the host component unmounts
onUnmounted(() => engine.destroy())
```

## `MapEngine`

### Constructor

```js
new MapEngine(container: HTMLElement, options?: {
  style?: string | object,       // defaults to the MapLibre demo style
  center?: [number, number],     // defaults to [0, 0]
  zoom?: number,                 // defaults to 2
  minZoom?: number,
  maxZoom?: number,
  navigationControl?: boolean,   // defaults to true
  scaleControl?: boolean,        // defaults to false
  plugins?: Plugin[],            // renderers, formats, engine features, see Plugins
  interactions?: boolean,        // installs the popups and selection plugins, defaults to true
  popup?: boolean | PopupConfig, // default feature popup of the clickable layers, defaults to false
  layersBeforeId?: string,       // base map style layer the business layers stay below (e.g. its first label layer)
  connections?: { [name: string]: HttpClient }, // authenticated access to data services, see Connections
  request?: RequestOptions,      // retries and timeout of the requests, see Retries and timeouts
  transformRequest?: Function,   // MapLibre transformRequest, applied after the connections
  eventBus?: EventBus,           // bus of the application (createEventBus() of @kalisio/common-core/runtime), left alive by destroy()
  transformValues?: Function,    // transformation of the data values before display, see Units and value transformation
})
```

### Connections

Data services may require authentication. A connection (`HttpClient`) authenticates the requests sent to one service, and is shared by every layer using it: providers (Kazarr, KML), MapLibre sources (tiles, sprites, GeoJSON urls) and deck.gl loaders (3D Tiles, LAS). Obtaining and refreshing the credentials (login form, OAuth, token storage) stays the application's job: it gives the client values or getter functions.

```js
import { MapEngine, HttpClient, auth } from '@kalisio/maplibre-engine'

const kazarr = new HttpClient({
  origins: ['https://kazarr.kalisio.com'],          // credentials are only sent there
  auth: auth.bearer(() => api.getAccessToken()),    // sync or async getter
  onUnauthorized: () => api.reauthenticate()        // optional: called on a 401, then the request is retried once
})

const engine = new MapEngine(container, { connections: { kazarr } })
engine.on('connection:unauthorized', ({ data: { connection, url, status } }) => router.push('/login'))

await engine.addLayer({ id: 'arpege', type: 'field', source: { url: 'kazarr://kazarr.kalisio.com/datasets/…' } }) // matched by origin
await engine.addLayer({ id: 'private', type: 'vector', source: { url: 'kml://files.example.org/a.kml', connection: 'kazarr' } }) // by name
```

Layer definitions stay serializable: they never hold credentials, only reference a connection by name (`source.connection`). Without a name, a layer uses the connection whose `origins` match its url (custom schemes such as `kazarr://` are mapped to `http` for `localhost`, `https` otherwise); an unknown name makes `addLayer()` reject. MapLibre's own requests use the connection whose origins match their url.

| Strategy (`auth.*`) | Sends |
|---|---|
| `bearer(token)` | `Authorization: Bearer <token>` (nothing while the token is empty) — e.g. a Feathers/KDK JWT. |
| `apiKey({ key, header?, query? })` | the key in a header (`X-API-Key` by default) or a query parameter (prefer the header: query parameters end up in logs). |
| `basic({ username, password })` | HTTP Basic authentication. |
| `headers(values)` | arbitrary headers. |
| `cookies()` | the browser cookies of the service (`credentials: 'include'`, the service must allow it through CORS). |

Every credential can be a value or a getter `() => value | Promise<value>`; `auth` also accepts an array of strategies. `HttpClient` options: `origins` (origins `'https://host'`, url prefixes `'https://host/path/'`, `RegExp`s or functions; without origins the client is only used by the layers naming it, for all their requests), `auth`, `onUnauthorized` (return `false` not to retry), `request` (retries and timeout, see below), `fetch` (custom implementation, used as is: no retries nor timeout).

#### Retries and timeouts

The requests the engine sends — data providers (Kazarr, GeoJSON and KML files), deck.gl loaders — go through a connection, an anonymous one (no credentials) for the layers without a connection of their own, and through the requester of `@kalisio/common-core`:

- a request failing on a network error, a timeout or a `408`, `429`, `500`, `502`, `503` or `504` response is sent again, after an increasing delay (from 1 s, with jitter) or the `Retry-After` of the server (up to `maxRetryAfter`, 1 min by default);
- only the idempotent methods are retried (`GET`, `HEAD`, `OPTIONS`, `PUT`, `DELETE`): the Kazarr probes (`POST`) are not;
- an aborted request (e.g. a viewport fetch superseded by a new one) stops at once, waiting for a retry included;
- a `401` is not retried by the requester: `onUnauthorized` handles it.

```js
const engine = new MapEngine(container, {
  request: { retries: 2, timeout: 30000 },                  // defaults of every connection
  connections: {
    kazarr: new HttpClient({ origins: ['https://kazarr.kalisio.com'], request: { retries: 1 } }) // its own options win
  }
})
```

| Option | Default | Description |
|---|---|---|
| `retries` | `2` | attempts after the first one, `0` for none |
| `retryDelay` | exponential | delay before an attempt, in ms, or `(attempt) => ms` |
| `timeout` | none | of each attempt, in ms, or `(attempt) => ms` |
| `maxRetryAfter` | `60000` | longest `Retry-After` waited for, in ms (a longer one is not waited for) |
| `shouldRetry` | see above | `({ error?, response?, method, headers, attempt }) => boolean` |

MapLibre's own requests (tiles, sprites, style) are not covered: MapLibre sends them itself.

::: warning MapLibre requests are synchronous
MapLibre's `transformRequest` can't wait for a promise: tiles and sprites get the credentials known at that time — a synchronous getter's current value, or else the last value an async getter returned. `MapEngine` resolves every connection before `'engine:ready'` (and `addLayer()` waits for it), so the layers added from then on are covered. After a login, call `client.prepare()` (or `engine.registerConnection()`) to refresh them.
:::

| Method | Description |
|---|---|
| `registerConnection(name, client)` | Registers (or replaces) a connection, used by the layers added afterwards. Resolves once its credentials are known. |
| `getConnection(name)` | Returns a registered connection. |

### Plugins

A plugin is a plain object `{ name, registerLayers?(registry), setup?(context) }`:

- `registerLayers(registry)` contributes layer types, renderers, data providers and shared services to the layers (see [Writing a plugin](/packages/maplibre-engine/architecture#writing-a-plugin));
- `setup(context)` contributes an engine feature and returns `{ api?, destroy? }`. The application reaches the `api` with `engine.getPlugin(name)`. `context` is `{ map, events: { on, once, off, emit }, layers: { pickFeatures(point), getDefinition(id) }, getPlugin(name), whenReady() }`.

| Plugin | From | Adds | Dependencies to install |
|---|---|---|---|
| `popupsPlugin()` | `@kalisio/maplibre-engine` | named popups — **installed by default** | — |
| `selectionPlugin({ popup?, hoverCursor? })` | `@kalisio/maplibre-engine` | feature click, selection and feature popup — **installed by default** | — |
| `drawPlugin()` | `@kalisio/maplibre-engine` | drawing tools (terra-draw integration to come) | — |
| `threeJsPlugin()` | `@kalisio/maplibre-engine/three` | `'threejs'` renderer of `vector` layers | `three` |
| `deckGlPlugin()` | `@kalisio/maplibre-engine/deckgl` | `point-cloud` and `mesh` layer types (`'deckgl'` renderer) | `@deck.gl/core`, `@deck.gl/layers`, `@deck.gl/geo-layers`, `@deck.gl/mesh-layers`, `@deck.gl/maplibre` (9.3 or later), `@loaders.gl/las` |
| `kmlPlugin()` | `@kalisio/maplibre-engine/kml` | KML data (`source.format: 'kml'`, inferred from a `.kml` or `kml://` url) | `@loaders.gl/core`, `@loaders.gl/kml` |

```js
import { MapEngine, drawPlugin, selectionPlugin } from '@kalisio/maplibre-engine'
import { threeJsPlugin } from '@kalisio/maplibre-engine/three'

const engine = new MapEngine(container, {
  plugins: [
    threeJsPlugin(),
    drawPlugin(),
    selectionPlugin({ hoverCursor: false }) // replaces the default selection plugin
  ]
})
engine.getPlugin('draw').setTool('polygon')
```

The default popups and selection plugins are replaced by plugins with the same name, or dropped with `interactions: false`. The optional dependencies are optional peer dependencies: they are not installed unless the application adds them. Adding a layer that needs a missing plugin rejects with an error naming the plugin to register.

### Lifecycle

| Method | Description |
|---|---|
| `getPlugin(name)` / `hasPlugin(name)` | The API of an engine plugin (`undefined` if not installed) / whether a plugin is installed. |
| `destroy()` | Releases every internal subsystem (the plugins, in reverse order, every layer and the shared Three.js / deck.gl resources) and removes the MapLibre map. Emits `'engine:destroy'` first, so listeners can clean up before teardown. |
| `whenReady()` | `Promise` resolved once the map style is loaded (same moment as `'engine:ready'`). `addLayer()` already waits for it, so layers can be added right after construction. |
| `resize()` | Notifies MapLibre that the container size changed. |
| `on(event, callback)` / `once(event, callback)` | Subscribe to engine events (see [Events](#events)); `once` for the next emission only. Returns a function removing this subscription. Throws once the engine is destroyed. |
| `off(event, callback)` | Removes the first subscription of `callback` to `event` (prefer the function returned by `on()`). |

### Layers

| Method | Description |
|---|---|
| `addLayer(definition, { position }?)` | Adds a layer from its definition (see [the schema](/packages/maplibre-engine/layers#layer-definition)), validated first: an invalid one rejects with a `LayerDefinitionError` listing every problem. The layer takes its place in the layer order when `addLayer()` is called — on top, or at `position` (`'top'`, `'bottom'`, `{ above: id }`, `{ below: id }`) — whatever the order the layers finish loading in. Returns a `Promise`; rejects (and emits `'layer:error'`) if the layer could not be added. The layer is registered right away, so visibility/filter/style/time calls made before the promise resolves are kept and applied once it is ready. A layer added hidden (`visible: false`) is only initialized when first shown. |
| `removeLayer(id)` | Removes a layer and releases its resources. |
| `setLayerVisibility(id, visible)` | Toggles a layer's visibility. |
| `getLayerDefinition(id)` | The normalized (frozen) definition of a layer. |
| `setLayerLevel(id, level)` | Selects a vertical level for a multi-dimensional layer (Kazarr-backed `vector` layers). |
| `getCoordinates(id)` / `getVariables(id)` / `getCoordinate(id, name)` | Multi-dimensional metadata accessors, delegated to the layer's provider (Kazarr layers): the coordinates by name (`{ dimensions, shape, attributes }`), the variable names, the values of one coordinate. |
| `getTimeBounds(id)` | `{ min, max }` (`Date`s) the time extent of a Kazarr dataset (`time_bounds` of its metadata), e.g. to bound a time slider; `null` if unknown. |
| `getLegend({ scope }?)` / `getLayerLegend(id, { scope }?)` | The legends of the layers (top-most first) / of one layer, as `Promise`s, in the KDK legend format — see [Legend](#legend). |

`normalizeLayerDefinition(definition)` (exported by `@kalisio/maplibre-engine`) validates a definition without adding it, e.g. in a form.

### Units and value transformation

Datasets write their units in many ways (`m s**-1`, `kg m**-2`, `Degree true`): the engine reads them into a code and a symbol to display (`m/s`, `kg/m²`, `°`), shown by the legends (`units`: the symbol, `unitsCode`) and the probes. `normalizeUnit(unit)` (exported) does the same for the application.

The application can transform the data values before they are displayed — e.g. convert them with its own unit library — with the `transformValues` option. It is called once per layer and variable (or GeoJSON property), and returns a function of the value, or `{ transform, units }` when the unit changes, or nothing:

```js
const engine = new MapEngine(container, {
  transformValues: ({ layerId, definition, variable, units }) => {
    if (units?.code === 'K') return { transform: (value) => value - 273.15, units: '°C' }
  }
})
```

`units` is the unit the dataset declares for the variable (Kazarr metadata), `null` if unknown (plain GeoJSON properties). The transformation applies to everything a layer shows: the rendered values (so the stops of a field's `color-relief-color` are written in the transformed unit), its color scale and legend, the probe values, and the numeric properties of the GeoJSON features (so the style expressions use the transformed values). Missing values are never transformed.

### Legend

The engine gives the application what it needs to display the legend as the map draws it: the `legend` of each layer definition (KDK sections), or, for `vector` layers without one, a legend derived from the layer style — see [the legend](/packages/maplibre-engine/layers#legend).

```js
// Every item of every layer with a legend (hidden layers included, `visible: false`)
const legend = await engine.getLegend()
// What is displayed: visible layers within their zoom range, active filters, and only
// the items whose features are rendered in the current view
engine.on('legend:changed', async () => render(await engine.getLegend({ scope: 'screen' })))
```

Each entry is `{ layerId, name, visible, sections }`; a `symbols` section groups its items by `content` key, and each item has a `label`, a KDK `symbol` (`{ 'media/KShape': { options } }`) and its `svg`. A `field` layer has a `gradient` section: its color scale.

`legend:changed` tells when to ask for the legends again: the changes of the same moment (a layer added, removed, shown or hidden, reordered, a filter toggled, a style applied, data loaded, the color scale of a field extended, the view moved) are gathered in one event. Its `scope` is `'screen'` when only the screen legend may have changed (the view moved without zooming).

### Layer order

The engine keeps the business layer order (bottom to top), and every rendering — MapLibre style layers, deck.gl layers, the Three.js scene — is placed accordingly.

| Method | Description |
|---|---|
| `getLayerOrder()` | Layer ids, bottom to top. |
| `moveLayer(id, position)` | `position`: `'top'`, `'bottom'`, `{ above: id }` or `{ below: id }`. Emits `'layer:order'`. |
| `setLayerOrder(ids)` | Reorders every layer at once (`ids`: every layer id). Emits `'layer:order'`. |

### Time & filtering

| Method | Description |
|---|---|
| `setTime(time, ids?)` | Applies a new temporal instant, either to every layer or to the given subset of layer ids. Emits `'time:changed'` immediately, then `'time:applied'` once every affected layer has finished updating. |
| `setFilterActive(layerId, filterId, active)` | Activates/deactivates a named business sub-filter of the layer. |
| `addFilter(layerId, filter, { position }?)` | Adds a sub-filter `{ id, name?, expression, active?, style? }`, validated like those of the definition, at `position` among the filters (default: last). The data is not reloaded. Throws a `LayerDefinitionError` if the filter is invalid or its id already used. Returns a `Promise` resolved once the layer is redrawn. |
| `updateFilter(layerId, filterId, changes)` | Changes the `name`, `expression`, `active` or `style` of a sub-filter, keeping its place (a style applied with `applyStyle(layerId, style, filterId)` keeps priority until `resetStyle()`). Throws if the filter doesn't exist or becomes invalid; its `id` can't change. Returns a `Promise`. |
| `removeFilter(layerId, filterId)` | Removes a sub-filter and the style applied to it. Returns a `Promise`. |
| `getLayerFilters(layerId)` | The current sub-filters of a layer, in order (frozen copies): those of its definition, as changed since. `getLayerDefinition()` keeps returning the definition as given. |

The features of a layer with sub-filters are drawn by its active filters only, each with the layer style merged with its own, in the order of the filters (the Three.js renderer draws a feature with the first active filter it matches). Without sub-filters, every feature is drawn with the layer style: removing the last filter of a layer shows all its features again.

### Style

Styles are MapLibre style: lists of MapLibre style layers `[{ type, paint, layout, filter }]` — see [Style](/packages/maplibre-engine/layers#style). Another format must be converted by the application first. `validateStyleLayers(style)` (exported) checks a style before use.

| Method | Description |
|---|---|
| `defineDefaultStyle(style)` | Sets the style of the `vector` layers without a style of their own (instead of `DEFAULT_STYLE`). Throws if it isn't MapLibre style layers. |
| `applyStyle(layerId, style, filterId?)` | Overrides the style of a layer, or of one of its named filters (a filter style is merged over the layer style, by layer type). Throws right away if it isn't MapLibre style layers the layer can draw. Returns a `Promise` resolved once the layer is redrawn (a field recolors asynchronously); a failure rejects it and emits `'layer:error'`. |
| `resetStyle(layerId, filterId?)` | Drops the applied style, back to the definition's own style. Returns a `Promise`, like `applyStyle()`. |
| `addImage(id, image, options?)` / `hasImage(id)` / `removeImage(id)` | Images for the `icon-image` of the style layers, in addition to the base map sprite (`options.sdf`: a single-color icon, colored by `icon-color`). |
| `addShape(id, options, { pixelRatio }?)` | Adds the image of a `@kalisio/common-graphics` shape (`ShapeFactory` options: `shape`, `color`, `radius`/`size`, `stroke`, `icon: { classes \| url, color, size }`, `text`). The legend draws the shape itself. Returns a promise of `id`. |
| `addIcon(id, { classes = id, color?, size = 24, pixelRatio? }?)` | Adds the image of icon classes (`'las la-car'`): the base map sprite image of the same name (`car-solid`, Line Awesome sprite), else the glyph of the icon font loaded by the page. Without `color`, the icon is SDF, colored by `icon-color`. Returns a promise of `id`, `null` if neither exists. |

Images the style names but the map doesn't have are made on demand: those named after icon classes (`'icon-image': 'las la-car'`, also as the result of an expression) with `addIcon()`, the others by the `resolveImage(id, engine)` option of the engine, if given (e.g. `(id, engine) => shapes[id] && engine.addShape(id, shapes[id])`).

### Navigation

`flyTo(lon, lat, zoom?, options?)` · `flyToLayer(layerId, options?)` · `fitBounds(bounds, options?)` · `getBounds()` · `setZoom(zoom)` / `getZoom()` · `setCenter(lon, lat)` / `getCenter()` — thin wrappers around the equivalent MapLibre GL JS calls, so the host application never needs a reference to the underlying `maplibregl.Map`.

### Feature click & popup

Provided by the default `selectionPlugin()` and `popupsPlugin()`.

Layers are not clickable by default. A layer becomes clickable when its definition sets `interaction: { clickable: true }`, or a popup (`interaction: { popup }`, which implies clicks); `clickable: false` always wins. Clicking a feature of a visible clickable layer:

1. emits `'feature:click'` with the top-most feature and the click position (see [Events](#events)) — the clicked feature also gets the `selected` feature-state, usable in styles with `['feature-state', 'selected']`;
2. opens a popup if the layer has one. A click elsewhere emits `'map:click'` and closes the popup.

The pointer cursor is shown over clickable features.

The popup configuration of a layer is resolved as follows:

| `interaction.popup` | Popup |
|---|---|
| not set | the default (`options.popup` of the engine, or `popup` of `selectionPlugin()`), none if it is `false` (the default) |
| `false` | none |
| `true` | the default configuration, or the built-in one |
| an object | merged over the default configuration |

```js
const engine = new MapEngine(container, { popup: { maxWidth: '400px' } }) // default config

await engine.addLayer({ id: 'cities', type: 'vector', source: { data }, interaction: { popup: { title: 'name', properties: ['population', { key: 'zip', label: 'Code postal' }] } } })
await engine.addLayer({ id: 'roads', type: 'vector', source: { data }, interaction: { clickable: true } }) // event only, no popup
```

| `PopupConfig` key | Description |
|---|---|
| `properties` | Properties to list, in order: keys or `{ key, label }`. All of them by default (except the title property and the clustering ones). |
| `title` | Name of the property shown as title, or `(feature) => string`. |
| `template` | `(feature, { layerId, lngLat }) => string \| HTMLElement`: fully custom content. A returned string is inserted as HTML, so the template must escape data. The default content only uses `textContent`. |
| `maxWidth`, `className`, `offset`, `anchor`, `closeButton` | Passed to the MapLibre `Popup` (`maxWidth` defaults to `320px`). |

The popup is anchored on the point itself for point features, on the clicked position otherwise.

| Method | Description |
|---|---|
| `setLayerClickable(id, clickable)` | Makes a layer clickable or not at runtime. |
| `getFeaturesAt([x, y])` | Features of the clickable layers under a screen position, top-most first: `{ layerId, feature }[]`. |
| `getPlugin('selection').closeFeaturePopup()` | Closes the feature popup. |
| `getPlugin('selection').setEnabled(enabled)` | Suspends (or resumes) feature clicks, for host application tools using map clicks (probe, measure...): while disabled, no feature is selected nor popup opened, every click emits `'map:click'` and the pointer cursor is off. |

::: info MapLibre renderings only for now
Picking goes through MapLibre's `queryRenderedFeatures()`, so it covers the MapLibre renderings. The Three.js and deck.gl renderings are not clickable yet; `LayerAdapter.pick(point)` is the hook to implement for them, without any change to this API.
:::

### Popups

Generic popups, identified by a business id (opening a popup with an id already open replaces it), through `engine.getPlugin('popups')`:

| Method | Description |
|---|---|
| `open(id, lngLat, content, options?)` | `content` is an `HTMLElement` or an HTML string (escape any data in it). `options`: `maxWidth`, `className`, `offset`, `anchor`, `closeButton`, `closeOnClick`. Emits `'popup:open'`. |
| `update(id, content)` | Replaces the content of an open popup — a no-op if it was closed meanwhile, which makes it safe to call when an asynchronous result arrives. |
| `moveTo(id, lngLat)` | Moves an open popup. |
| `close(id)` / `closeAll()` / `isOpen(id)` / `getOpenPopupIds()` | Emits `'popup:close'` when closing an open popup. |

### Probing

Layers whose data provider supports it (Kazarr) can be probed: the values of their dataset at a geographic position, for the layer's current time and level.

| Method | Description |
|---|---|
| `getProbeableLayers()` | Ids of the probeable layers. |
| `probe(layerId, lngLat, options?, { signal }?)` | Resolves to `{ time, values: [{ name, value, label?, units? }], response }` (`response` is the raw provider response). `options` overrides the request (`variable`, `level`, `time`...); `signal` (an `AbortSignal`) cancels it. Rejects if the layer can't be probed or the request fails. |

```js
const popups = engine.getPlugin('popups')
engine.getPlugin('selection').setEnabled(false) // clicks are for the probe tool now
engine.on('map:click', async ({ data: { lngLat } }) => {
  popups.open('probe', lngLat, 'Loading…')
  const { values } = await engine.probe('arpege', lngLat)
  popups.update('probe', values.map(v => `${v.label ?? v.name}: ${v.value} ${v.units ?? ''}`).join('<br>'))
})
```

The example application implements a complete probe tool (layer selection, loader, cancellation, errors) behind its pipette button.

### Drawing

With `drawPlugin()`: `engine.getPlugin('draw').setTool(toolName, options?)` / `.stopDrawing()` — see [Interactions](/packages/maplibre-engine/interactions).

## Events

`MapEngine` exposes a single public event bus (`on`/`once`/`off`) — this is the **only** channel the host application should ever listen to. Internally, subsystems also talk to each other over MapLibre's own native event bus (`map.fire()`/`map.on()`, namespaced `internal:*`), but that bus is a private implementation detail of the layers and is never meant to be observed from outside the engine.

The bus is `createEventBus()` of [`@kalisio/common-core`](https://www.npmjs.com/package/@kalisio/common-core) (`/runtime`). Every listener receives `{ type, timestamp, data }`: the *Payload* column below is `data`.

```js
const unsubscribe = engine.on('layer:added', ({ data: { layerId, renderer } }) => { /* ... */ })
engine.once('engine:ready', () => { /* ... */ })
unsubscribe()
```

- Listeners are called synchronously, in subscription order. A listener subscribed during an emission is not called by it; one removed before its turn is skipped.
- Each `on()` is an independent subscription, even for the same callback: its returned function only removes it.
- A listener that throws (or an async listener that rejects) is logged by the common-core logger (category `['common-core', 'event-bus']`, see its `setLogger()`), without interrupting the others. `emit()` never awaits async listeners.
- After `destroy()`, emissions are ignored and `on()`/`once()` throw.

| Event | Payload | Emitted when |
|---|---|---|
| `engine:ready` | — | The underlying MapLibre map has finished loading. |
| `engine:destroy` | — | `destroy()` was called, before teardown. |
| `engine:error` | `{ message, cause? }` | MapLibre reports an internal error. |
| `layer:added` | `{ layerId, layerType, renderer }` | `addLayer()` succeeds. |
| `layer:error` | `{ layerId, message, cause? }` | `addLayer()` fails (invalid definition included), or a layer fails later: to initialize or load its data (e.g. when first shown), to be restyled (`applyStyle()`, `resetStyle()`), or to update for a new time. |
| `layer:order` | `{ order }` | `moveLayer()` / `setLayerOrder()` changed the layer order (ids, bottom to top). |
| `layer:removed` | `{ layerId }` | `removeLayer()` was called. |
| `layer:visibility` | `{ layerId, visible }` | `setLayerVisibility()` was called. |
| `time:changed` | `{ time }` | `setTime()` is called, before layers have updated. |
| `time:applied` | `{ time, layerIds }` | Every targeted layer has finished its temporal update. |
| `filter:active` | `{ layerId, filterId, active }` | `setFilterActive()` was called. |
| `filter:added` | `{ layerId, filter }` | `addFilter()` was called (`filter`: the normalized filter). |
| `filter:updated` | `{ layerId, filter }` | `updateFilter()` was called (`filter`: the filter after the change). |
| `filter:removed` | `{ layerId, filterId }` | `removeFilter()` removed a filter. |
| `feature:click` | `{ layerId, feature, properties, features, lngLat, point }` | A feature of a clickable layer is clicked. `feature` is the top-most GeoJSON feature (`properties` is a shortcut to its properties), `features` every feature under the click (`{ layerId, feature }`, top-most first), `lngLat` the geographic position and `point` the screen position in pixels, relative to the map container. |
| `map:click` | `{ lngLat, point }` | A click hits no clickable feature (or the selection plugin is disabled). |
| `connection:unauthorized` | `{ connection, url, status }` | A service still refuses a request (401/403) after `onUnauthorized`, typically to send the user to the login page. Only for the requests sent by the engine itself (providers, deck.gl loaders): MapLibre's tile errors are reported through `engine:error`. |
| `select:changed` | `{ selectedIds, layerIds }` | The clicked (highlighted) feature changes. |
| `popup:open` / `popup:close` | `{ popupId, lngLat? }` | A popup opens or closes (the feature popup has the `'feature'` id, `FEATURE_POPUP_ID`). |
| `map:movestart` / `map:moveend` | `{ center, zoom }` (moveend only) | Camera pan. |
| `map:zoomstart` / `map:zoomend` | `{ zoom }` (zoomend only) | Camera zoom. |
| `legend:changed` | `{ layerIds, scope }` | The legends may have changed (see [Legend](#legend)): `layerIds` the layers concerned (`null`: all of them), `scope` `'all'`, or `'screen'` when only the screen legend may have changed. Gathers the changes of the same moment. |

The drawing plugin also emits `draw:start` and `draw:stop` on this same bus — see [Interactions](/packages/maplibre-engine/interactions).
