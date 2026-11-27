---
title: maplibre-engine
description: Kalisio map engine based on MapLibre
---

# maplibre-engine

_Kalisio map engine based on MapLibre: layers, styles, legends, interactions_

## Overview

`@kalisio/maplibre-engine` displays business layers on a [MapLibre GL JS](https://maplibre.org/) map from plain, serializable **layer definitions**: what to draw, from which source, with which style, filters and time behaviour. The application talks to a single object, `MapEngine`, and never handles MapLibre, Three.js or deck.gl directly.

```mermaid
flowchart LR
    App["Application"] -->|"layer definitions · time · filters · styles"| Engine["MapEngine"]
    Engine -->|"events · legends · probes"| App
    Engine --> MapLibre["MapLibre (2D, core)"]
    Engine -.-> Three["Three.js (plugin)"]
    Engine -.-> Deck["deck.gl (plugin)"]
```

What it covers:

- **Layers**: GeoJSON/KML features (styled, filtered, clustered), vector tiles (MVT, e.g. Martin), raster tiles and WMS, hillshade, gridded fields served by Kazarr, point clouds and meshes.
- **Style**: MapLibre style everywhere, translated for the other renderers.
- **Time**: one current time applied to every temporal layer.
- **Legends**: computed from the definitions or from the styles.
- **Interactions**: feature click and popups, probing, drawing.
- **Connections**: authenticated requests, retries and timeouts.

## Installation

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

Out of the box the engine only renders what MapLibre renders. Other renderers and heavy formats are optional plugins on their own sub-path, so a 2D application never installs nor bundles them:

| Plugin | Import from | Adds | Install |
|---|---|---|---|
| `threeJsPlugin()` | `@kalisio/maplibre-engine/three` | `renderer: 'threejs'` for `vector` layers | `three` |
| `deckGlPlugin()` | `@kalisio/maplibre-engine/deckgl` | `point-cloud` and `mesh` layers | `@deck.gl/core`, `/layers`, `/geo-layers`, `/mesh-layers`, `/maplibre` (≥ 9.3), `@loaders.gl/las` |
| `kmlPlugin()` | `@kalisio/maplibre-engine/kml` | KML data | `@loaders.gl/core`, `@loaders.gl/kml` |

Adding a layer that needs a missing plugin fails with an error naming the plugin.

## Quick start

```js
import { MapEngine } from '@kalisio/maplibre-engine'

const engine = new MapEngine(container, {
  style: 'https://demotiles.maplibre.org/style.json',
  center: [2.35, 48.85],
  zoom: 10
})

await engine.addLayer({
  id: 'cities',
  type: 'vector',
  source: { url: 'https://example.com/cities.geojson' },
  style: [{ type: 'circle', paint: { 'circle-color': '#e74c3c', 'circle-radius': 6 } }],
  interaction: { popup: { title: 'name' } }
})

engine.on('feature:click', ({ data }) => console.log(data.properties))

// When the host component unmounts
engine.destroy()
```

## Key ideas

- **Definitions, not code.** A layer is a JSON-like object. It is validated strictly: an unknown key or a wrong value is reported at once, with every problem listed.
- **MapLibre style as the only style format.** Another format must be converted by the application before reaching the engine.
- **One renderer per layer.** Each layer is drawn by the renderer of its type (or the one it names), whatever the camera pitch. There is no global 2D/3D mode.
- **The application owns business concerns.** Login, unit conversion, the legend display or the probe tool stay in the application: the engine gives it hooks and data.
- **One public channel.** Everything the application needs to observe goes through `engine.on()`.

## Next steps

- [Layers](./guide/layers): the layer definition, layer types, time, filters, order.
- [Style & legend](./guide/style): styling layers, icons and shapes, legends.
- [Interactions](./guide/interactions): click, popups, probe, drawing.
- [Connections](./guide/connections): authentication, retries and timeouts.
- [Gridded fields](./guide/fields): Kazarr data, color scales, units.
- [API reference](./reference/api): every option, method and event.
- [Under the hood](./under-the-hood/architecture): internal design, [writing a plugin](./under-the-hood/plugins).

The repository's `examples/maplibre-engine` application uses most of these features (`pnpm dev` in that folder).
