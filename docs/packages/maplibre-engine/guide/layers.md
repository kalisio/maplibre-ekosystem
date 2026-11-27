---
title: Layers
description: Layer definitions, layer types, time, filters and order
outline: [2, 3]
---

# Layers

A layer is described by a **definition**, a plain serializable object, and added with `engine.addLayer(definition)`.

## Layer definition

```js
{
  id: 'stations',                 // required, unique
  name: 'Stations',               // display name (legend)
  type: 'vector',                 // what is drawn, see Layer types
  renderer: 'threejs',            // optional: who draws it, defaults to the type's renderer
  visible: true,
  source: {                       // where the data comes from
    url: 'https://example.com/stations.geojson', // or data, tiles, wms, depending on the type
    format: 'geojson',            // usually inferred
    connection: 'kalisio',        // optional, see Connections
    options: {},                  // provider options (e.g. Kazarr variable, level)
    layer, promoteId,             // vector tiles: layer of the tiles drawn, property used as feature id
    tileSize, attribution, bounds, minzoom, maxzoom
  },
  style: [ /* MapLibre style layers, see Style */ ],
  filters: [ /* named sub-filters, see Filters */ ],
  time: { /* present ⇔ the layer is temporal, see Time */ },
  interaction: { clickable: true, popup: { title: 'name' } },
  minzoom: 6, maxzoom: 18,
  legend: [ /* see Legend */ ],
  metadata: {}                    // free application data, never read by the engine
}
```

Validation is strict: an unknown key is an error rather than a silently ignored typo. `addLayer()` rejects with a `LayerDefinitionError` whose `problems` lists every problem. To check a definition without adding it (e.g. in a form), use `normalizeLayerDefinition(definition)`.

`source.format` is inferred from a `kazarr://` or `kml://` url, a `.geojson`, `.json`, `.kml`, `.las` or `.laz` extension, or inline GeoJSON data (always `'mvt'` for `vector-tiles`). Credentials never appear in a definition: it only names a connection.

## Layer types

| `type` | Source | Renderers | Plugin |
|---|---|---|---|
| `vector` | `data` (inline GeoJSON), `url` (GeoJSON, KML, Kazarr) | `maplibre` (default), `threejs` | core, `three` |
| `vector-tiles` | `tiles` or a TileJSON `url` (MVT, e.g. Martin), with `layer` | `maplibre` | core |
| `raster` | `tiles`, `wms: { url, layers, params }`, or a TileJSON `url` | `maplibre` | core |
| `hillshade` | `tiles` or a TileJSON `url` (raster-dem) | `maplibre` | core |
| `field` | `url` (`kazarr://…`) + `options` | `maplibre` | core |
| `point-cloud` | `url`, `format: '3d-tiles'` (default) or `'las'` | `deckgl` | `deckgl` |
| `mesh` | `data: { vertices, indices, values? }` | `deckgl` | `deckgl` |

Type-specific keys:

- **`vector`** — `cluster: { enabled, radius = 50, shape?, classField?, colors? }`. Without `shape`, standard MapLibre clusters; with `shape: 'donut'`, clusters are drawn as donuts split by the values of `classField`. The Three.js renderer honors the altitude of the coordinates.
- **`field`** — `rendering`: `'mesh'` (a GPU mesh per viewport, default), `'tiled-mesh'` (a mesh per tile) or `'raster'` (raster tiles). See [Gridded fields](./fields).
- **`mesh`** — `placement: { origin, coordinateSystem }`, `coordinateSystem` being `'meter-offsets'` (default), `'lnglat-offsets'`, `'lnglat'` or `'cartesian'`.

### Vector tiles

A `vector-tiles` layer draws the features of one layer of vector tiles (MVT), such as the ones a [Martin](https://maplibre.org/martin/) server publishes. MapLibre requests the tiles of the view itself: the engine never holds the data, which suits datasets far too large for a GeoJSON file.

```js
await engine.addLayer({
  id: 'parcels',
  type: 'vector-tiles',
  source: {
    url: 'https://tiles.example.com/parcels',  // TileJSON (Martin: one per source)
    layer: 'parcels',                          // layer of the tiles drawn (MapLibre `source-layer`)
    promoteId: 'gid',                          // optional, when the tiles have no feature id
    connection: 'martin'                       // optional, see Connections
  },
  style: [{ type: 'fill', paint: { 'fill-color': ['match', ['get', 'kind'], 'built', '#c0392b', '#7f8c8d'] } }],
  filters: [{ id: 'large', expression: ['>', ['get', 'area'], 1000] }],
  interaction: { popup: { title: 'name' } }
})
```

- `source.layer` is required. To draw several layers of the same tiles, add one business layer per tile layer.
- With `source.tiles` (url templates) rather than a TileJSON, give the zoom range of the tiles (`source.minzoom`, `source.maxzoom`), otherwise MapLibre requests tiles up to zoom 22.
- Style, business filters, popups and the legend derived from the style work as for `vector` layers. The screen legend reads the features rendered in the view.
- Selection highlights need feature ids: the tiles' own ids (Martin: `id_column`) or `source.promoteId`.
- Time: `time: { field, step }` filters the features client-side (the field must hold epoch milliseconds, as for `vector` layers), `time: { urlTemplate }` requests new tiles for each time (e.g. a Martin function source with a `time` query parameter). `reload` doesn't apply.
- Not available on tiles: clusters, the Three.js renderer, and the application's `transformValues` (convert values server-side or in style expressions). Geometries returned by a click can be clipped at the tile border.

::: tip Hidden layers cost nothing
A layer added with `visible: false` is only initialized (source, first request) when first shown.
:::

## Lifecycle

`addLayer()` returns a promise, resolved once the layer is ready, rejected (with a `layer:error` event) if it can't be added. It can be called right after the engine is created: it waits for the map. The layer is registered at once, so calls made before the promise resolves (visibility, filters, style, time) are not lost.

```js
await engine.addLayer(definition, { position: { below: 'labels' } })
engine.setLayerVisibility('stations', false)
engine.removeLayer('stations')
```

A layer failing later (loading its data when first shown, a restyle, a time update) also emits `layer:error`.

## Order

The engine keeps the order of the business layers, and places every rendering (MapLibre, deck.gl, Three.js) accordingly. A layer takes its place when `addLayer()` is called — on top, or at `position` — whatever the order the layers finish loading in.

- `position`: `'top'`, `'bottom'`, `{ above: id }` or `{ below: id }`.
- `moveLayer(id, position)`, `setLayerOrder(ids)`, `getLayerOrder()` (bottom to top); changes emit `layer:order`.
- The `layersBeforeId` engine option keeps every business layer below a base map style layer, typically its first label layer.

::: warning Three.js layers
All Three.js layers share one place in the order: the one of the bottom-most of them.
:::

## Time

A layer with a `time` section is temporal (`time: {}` is enough). `engine.setTime(time, ids?)` applies a time to every temporal layer, or to some of them: `time:changed` is emitted at once, `time:applied` once every layer is updated.

How a layer applies the time depends on `time.strategy`, by default chosen from its type and source:

| Strategy | Default for | Effect |
|---|---|---|
| `filter` | `vector` with static data (inline, GeoJSON, KML), `vector-tiles` | Keeps the features of the time window (`time: { field, step }`), without any request. |
| `reload` | `vector` from Kazarr | Loads the data for the new time. |
| `renderer` | `raster`, `field`, `vector-tiles` with a `time.urlTemplate` | The renderer requests the new time: `{time}` in `time.urlTemplate` for tiles, a new request for fields. |

`engine.getTimeBounds(id)` gives the time extent of a Kazarr dataset, e.g. to bound a time slider.

## Filters

`filters` are named business sub-filters, which the application turns on and off:

```js
filters: [
  { id: 'active', name: 'Active', expression: ['==', ['get', 'status'], 'active'] },
  { id: 'old', name: 'Old', expression: ['get', 'old'], active: false,
    style: [{ type: 'circle', paint: { 'circle-color': 'grey' } }] }
]
```

- Only the features matching an active filter are drawn, each with the layer style merged with the filter's own style. A layer without filters draws all its features.
- `expression` is a [MapLibre filter expression](https://maplibre.org/maplibre-style-spec/expressions/).
- At runtime: `setFilterActive(layerId, filterId, active)`, `addFilter()`, `updateFilter()`, `removeFilter()`, `getLayerFilters()`. The data is never reloaded.

## Click and popup

Layers are not clickable by default. `interaction: { clickable: true }` makes a layer emit `feature:click`; `interaction: { popup }` also opens a popup. See [Interactions](./interactions).

## Multi-dimensional data

Kazarr layers expose their dataset: `getVariables(id)`, `getCoordinates(id)`, `getCoordinate(id, name)`, and `setLayerLevel(id, level)` to choose a vertical level, kept across time changes (Kazarr `vector` layers for now). See [Gridded fields](./fields).
