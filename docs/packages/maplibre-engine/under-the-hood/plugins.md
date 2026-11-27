---
title: Writing a plugin
description: Add a layer type, renderer, data provider or engine feature
---

# Writing a plugin

A plugin is a plain object given to `MapEngine` in `plugins`:

```js
{
  name: 'my-plugin',
  registerLayers (registry) { /* layer types, renderers, providers, services */ },
  setup (context) { return { api, destroy } }   // engine feature
}
```

- `registerLayers(registry)` — see the [registry](./architecture#registry).
- `setup(context)` — `context` is `{ map, events: { on, once, off, emit }, layers: { pickFeatures(point), getDefinition(id) }, getPlugin(name), whenReady() }`. The returned `api` is what `engine.getPlugin(name)` gives the application.

## Example: a heatmap layer type

```js
import { MapLibreLayerAdapter } from '@kalisio/maplibre-engine'

class HeatmapAdapter extends MapLibreLayerAdapter {
  _initialize () {
    this._map.addSource(this._id, { type: 'geojson', data: this._layer.getData() ?? { type: 'FeatureCollection', features: [] } })
    this._addStyledLayers()   // at the layer's place in the order, tracked for visibility, moves, restyles, removal
  }

  setData (data) { this._map.getSource(this._id)?.setData(data) }
}

export const heatmapPlugin = () => ({
  name: 'heatmap',
  registerLayers (registry) {
    registry.registerLayerType({
      name: 'heatmap',
      data: 'dataset',
      datasetFormat: 'geojson',
      styleTypes: ['heatmap'],
      defaultStyle: [{ type: 'heatmap', paint: { 'heatmap-radius': 20 } }],
      renderers: { maplibre: (layer) => new HeatmapAdapter(layer) },
      validate: (definition) => definition.source.data || definition.source.url ? [] : ['a heatmap needs "source.data" or "source.url"']
    })
  }
})
```

```js
const engine = new MapEngine(container, { plugins: [heatmapPlugin()] })
await engine.addLayer({ id: 'density', type: 'heatmap', source: { url: 'https://example.com/points.geojson' } })
```

Extending `MapLibreLayerAdapter` gives visibility, ordering and removal for free. An adapter extending `LayerAdapter` directly implements the hooks it needs; `_initialize()`, `setTime()` and `applyStyle()` may return a promise, whose failure is reported as `layer:error`. Asynchronous work started from map or DOM events must handle its own failures.

## Guidelines

- Import heavy libraries only from the plugin, never from the core.
- Send requests through the provider's `client.fetch()` to get authentication and retries.
- Keep business state in `Layer`; read it through the layer (`getData()`, `getFilters()`, `getStyleLayers()`, `getStyleModel()`).
