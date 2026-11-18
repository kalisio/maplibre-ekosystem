---
title: Architecture
description: How LayerManager builds and wires up layers internally
---

# Architecture

This page documents the internal design of the layers of `@kalisio/maplibre-engine` — useful when adding a new layer type or debugging why a layer isn't rendering, but not needed to just *use* the engine (see [Layers](/packages/maplibre-engine/layers) for that).

## Source layout

| Folder | Content |
| --- | --- |
| `src/MapEngine.js`, `src/index.js` | the facade and the public exports |
| `src/state/`, `src/connections/` | the engine state (time, default style), the authenticated connections (`HttpClient`, `auth`, `ConnectionRegistry`) |
| `src/layers/` | `LayerManager`, `LayerRegistry`, `Layer`, the definition schema, the core plugin (`corePlugin.js`) |
| `src/data/` | data providers (`providers/`: GeoJSON, Kazarr), formats (`kml/`, optional plugin), values (`transform.js`, `units.js`, `fieldDomain.js`) |
| `src/renderers/` | `LayerAdapter`, and the renderers by library: `maplibre/` (core), `three/` and `deckgl/` (optional plugins) |
| `src/style/`, `src/legend/` | MapLibre style (validation, model, evaluation, images), legends |
| `src/interactions/` | popups, selection, drawing plugins |

The layers don't depend on `MapEngine`: they only get a read-only context from it (see [Context](#context)).

## Core and plugins

The package is split so that an application only installs and bundles the rendering libraries it actually uses:

| Entry point | Contents | Dependencies |
|---|---|---|
| `@kalisio/maplibre-engine` | `LayerManager`, `LayerRegistry`, `Layer`, `LayerAdapter`, the definition schema, and the built-in **core plugin**: `vector`, `raster`, `hillshade`, `field` types drawn by MapLibre (`VectorLayerAdapter`, `MapLibreLayerAdapter`, `GriddedFieldLayerAdapter`), `geojson` and `kazarr` providers | `maplibre-gl`, turf, common-graphics |
| `@kalisio/maplibre-engine/three` | `threeJsPlugin()`: `'threejs'` renderer of `vector` layers, `ThreeJsSceneManager` service | `three` |
| `@kalisio/maplibre-engine/deckgl` | `deckGlPlugin()`: `point-cloud` and `mesh` types (`'deckgl'` renderer), `DeckGlManager` service | `@deck.gl/*`, `@loaders.gl/las` |
| `@kalisio/maplibre-engine/kml` | `kmlPlugin()`: `kml` provider | `@loaders.gl/core`, `@loaders.gl/kml` |

The core entry never imports a plugin: nothing in it references `three`, deck.gl or loaders.gl, so a bundler never pulls them in for an application that doesn't use them. The plugins are given to `MapEngine` through its `plugins` option.

## Layer definition

`LayerManager.add()` first validates and normalizes the definition (`normalizeLayerDefinition()`, `src/layers/definition.js`): unknown keys are errors, defaults are applied (`visible`, `source.options`, `filters[].active`, `interaction`), `source.format` is inferred, and the result is frozen. Every other part of the package only reads the normalized definition. The layer type adds its own keys (`cluster`, `rendering`, `placement`) and checks (`validate()`), see below.

The definition separates **what is drawn** (`type`, the representation), **where the data comes from** (`source`, resolved to a provider by `source.format`) and **who draws it** (`renderer`). A Kazarr dataset can thus be drawn as features (`vector`) or as a gridded field (`field`), and features as MapLibre layers or a Three.js scene, without any special case in the code.

## `LayerRegistry`

Each `LayerManager` owns a `LayerRegistry`, filled by the core plugin then by the plugins given to `MapEngine`. A plugin is a plain object `{ name, registerLayers (registry), setup? (context) }` — `registerLayers` is its layer part, `setup` its engine part (see [`MapEngine` plugins](/packages/maplibre-engine/#plugins)). The registry holds four kinds of entries:

- **Layer types** — `registerLayerType({ name, data, datasetFormat?, temporalStrategy?, renderers, defaultRenderer?, keys?, validate? })`, matched by `definition.type`:
  - `data` tells how the type gets its data: `'dataset'` (the `Layer` holds it — inline `source.data`, or loaded through the provider, asking for `datasetFormat`), `'stream'` (the renderer requests what it needs through the layer's provider, which is required), `'external'` (the rendering library loads `source.url`/`tiles` itself, no provider);
  - `renderers` maps renderer names to adapter factories; `defaultRenderer` (else the first one) is used when `definition.renderer` isn't set;
  - `keys` are the type-specific definition keys, `validate(definition)` returns the type-specific problems.
- **Renderers** — `registerRenderer(typeName, rendererName, create)` adds a renderer to an existing type: this is how the Three.js plugin gives `vector` layers a `'threejs'` renderer.
- **Providers** — `registerProvider(format, create)`, resolved from `source.format`.
- **Services** — `registerService(name, create)`: shared, per-map resources (the Three.js scene, the deck.gl overlay). `LayerManager` instantiates each one lazily the first time an adapter asks for it (`context.getService(name)`), and destroys it with itself.

When a definition needs a layer type, renderer or format provided by a plugin that isn't registered (`point-cloud`, `renderer: 'threejs'`, `kml`...), adding it fails with an error naming the plugin to register instead of silently rendering nothing.

## Connections

`LayerManager` is given a `resolveConnection({ id, connection, url })` function by `MapEngine` (backed by its `ConnectionRegistry`, `src/connections/`), called with the layer's `source.connection` and source url. The resolved connection (an `HttpClient`: the named or matching one, else the anonymous connection of the registry, `ConnectionRegistry.anonymous`, so that every request gets the retries and timeout of the requester of `@kalisio/common-core`) is passed to the provider factory (`registerProvider(format, (definition, { client }) => …)`) and kept on the layer (`layer.client`), for adapters whose rendering library fetches data itself: `DeckGlLayerAdapter` gives it to loaders.gl (`loadOptions.core.fetch`). Providers must send their requests through `client.fetch()` (a `LayerManager` used without engine may give no client: they then use `fetch()`). MapLibre's own requests are covered by `MapEngine`'s `transformRequest`.

## `Layer` vs. `LayerAdapter`

The central idea is a split between **one business layer** and **its renderer**:

- **`Layer`** — one instance per `definition.id`, stored in `LayerManager._layerRegistry`. It owns the whole business state: normalized definition, provider and data, filters, current time, style overrides, visibility, and draws it through exactly one `LayerAdapter`, the one of its renderer.
- **`LayerAdapter`** — a pure renderer for one rendering engine. It owns no business state: `Layer` pushes everything to it through a small set of hooks, all no-ops by default (`setVisibility`, `setData`, `refreshFilters`, `setTime`, `applyStyle`, `getBounds`, `getStyleLayerIds`, `moveBefore`, `destroy`). `_initialize()`, `setTime()` and `applyStyle()` may be asynchronous (they return `void | Promise<void>`): `Layer` waits for them and `LayerManager` reports their failures (`onLayerError`, the `'layer:error'` event of the engine). The other hooks are synchronous.

The business filters are part of that state: `Layer` copies those of the definition and keeps them up to date (`setFilterActive()`, `addFilter()`, `updateFilter()`, `removeFilter()`); renderers read them with `layer.getFilters()`, never from the definition. Toggling a filter calls the adapter's `refreshFilters()`; adding, changing or removing one calls its `applyStyle()`, the MapLibre layers of each filter being rebuilt from `getFilters()` (in place when their ids and types don't change).

An adapter that reacts to events (a MapLibre `moveend`, a DOM `mouseenter`...) with asynchronous work handles its failures itself — event emitters don't wait for their listeners — e.g. `GriddedFieldMeshLayer._refreshInBackground()` logs them.

The style follows the same split. The style of a layer is MapLibre style (a list of MapLibre style layers, see `src/style/model.js`), validated with the definition (`validateStyleLayers()`). `Layer.getStyleLayers(filterId)` gives the style layers drawing the layer (its style, else the application or type default; for a filter, the filter style merged over it by layer type). The MapLibre adapters add them as they are (`_styleLayerSpecs()` → `toMapLibreLayer()`, `src/style/maplibre.js`; `_restyle()` updates them in place or replaces them). The other renderers and the legend read the renderer-neutral view `Layer.getStyleModel(filterId)` (`readStyleModel()`) and translate it in their plugin — `three/style.js` (materials), `deckgl/style.js` (deck.gl props) — evaluating the expressions and filters with `src/style/evaluator.js` (`@maplibre/maplibre-gl-style-spec`, MapLibre's own expression engine), so that a 2D application doesn't bundle it. `src/style/ramp.js` samples a `color-relief` style layer into the color ramp (colors + domain) of the gridded fields and meshes.

```mermaid
classDiagram
    class Layer {
        -definition
        -provider
        -data
        -filters
        -time
        -style overrides
        +initialize()
        +setVisible(visible)
        +loadData(options)
        +setTime(time)
        +setFilterActive(id, active)
        +applyStyle(style, filterId)
        +setLevel(level)
        +moveBefore(beforeId)
        +destroy()
    }
    class LayerAdapter {
        +initialize()
        +setVisibility(visible)
        +setData(data)
        +refreshFilters()
        +setTime(time)
        +applyStyle(style, filterId)
        +getBounds()
        +getStyleLayerIds()
        +moveBefore(beforeId)
        +destroy()
    }
    class MapLibreLayerAdapter
    class VectorLayerAdapter
    class GriddedFieldLayerAdapter
    class ThreeJsLayerAdapter
    class DeckGlLayerAdapter

    LayerAdapter <|-- MapLibreLayerAdapter
    MapLibreLayerAdapter <|-- VectorLayerAdapter
    MapLibreLayerAdapter <|-- GriddedFieldLayerAdapter
    LayerAdapter <|-- ThreeJsLayerAdapter
    LayerAdapter <|-- DeckGlLayerAdapter
    Layer o-- "1" LayerAdapter : renderer
```

Because the state lives on `Layer`:

- **Calls made while a layer initializes are not lost.** `LayerManager.add()` registers the layer before awaiting its initialization, and the state is pushed to the adapter right after its initialization.
- **A hidden layer costs nothing.** A layer added with `visible: false` is only initialized (MapLibre source, first request) when first shown; a dataset load requested while hidden is caught up when the layer is shown. Provider options are merged across loads, so a level selected by `setLevel()` survives a later time change, and a response superseded by a newer request is discarded.

There is no global 2D/3D mode: MapLibre draws everything in perspective (pitch, terrain, extrusions), and each layer is drawn by its renderer whatever the camera.

## Temporal strategies

`Layer.setTime()` applies one of three strategies, from `definition.time.strategy`, else from the layer type (which can look at the provider — `KazarrProvider` declares `timeDependent = true`):

| Strategy | Done by | Mechanism |
|---|---|---|
| `reload` | `Layer` | `loadData()` for the new time, pushed to the adapter through `setData()`. |
| `filter` | the adapter's `refreshFilters()` | The adapter combines its sub-layers' intrinsic filters, the business filters' active state and `Layer.getTemporalFilter()`. |
| `renderer` | the adapter's `setTime()` | Tile url rebuilt from `time.urlTemplate` (`MapLibreLayerAdapter`) or renderer refetch (`GriddedFieldLayerAdapter`). |

## Context

`LayerManager` receives a frozen, read-only engine context from `MapEngine` (`map`, `getTime()`, `getAppDefaultStyle()`) — never the `StateManager` itself. It gives every `Layer` an equally frozen layer context (`map`, `getTime()`, `getAppDefaultStyle()`, `getService(name)`, `getBeforeId(layerId)`), which adapters read through their layer (`this._context`). Neither can reach the layer registry or other layers.

## Layer order

`LayerManager` owns the business layer order (`_order`, bottom to top). A layer takes its place when `add()` is called — on top, or at `position` — so concurrent `addLayer()` calls stack in call order, whatever the order their (asynchronous) initializations complete in.

The renderings follow it through two adapter hooks:

- **Insertion** — before `_initialize()`, the adapter gets `_insertBeforeId`: the bottom-most style layer of the first layer above it that is already rendered (`getStyleLayerIds()`), else the base `beforeId` (`MapEngine`'s `layersBeforeId`, e.g. the base map labels), else none (on top). `MapLibreLayerAdapter._addStyleLayer()` inserts every style layer there, so a layer that loads late (or is shown for the first time) slips in at its place.
- **Moves** — `moveLayer()`, `setLayersOrder()`, a removal, an addition or a first display call `_restack()`: from top to bottom, each layer moves its rendering right before the layer above it (`moveBefore(beforeId)`, a no-op when already in place). `MapLibreLayerAdapter` moves its style layers as one block; `DeckGlLayerAdapter` sets the deck.gl layer's `beforeId` (deck.gl groups interleaved layers by `beforeId` in custom style layers); `ThreeJsLayerAdapter` moves the shared scene layer.

::: warning Three.js scene
The Three.js scene is drawn by a single MapLibre custom layer shared by every `'threejs'` layer: they share one position in the order (the one of the bottom-most of them). One custom layer per Three.js layer, sharing the renderer, is the planned evolution.
:::

## The shared services

Content drawn by a third-party library is not created ad hoc by each layer — the plugins register per-map services owning the shared rendering resources:

- **`ThreeJsSceneManager`** (`'threejs'` service) — owns the single `THREE.Scene` and the custom MapLibre `'3d'` layer that renders it with each frame MapLibre draws. Nothing is animated: a change of the scene asks MapLibre for one new frame (no continuous repaint), and the custom layer is hidden while no group is visible. `ThreeJsLayerAdapter` calls `setGroup()` / `setGroupVisibility()` / `removeGroup()` / `moveBefore()` on it. The requested visibility of a group is kept when its group is replaced by new data; a hidden layer isn't rebuilt on zoom (it is when shown again).
- **`DeckGlManager`** (`'deckgl'` service) — owns the single deck.gl `MapLibreOverlay` control (interleaved) and always calls `setProps({ layers })` with the full current set, so several deck.gl layers coexist.

::: tip Lazy by design
Both services are only created when a matching layer first needs them, and they defer registering their MapLibre layer/control until their first content (`setGroup()` / `setLayer()`). Each of them hooks a second renderer into MapLibre's own WebGL context; doing that before any layer/camera activity has been observed to leave the base map rendering black until the next full repaint (a timing race against MapLibre's own first paint). Deferring avoids paying that cost for apps that never add such a layer, and avoids the race for apps that do.
:::

## The internal event bus

Two distinct event channels exist in the engine, on purpose:

- **The engine's event bus** (`createEventBus()` of `@kalisio/common-core/runtime`, owned by `MapEngine`) — the *public* contract, exposed to the host application via `MapEngine.on()`/`once()`/`off()` and to the plugins via `context.events`. Nothing internal is emitted on it.
- **MapLibre's native event bus** (`map.fire()`/`map.on()`) — for *internal* notifications between engine subsystems. Names are centralized in `INTERNAL_EVENTS` to avoid a silent typo turning a listener into dead code.

| Event | Fired by | Consumed by |
|---|---|---|
| `INTERNAL_EVENTS.LAYER_DATA_UPDATED` | `Layer.loadData()`, after a provider fetch resolves | Not consumed yet — available for a future "loading" indicator or cache invalidation hook |

## Removal & cleanup

`LayerManager.remove(id)` calls `layer.destroy()`, which calls `destroy()` on its adapter if initialized (and discards any in-flight provider response):

- `MapLibreLayerAdapter`/`VectorLayerAdapter`/`GriddedFieldLayerAdapter` remove their MapLibre sources/layers (and, for vector, DOM cluster markers and the hull source; for gridded fields, the protocol registration).
- `ThreeJsLayerAdapter` calls `ThreeJsSceneManager.removeGroup(id)`.
- `DeckGlLayerAdapter` calls `DeckGlManager.removeLayer(id)`.

`MapEngine.destroy()` calls `LayerManager.destroy()`, which destroys every layer then every service (custom Three.js layer, deck.gl overlay).

## Writing a plugin

```js
import { MapLibreLayerAdapter } from '@kalisio/maplibre-engine'

class HeatmapAdapter extends MapLibreLayerAdapter {
  _initialize () {
    this._map.addSource(this._id, { type: 'geojson', data: this._layer.getData() ?? { type: 'FeatureCollection', features: [] } })
    // The style layer (MapLibre style), at the layer's place in the layer
    // order, tracked for visibility, moves, restyles and removal
    this._addStyledLayers()
  }

  setData (data) { this._map.getSource(this._id)?.setData(data) }
}

export const heatmapPlugin = () => ({
  name: 'heatmap',
  registerLayers (registry) {
    registry.registerLayerType({
      name: 'heatmap',
      data: 'dataset',            // inline GeoJSON, or a file through the 'geojson' provider
      datasetFormat: 'geojson',
      styleTypes: ['heatmap'],                                  // MapLibre layer types its style can have
      defaultStyle: [{ type: 'heatmap', paint: { 'heatmap-radius': 20 } }],
      renderers: { maplibre: (layer) => new HeatmapAdapter(layer) },
      validate: (definition) => definition.source.data || definition.source.url ? [] : ['a heatmap needs "source.data" or "source.url"']
    })
  }
})

// new MapEngine(container, { plugins: [heatmapPlugin()] })
// engine.addLayer({ id: 'density', type: 'heatmap', source: { url: 'https://example.com/points.geojson' } })
// engine.applyStyle('density', [{ type: 'heatmap', paint: { 'heatmap-intensity': 2 } }])
```

Extending `MapLibreLayerAdapter` gives the visibility, ordering (`getStyleLayerIds()`, `moveBefore()`) and removal of the style layers for free; an adapter extending `LayerAdapter` directly implements the hooks it needs.
