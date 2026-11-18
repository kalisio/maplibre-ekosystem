---
title: Layers
description: Layer definitions, data providers, renderers, style and legend
---

# Layers

## Overview

The layers part of the engine (`src/layers/`, `src/data/`, `src/renderers/`, `src/style/`, `src/legend/`) turns a business **layer definition** (a plain, serializable JS object — what to draw, from which source, with which style, filters and time behaviour) into the right combination of MapLibre GL JS sources/layers, Three.js objects, or deck.gl layers, keeps it in its place in the layer order, and keeps it in sync as the user changes the current time, toggles filters or styles.

It is orchestrated by `MapEngine` — a host application only uses the engine API. See **[Architecture](/packages/maplibre-engine/architecture)** for how `LayerManager` builds and wires up everything internally (`LayerRegistry`, `Layer`, `LayerAdapter`, the plugins and their shared services) — this page covers the layer definitions it accepts, the style and the legend.

## Exports for layers

```js
// Layer definitions and styles
import { normalizeLayerDefinition, LayerDefinitionError, inferSourceFormat, getUrlProtocol, TEMPORAL_STRATEGIES } from '@kalisio/maplibre-engine'
import { validateStyleLayers, mergeStyleLayers, readStyleModel, toMapLibreLayer, DEFAULT_STYLE, STYLE_LAYER_TYPES, iconClassesToName, isIconClasses } from '@kalisio/maplibre-engine'
import { normalizeUnit } from '@kalisio/maplibre-engine'

// Writing a plugin
import { LayerRegistry, Layer, LayerAdapter, LAYER_ID_SEPARATOR, MapLibreLayerAdapter } from '@kalisio/maplibre-engine'

// Optional plugins, each on its own sub-path
import { threeJsPlugin } from '@kalisio/maplibre-engine/three'   // needs three
import { deckGlPlugin } from '@kalisio/maplibre-engine/deckgl'   // needs @deck.gl/*, @loaders.gl/las
import { kmlPlugin } from '@kalisio/maplibre-engine/kml'         // needs @loaders.gl/core, @loaders.gl/kml
```

- **`normalizeLayerDefinition(definition)`** — validates a definition (throws a `LayerDefinitionError` whose `problems` lists every problem) and returns its normalized, frozen copy. Type-specific checks happen when the layer is added.
- **`validateStyleLayers(style)`, `mergeStyleLayers(base, override)`, `readStyleModel(style)`, `toMapLibreLayer(entry, options)`** — the [MapLibre style](#style) of the layers: validation, filter merge, renderer-neutral model (for a custom renderer), MapLibre layer specification.
- **`LayerRegistry`, `Layer`, `LayerAdapter`, `MapLibreLayerAdapter`** — only needed to write a custom plugin (a new layer type, renderer, provider or shared service), see [Architecture](/packages/maplibre-engine/architecture#writing-a-plugin).

`LayerManager` (one per map, created by `MapEngine` with a read-only engine context and the plugins list) and `INTERNAL_EVENTS` (the events exchanged over MapLibre's native event bus between subsystems) are internal.

The optional dependencies (`three`, `@deck.gl/*`, `@loaders.gl/*`) are optional peer dependencies: an application only installs those of the plugins it uses.

## Layer definition

```js
{
  id: 'temperature',              // required, unique
  name: 'Temperature',            // display name, not used by the engine
  type: 'vector',                 // the representation: what is drawn (see below)
  renderer: 'maplibre',           // optional: which renderer draws it, defaults to the type's
  visible: true,                  // a hidden layer is only initialized when first shown
  source: {                       // where the data comes from
    data | url | tiles | wms,     // one of them, depending on the type
    format,                       // 'geojson', 'kml', 'kazarr', '3d-tiles', 'las'... (inferred when possible)
    connection,                   // name of the connection authenticating the requests
    options,                      // provider query options (e.g. Kazarr variable, level, bbox)
    tileSize, attribution, bounds
  },
  style: [{ type, paint, layout, filter }],   // MapLibre style layers (see Style)
  filters: [{ id, name, active, expression, style }],
  time: { strategy, field, step, urlTemplate },   // present ⇔ the layer is temporal (`time: {}` is enough)
  interaction: { clickable, popup },
  minzoom, maxzoom,
  legend: [...],                  // KDK legend sections (see Legend); false: none; unset: derived from the style
  metadata: { ... },              // free application data, never read by the engine
  // type-specific: `cluster` ('vector'), `rendering` ('field'), `placement` ('mesh')
}
```

Validation is strict: an unknown key is an error rather than a silently ignored typo.

`source.format` is inferred from a `kazarr://` or `kml://` url, a `.geojson`/`.json`/`.kml`/`.las`/`.laz` extension, or inline GeoJSON data.

## Supported layer types

| `type` | Source | Data | Renderers (default first) | Plugin | Notes |
|---|---|---|---|---|---|
| `vector` | `data` (GeoJSON, or text with `format`), `url` (`geojson`, `kml`, `kazarr`) | dataset | `maplibre` (`VectorLayerAdapter`), `threejs` (`ThreeJsLayerAdapter`) | core, `threejs` with `three` | Points, lines, polygons. Per-filter styling, clustering (`cluster`). The Three.js renderer honors the coordinates' altitude. |
| `raster` | `tiles`, `wms: { url, layers, params }` or a TileJSON `url` | external | `maplibre` | core | Temporal with `time: { urlTemplate }`. |
| `hillshade` | `tiles` or a TileJSON `url` (raster-dem) | external | `maplibre` | core | |
| `field` | `url` (`kazarr://`) + `options` | stream | `maplibre` (`GriddedFieldLayerAdapter`) | core | Gridded scalar field colored by a `color-relief` style layer (`color-relief-color`, an expression of `['elevation']`), `rendering`: `'mesh'` (GPU mesh per viewport, default), `'tiled-mesh'` (GPU mesh per tile) or `'raster'` (raster tiles). |
| `point-cloud` | `url`, `format: '3d-tiles'` (default) or `'las'` | external | `deckgl` | `deckgl` | |
| `mesh` | `data: { vertices, indices, values? }` | dataset | `deckgl` | `deckgl` | Explicit mesh, colored by the `field` style, placed by `placement: { origin, coordinateSystem }` (`coordinateSystem`: a deck.gl coordinate system, `'meter-offsets'` by default, or `'lnglat-offsets'`, `'lnglat'`, `'cartesian'`). |

The **data** column tells how the type gets its data:

- **dataset** — the `Layer` holds the whole dataset: inline `source.data`, or loaded through the provider of `source.format` (once, and on each time change for the `'reload'` strategy), skipped while the layer is hidden;
- **stream** — the renderer requests what it needs (per tile, per viewport) through the layer's provider, nothing while the layer is hidden (the view is caught up when shown again);
- **external** — the rendering library loads `source.url`/`tiles` itself (MapLibre tiles, deck.gl tilesets).

### Data providers

| Provider | `source.format` | Plugin | Used for |
|---|---|---|---|
| `GeoJsonProvider` | `geojson` (with a `url`) | core | GeoJSON files. |
| `KazarrProvider` | `kazarr` (`kazarr://` url) | core | N-dimensional gridded data (Zarr) served by a Kazarr endpoint — spatial/temporal/level slicing, `variable(s)`, interpolation options (`source.options`). Answers GeoJSON (`vector`), raw grids or meshes (`field`), as its caller asks. |
| `KmlProvider` | `kml` (`kml://` or `.kml` url, or inline text) | `kml` | KML files, parsed to GeoJSON via `@loaders.gl/kml`. |

Providers send their requests through the layer's connection (`source.connection`, or the one matching the url, else an anonymous one), with its retries and timeout — see [Connections](/packages/maplibre-engine/#connections).

`KazarrProvider` also supports `probe({ longitude, latitude, time?, level?, variable? })` (the `/probe` endpoint, with its own request state so the layer's data requests are not affected), surfaced as `LayerManager.probe()` / `MapEngine.probe()` with the layer's current time and level.

Provider-backed layers support `setLevel()` (datasets), `getVariables()`, `getCoordinates()`, `getCoordinate()` — surfaced on `MapEngine` as `setLayerLevel()`, `getVariables()`, `getCoordinates()`, `getCoordinate()`. The selected level is kept across later time changes.

### Temporal updates

When `MapEngine.setTime()` targets a temporal layer (one with a `time` section), the layer applies the time with `time.strategy`, or else the default strategy of its type:

| Strategy | Default for | Mechanism |
|---|---|---|
| `filter` | `vector` with static data (inline, GeoJSON or KML file) | Composes a MapLibre GL filter expression from the temporal window (`time: { field, step }`) and re-applies it — no network request. |
| `reload` | `vector` from a time-dependent provider (Kazarr) | Reloads the dataset from the provider for the new instant and pushes it to the renderer. |
| `renderer` | `raster`, `field` | The renderer requests the data of the new time itself: substitutes `{time}` in `time.urlTemplate` and calls `source.setTiles()` (MapLibre cross-fades the tiles), or refetches the gridded field. |

### Interactivity

`interaction: { clickable: true }` (or `interaction: { popup }`) makes a layer's features clickable — see [`MapEngine`](/packages/maplibre-engine/#feature-click-popup). `LayerManager.pickFeatures(point)` returns the features of the visible clickable layers under a screen position, top-most first, as plain GeoJSON. Adapters expose their MapLibre layers through `getQueryableLayerIds()`, or implement `pick(point)` for renderings MapLibre can't query (the hook for Three.js / deck.gl picking).

### Filters

`filters` declares named business sub-filters, each with an `id`, an `expression` (a MapLibre filter expression), optionally `active: false` and a per-filter `style` (MapLibre style layers merged over the layer style, see [Style](#style)). At runtime, `MapEngine.setFilterActive(layerId, filterId, active)` toggles one, and `addFilter()`, `updateFilter()` and `removeFilter()` change the filters of the layer without reloading its data (see [Time & filtering](/packages/maplibre-engine/#time-filtering)). Only the features matching an active filter are drawn; a layer without filters draws all its features.

## Style

The style of a layer is **MapLibre style**: a list of [MapLibre style layers](https://maplibre.org/maplibre-style-spec/layers/), without `id` nor `source` (the engine sets them), drawn in order. Converting another style format is the application's job, before the definition reaches the engine.

```js
style: [
  { type: 'fill', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': 'green', 'fill-opacity': 0.4 } },
  { type: 'line', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': 'black', 'line-width': 1 } },
  { type: 'line', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': 'blue', 'line-width': 3, 'line-dasharray': [2, 2] } },
  { type: 'circle', filter: ['==', ['geometry-type'], 'Point'],
    paint: { 'circle-color': ['interpolate', ['linear'], ['get', 'temperature'], 255, '#053061', 311, '#a50026'], 'circle-radius': 6 } },
  { type: 'symbol', filter: ['==', ['geometry-type'], 'Point'], layout: { 'icon-image': 'car', 'text-field': ['get', 'name'] } }
]
```

- **Style layers**: `{ type, paint?, layout?, filter?, minzoom?, maxzoom?, metadata? }`. Their types and properties are checked when the definition is validated (`validateStyleLayers()`): a style that isn't a list of MapLibre style layers, a type the layer type can't draw (below), an engine key (`id`, `source`) or a property of another layer type is a `LayerDefinitionError`. The values themselves are validated by MapLibre when the layers are added (an invalid one is reported by `'engine:error'`).
- **MapLibre semantics**: the style layers are added as they are, with the business filter and the temporal window combined with their own filter. A `line` layer also outlines polygons, a `circle` layer also marks the vertices of lines and polygons: filter them on `['geometry-type']` to draw one kind of geometry.
- **Icons**: `icon-image` names an image of the base map sprite, or one added with `MapEngine.addImage()`, `addShape()` (a `@kalisio/common-graphics` shape) or `addIcon()` (icon classes). A name made of icon classes (`'las la-car'`) works directly: the engine makes its image when the style needs it, from the sprite (`car-solid`) or the icon font of the page. The legend draws a shape image as the shape, and gives the `classes` of an icon image (`icon.classes`) to the applications drawing them with the icon font.
- **Values** are constants or [MapLibre expressions](https://maplibre.org/maplibre-style-spec/expressions/), natively evaluated by MapLibre and in JavaScript by the other renderers.

| Layer type | Style layer types | Without style |
|---|---|---|
| `vector` | `fill`, `line`, `symbol`, `circle`, `heatmap`, `fill-extrusion` | the application default style (`MapEngine.defineDefaultStyle()`), else `DEFAULT_STYLE` (red points, lines, polygons with their outline) |
| `raster`, `hillshade` | `raster`, `hillshade` (the first style layer) | the MapLibre defaults |
| `field`, `mesh` (deck.gl) | `color-relief`: `color-relief-color` is an expression of `['elevation']`, the value of the field, e.g. `['interpolate', ['linear'], ['elevation'], 255, '#2166ac', 313, '#b2182b']`; `color-relief-opacity` | a blue–white–red ramp over the range of the values |
| `point-cloud` (deck.gl) | `circle`: `circle-color`, `circle-radius`, `circle-opacity` (constants) | deck.gl's defaults |

**Filters.** The `style` of a business filter is merged over the layer style, by layer type: the `paint` and `layout` of each of its style layers override those of the layer's first style layer of the same type (its `filter`, if given, replaces it); its style layers of other types are added.

**Restyle.** `applyStyle()` / `resetStyle()` (validated the same way) update the properties of the MapLibre layers in place when the style layers keep their types, and otherwise replace them at the same place, with their filters and visibility. They return a promise resolved once the rendering is updated: a `field` recolors asynchronously (its color ramp is evaluated on demand).

**Style model.** The other renderers (Three.js, deck.gl) and the legend read a renderer-neutral view of the style (`readStyleModel()`, see `src/style/model.js`): the first style layer drawing each kind of geometry — told by its `['geometry-type']` filter, else by its type — gives its values, with the MapLibre defaults; what the model doesn't describe is MapLibre-only.

| Section | From |
|---|---|
| `point` | `circle-color`, `circle-opacity`, `circle-radius`, `circle-stroke-*`; `icon-image`, `icon-color`, `icon-opacity`, `icon-size` of a `symbol` layer |
| `line` | `line-color`, `line-width`, `line-opacity` (a `line` layer not filtered on polygons) |
| `polygon` | `fill-color`, `fill-opacity`; the outline: a `line` layer filtered on polygons, or `fill-outline-color` |
| `raster` | `raster-opacity` |
| `field` | `color-relief-color`, `color-relief-opacity` |

### Renderers

Each renderer draws what it can from the style, and ignores the rest with a warning (logged once):

| Renderer | Draws | Ignores |
|---|---|---|
| `maplibre` | the style layers as they are, expressions natively | — |
| `threejs` (`vector`) | the kinds of geometry the style has style layers for (and their filter): circle color/opacity/radius (round points), line color/opacity, fill color/opacity and outline color/opacity; constant or data-driven values, re-evaluated on zoom when they depend on it; business filters (with their style) and the temporal window | icons, point outlines, line widths other than 1 px (WebGL lines), the other properties (text, dash arrays...) |
| `deckgl` point clouds | `circle-color` (points without a color of their own), `circle-radius`, `circle-opacity` — constants | expressions (the points have no properties), the other style layers |
| `deckgl` meshes, `field` (MapLibre) | the `color-relief` style layer: color ramp and opacity | the other style layers |

The non-MapLibre renderers evaluate the expressions in JavaScript with `@maplibre/maplibre-gl-style-spec`, the same engine as MapLibre — loaded by the plugins only (and by a `field` layer whose color is an expression), so a 2D application doesn't bundle it.

A `color-relief-color` expression is sampled into a 64-color ramp over the range of its stops (a top-level `interpolate` or `step`), which the GPU interpolates.

Every tile of a `field` layer is colored over **one domain**, so that a value always has the same color: the range of the stops of its `color-relief-color`, else the range the dataset declares for the variable (`valid_min`/`valid_max`, `valid_range` or `actual_range` attributes of the Kazarr metadata), else the range of the values received so far for the current time — every tile and viewport extending it, the raster tiles being recolored (from their cached values, without a new request) once it settles. A time change starts a new range. `applyStyle()` recolors a displayed field without requesting its data again.

The Kazarr metadata (`/metadata`: `variables[name].attributes`, `bounding_box`, `time_bounds`) also gives a field its missing value (`_FillValue`, `missing_value` or `GRIB_missingValue`: transparent, and left out of the color scale), its extent (`getLayerBounds()`, hence `flyToLayer()`), and the `long_name` and `units` of its legend. GRIB datasets rarely declare a value range: their color scale then comes from the style or from the data.


## Units and value transformation

`normalizeUnit(unit)` (see `src/units.js`) reads a unit notation into `{ code, symbol }` (`'m s**-1'` → `{ code: 'm/s', symbol: 'm/s' }`).

The application's `transformValues` (see `src/data/transform.js`, `LayerManager` option of the same name) transforms the data values before display. The Kazarr provider applies it to every response (`raw`, `mesh`, `geojson`, probes), with the unit of each variable from the metadata (`describeVariable(name)`), and turns the missing values into `null`; `Layer` applies it to the numeric properties of the GeoJSON data of the other providers (unknown units), without modifying the input. See [`MapEngine`](/packages/maplibre-engine/#units-and-value-transformation).

## Legend

`Layer.getLegend({ scope })`, `LayerManager.getLegend({ scope })` (top-most layer first) and `getLayerLegend(id, { scope })` return the legends in the **KDK legend format**, so that KDK components can display them, with an SVG rendering of each symbol for the applications that don't use them.

```js
{
  layerId: 'stations', name: 'Stations', visible: true,
  sections: [{
    type: 'symbols', label: 'Stations', minZoom: 6,
    content: {                        // items by group
      kind: [
        { label: 'a, b', symbol: { 'media/KShape': { options: { shape: 'circle', color: '#ff0000', radius: 6 } } }, svg: '<svg …>',
          geometry: 'point', property: 'kind', value: 'a' },
        { fallback: true, symbol: …, svg: …, geometry: 'point', property: 'kind' }   // features of no category
      ]
    }
  }]
}
```

**From the definition.** The `legend` of a definition is a list of KDK sections, kept as is (an `svg` is added to each `media/KShape` symbol). `symbols` sections are validated; other types (`image`...) are passed through to the application. An item can have a `filter` (a MapLibre expression, not part of the KDK format) tying it to the features it describes, for the screen scope. `legend: false` disables the legend.

```js
legend: [{
  type: 'symbols',
  label: 'Legend.ICOS_OBSERVATIONS_LABEL',   // labels are passed through (i18n keys)
  minZoom: 6,
  content: {
    observations: [{ symbol: { 'media/KShape': { options: { shape: 'circle', color: '#00a9ce', radius: 10 } } }, label: 'Legend.ICOS_MEASUREMENT', filter: ['!', ['get', 'old']] }],
    exceptions: [{ symbol: { 'media/KShape': { options: { shape: 'circle', color: 'black', radius: 10 } } }, label: 'Legend.ICOS_OLD_MEASUREMENT', filter: ['get', 'old'] }]
  }
}]
```

**From the style.** A `vector` layer without `legend` gets one section derived from its style (`auto: true`):

- one group per filter (named after it, its style merged over the layer's), or one for the layer;
- in each, one item per geometry kind drawn — those of the loaded data (matching the filter), else those the style defines;
- the data-driven values are classified when they are a `match`, a `step` or an `interpolate` on a feature property (`['get', name]`, possibly converted or read with `['at', i, ...]`, and possibly inside a zoom interpolation): one item per category (and one `fallback` item), interval (`range`) or stop. The item `label` is a default one (`'a, b'`, `'10 – 20'`, `'≥ 20'`); `property`, `value` and `range` let the application write its own;
- each symbol is evaluated by the style expressions (`@maplibre/maplibre-gl-style-spec`, loaded on demand), at the current zoom, the way MapLibre draws it: a circle and/or the `icon-image` (as an image, colored) for points, a line, a filled rectangle with its outline for polygons;
- other data-driven values (`case`, a color read from the data...) can't be described: they are evaluated for a feature of the layer, with a warning suggesting a `legend`.

**From the renderer.** A `field` layer without `legend` gets a `gradient` section, its color scale: `content: { colors, domain, domainSource, variable, description, units, opacity, svg }` — `colors` spread evenly over `domain` (`null` until known, see [Style](#style)), `domainSource` `'style'`, `'metadata'` or `'data'`, `description` and `units` from the dataset attributes (`long_name`, `units`), `svg` a color bar. An adapter describes what it draws with `getLegendSections()`.

**Scopes.** `'all'` (default): every item of every layer with a legend, hidden layers included (`visible: false`). `'screen'`: what is displayed — visible layers within their zoom range, sections within their `minZoom`/`maxZoom`, active filters, and only the items whose features are rendered in the current view (`queryRenderedFeatures()`; the items with a `filter` for a definition legend). A layer whose renderer can't query its features (raster, Three.js, deck.gl) keeps all its items when visible.

## Ordering

`LayerManager` owns the business layer order: a layer takes its place when `add(definition, { position })` is called (on top by default), not when it finishes loading, and every rendering is placed accordingly — see [Architecture](/packages/maplibre-engine/architecture#layer-order). `getLayersOrder()` (bottom to top), `moveLayer(id, position)` (`'top'`, `'bottom'`, `{ above }`, `{ below }`), `setLayersOrder(ids)`.
