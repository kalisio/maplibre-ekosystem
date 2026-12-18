---
title: Architecture
description: Internal design of the engine, for contributors
outline: [2, 3]
---

# Architecture

This page is for contributors: how the engine is built internally. Using the engine doesn't require it.

## Source layout

| Folder | Content |
|---|---|
| `src/MapEngine.js`, `src/index.js` | The facade, the public exports. |
| `src/state/`, `src/connections/` | Global state (time, default style); `HttpClient`, `auth`, `ConnectionRegistry`. |
| `src/layers/` | `LayerManager`, `LayerRegistry`, `Layer`, the definition schema, the core plugin. |
| `src/data/` | Providers (GeoJSON, Kazarr), KML plugin, value transformation, units, field domains. |
| `src/renderers/` | `LayerAdapter`; `maplibre/` (core), `three/` and `deckgl/` (plugins). |
| `src/style/`, `src/legend/` | Style validation, model, evaluation, images; legends. |
| `src/interactions/` | Popups, selection and drawing plugins. |

## Overview

```mermaid
flowchart TB
    Engine["MapEngine"] -->|"read-only context"| LM["LayerManager"]
    Engine --> Bus["event bus (public)"]
    Engine --> Conn["ConnectionRegistry"]
    LM --> Reg["LayerRegistry<br/>types · renderers · providers · services"]
    LM --> L["Layer (business state)"]
    L --> P["Provider (data)"]
    L --> A["LayerAdapter (rendering)"]
    A -.-> S["shared services<br/>Three.js scene · deck.gl overlay"]
```

Principles:

- **`Layer` owns the state, `LayerAdapter` only renders.** A `Layer` holds the normalized definition, provider and data, filters, time, style overrides and visibility, and pushes them to exactly one adapter through no-op-by-default hooks (`setVisibility`, `setData`, `refreshFilters`, `setTime`, `applyStyle`, `getBounds`, `getStyleLayerIds`, `moveBefore`, `destroy`). Adapters never read business state elsewhere, e.g. filters come from `layer.getFilters()`, not from the definition.
- **Narrow contexts.** `MapEngine` gives `LayerManager` a frozen context (`map`, `getTime()`, `getAppDefaultStyle()`, `getGlobalState()`), never the `StateManager`. Each `Layer` gets a frozen layer context (adds `getService(name)`, `getBeforeId(layerId)`). The layers don't depend on `MapEngine`.
- **The core never imports a plugin.** Three.js, deck.gl and loaders.gl are only referenced from their sub-paths; plugins register into the `LayerRegistry`.
- **What / where / who.** `type` (representation), `source` (resolved to a provider by `source.format`) and `renderer` are independent: a Kazarr dataset can be drawn as `vector` or `field`, features by MapLibre or Three.js, without special cases.

## Registry

`LayerManager` owns a `LayerRegistry`, filled by the core plugin, then by the application's plugins:

- **layer types** — `registerLayerType({ name, data, datasetFormat?, temporalStrategy?, renderers, defaultRenderer?, keys?, validate?, styleTypes?, defaultStyle? })`. `data` is `'dataset'` (the `Layer` holds the data, inline or through a provider), `'stream'` (the adapter requests what it needs through the provider) or `'external'` (the rendering library loads the url itself);
- **renderers** — `registerRenderer(type, name, create)`, e.g. `'threejs'` for `vector`;
- **providers** — `registerProvider(format, (definition, { client }) => provider)`;
- **services** — `registerService(name, create)`: per-map shared resources, created lazily on the first `context.getService(name)`, destroyed with the manager.

## Data and requests

Providers send every request through the layer's connection (`client.fetch()`): the named or matching `HttpClient`, else `ConnectionRegistry.anonymous`, so every request gets the requester's retries. Adapters whose library fetches by itself use `layer.client` (deck.gl: `loadOptions.core.fetch`). MapLibre's requests go through `MapEngine`'s `transformRequest`.

A superseded provider response is discarded; provider options are merged across loads (a level survives a time change); a load requested while hidden is caught up when shown.

## Style

`Layer.getStyleLayers(filterId)` gives the MapLibre style layers to draw (filter style merged by type). MapLibre adapters add them as is (`toMapLibreLayer()`) and restyle in place (`_restyle()`). Other renderers and the legend read a neutral view, `Layer.getStyleModel(filterId)` (`readStyleModel()`: `point`, `line`, `polygon`, `raster`, `field`), translated in `three/style.js` and `deckgl/style.js`. Expressions are evaluated with `@maplibre/maplibre-gl-style-spec` (`style/evaluator.js`), only loaded by the plugins and by expression-based field ramps, so it stays out of 2D bundles.

**Global state.** The values of `['global-state', name]` are MapLibre's own object (`map.getGlobalState()`, updated in place), given to the layers through their context (`Layer.getGlobalState()`); the evaluator compiles expressions and filters with it, so they read the current values. `setGlobalState()` sets the variables on the map, then `LayerManager.globalStateChanged(names)` asks each layer: a layer reading one of them (`Layer.getGlobalStateRefs()`: its style, its filters' expressions and styles, its legend) is restyled when its adapter evaluates the style itself (`LayerAdapter.evaluatesGlobalState`: `false` for the MapLibre adapters, which MapLibre redraws; `true` otherwise and for the field color ramps), and its legend is reported changed.

## Layer order

`LayerManager` keeps the order (`_order`, bottom to top), assigned when `add()` is called. Two adapter hooks follow it:

- **insertion** — before `_initialize()`, the adapter gets `_insertBeforeId`: the bottom-most style layer of the first rendered layer above, else `layersBeforeId`;
- **moves** — `_restack()` (after a move, removal, addition or first display) walks top to bottom and calls `moveBefore(beforeId)`. MapLibre adapters move their style layers as a block, deck.gl uses the layer `beforeId`, Three.js moves the shared scene layer.

## Shared services

- **`ThreeJsSceneManager`** — one `THREE.Scene` drawn by one MapLibre custom layer; a change asks for one frame (no continuous repaint).
- **`DeckGlManager`** — one interleaved `MapLibreOverlay`, always given the full layer set.

Both register their MapLibre layer or control on their first content only: hooking a second renderer into MapLibre's WebGL context too early was observed to leave the base map black until the next repaint.

## Events

- **Public bus** (`new EventBus()` from `@kalisio/common-core/primitives`), owned by `MapEngine` unless supplied by the application, given to plugins as `context.events`. Nothing internal is emitted on it.
- **MapLibre's bus** (`map.fire()`), for internal notifications, names in `INTERNAL_EVENTS` (currently only `LAYER_DATA_UPDATED`, unused).

## Known limitations

- One custom layer per Three.js layer (sharing the renderer) is planned, to give each its own place in the order.
- Three.js and deck.gl picking (`LayerAdapter.pick(point)` is the hook).
- No custom renderer handles the globe projection.
- `DrawManager` is a stub until terra-draw is wired.
