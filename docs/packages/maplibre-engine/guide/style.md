---
title: Style & legend
description: MapLibre style, icons and shapes, legends
outline: [2, 3]
---

# Style & legend

## Style

The style of a layer is **MapLibre style**: a list of [MapLibre style layers](https://maplibre.org/maplibre-style-spec/layers/), drawn in order, without `id` nor `source` (the engine sets them).

```js
style: [
  { type: 'fill', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': 'green', 'fill-opacity': 0.4 } },
  { type: 'line', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': 'black' } },
  { type: 'circle', filter: ['==', ['geometry-type'], 'Point'],
    paint: { 'circle-color': ['interpolate', ['linear'], ['get', 'temperature'], 255, '#053061', 311, '#a50026'], 'circle-radius': 6 } },
  { type: 'symbol', filter: ['==', ['geometry-type'], 'Point'], layout: { 'icon-image': 'las la-car', 'text-field': ['get', 'name'] } }
]
```

- Values are constants or [MapLibre expressions](https://maplibre.org/maplibre-style-spec/expressions/).
- MapLibre semantics apply: a `line` layer also outlines polygons, a `circle` layer also marks line vertices. Filter on `['geometry-type']` to target one kind of geometry.
- The style is validated with the definition (types, properties, engine keys); `validateStyleLayers(style)` does the same for the application. Another style format must be converted beforehand.

| Layer type | Style layer types | Without style |
|---|---|---|
| `vector`, `vector-tiles` | `fill`, `line`, `symbol`, `circle`, `heatmap`, `fill-extrusion` | the application default (`defineDefaultStyle()`), else red points, lines and polygons |
| `raster`, `hillshade` | `raster`, `hillshade` | MapLibre defaults |
| `field`, `mesh` | `color-relief`: `color-relief-color` is an expression of `['elevation']`, the field value | a blue–white–red ramp over the values |
| `point-cloud` | `circle` (`circle-color`, `circle-radius`, `circle-opacity`, constants or global state) | deck.gl defaults |

### Changing a style

| Method | Effect |
|---|---|
| `defineDefaultStyle(style)` | Style of the `vector` and `vector-tiles` layers without a style of their own. |
| `applyStyle(layerId, style, filterId?)` | Overrides the style of a layer, or of one of its filters. Returns a promise resolved once redrawn. |
| `resetStyle(layerId, filterId?)` | Back to the definition's style. |

A filter style is merged over the layer style, by type: its `paint` and `layout` override those of the layer's first style layer of the same type; style layers of other types are added.

### Global state

A style can read **global state variables** with `['global-state', name]` ([MapLibre global state](https://maplibre.org/maplibre-style-spec/expressions/#global-state)): in paint and layout values, in the filters of its style layers and in the expressions of the layer filters. The style is written once; the variables drive it afterwards (a threshold, a highlighted category, a display mode), without applying it again.

```js
const engine = new MapEngine(container, { style, globalState: { minLevel: 1 } })
await engine.addLayer({
  id: 'stations',
  type: 'vector',
  source: { url: '/stations.geojson' },
  style: [{
    type: 'circle',
    filter: ['>=', ['get', 'level'], ['global-state', 'minLevel']],
    paint: { 'circle-color': ['case', ['==', ['get', 'kind'], ['global-state', 'highlight']], 'red', 'grey'] }
  }]
})
engine.setGlobalState('highlight', 'station')
engine.setGlobalState({ minLevel: 2, highlight: null }) // null: back to the default
```

| Method | Effect |
|---|---|
| `setGlobalState(name, value)` / `setGlobalState({ name: value })` | Sets variables (JSON-like values; `null` resets to the default of the style's `state`). Returns a promise resolved once the layers are updated; emits `globalstate:changed` when a value changed. |
| `getGlobalState(name?)` | A variable, or a copy of all of them (defaults of the style's `state` included). |

- Initial values: the `state` of the base map style (`{ name: { default } }`), overridden by the `globalState` engine option.
- MapLibre redraws its own layers. The Three.js and deck.gl renderings and the field color ramps reading a changed variable are restyled, and the legends of the layers reading it are updated.
- The variables are shared by the whole map: prefix a variable meant for one layer (`'stations:highlight'`).
- A change is cheap in a `paint` value. In a `layout` value or a filter, MapLibre recomputes the tiles concerned, and the Three.js and deck.gl layers reading it are rebuilt: fine for an interaction, not for an animation.

### Renderer support

MapLibre draws the style as is. The other renderers draw what they can, and ignore the rest with a warning logged once:

| Renderer | Draws | Ignores |
|---|---|---|
| `threejs` | circle, line and fill colors/opacities, circle radius, outlines; data-driven values; filters and time window | icons, point outlines, line widths ≠ 1 px, text, dashes… |
| `deckgl` point clouds | `circle-color`, `circle-radius`, `circle-opacity` (constants, or expressions of the global state only) | expressions of the features or the zoom, other style layers |
| `deckgl` meshes | the `color-relief` layer | other style layers |

## Icons and shapes

`icon-image` names an image: from the base map sprite, or added by the application.

```js
await engine.addShape('station', { shape: 'circle', color: '#00a9ce', radius: 10, icon: { classes: 'las la-broadcast-tower', color: 'white' } })
await engine.addIcon('las la-car', { color: '#333' })
engine.addImage('logo', imageBitmap)
```

- `addShape(id, options)` draws a `@kalisio/common-graphics` shape (`ShapeFactory` options); the legend draws it as the shape.
- `addIcon(id, { classes = id, color?, size = 24 })` uses the sprite image of the same name (`'las la-car'` → `car-solid`), else the glyph of the icon font loaded by the page. Without `color`, the icon is colored by `icon-color`.
- A name made of icon classes works directly in a style (`'icon-image': 'las la-car'`): the image is made when needed.
- Other missing images go to the `resolveImage(id, engine)` engine option, e.g. `(id, engine) => shapes[id] && engine.addShape(id, shapes[id])`.

## Legend

```js
const legend = await engine.getLegend()                    // every layer with a legend
engine.on('legend:changed', async () => {
  render(await engine.getLegend({ scope: 'screen' }))      // only what is displayed
})
```

Legends are returned in the **KDK legend format**, top-most layer first: `{ layerId, name, visible, sections }`. Each symbol also comes with its `svg`, for applications that don't use the KDK components.

A layer's legend comes from, in order:

1. **its definition** — `legend`: a list of KDK sections, kept as is (`false`: no legend). An item may carry a `filter` (MapLibre expression) tying it to its features for the screen scope;
2. **its renderer** — a `field` layer gets a `gradient` section: its color scale, domain and units;
3. **its style** — a `vector` or `vector-tiles` layer gets one group per filter, one item per geometry kind, and one item per class when a value is a `match`, `step` or `interpolate` on a feature property. Items carry `property`, `value` or `range` so the application can write its own labels.

```js
legend: [{
  type: 'symbols',
  label: 'Legend.OBSERVATIONS',                  // passed through (i18n keys)
  content: {
    observations: [{ label: 'Legend.MEASUREMENT', symbol: { 'media/KShape': { options: { shape: 'circle', color: '#00a9ce', radius: 10 } } }, filter: ['!', ['get', 'old']] }],
    exceptions: [{ label: 'Legend.OLD_MEASUREMENT', symbol: { 'media/KShape': { options: { shape: 'circle', color: 'black', radius: 10 } } }, filter: ['get', 'old'] }]
  }
}]
```

**Scopes.** `'all'` (default): every item, hidden layers included. `'screen'`: visible layers within their zoom range, active filters, and only the items whose features are in view. Raster, Three.js and deck.gl layers keep all their items when visible.

`legend:changed` gathers the changes of the same moment (layer added, shown, reordered, filter toggled, style applied, data loaded, view moved). Its `scope` is `'screen'` when only the screen legend may have changed.

::: info Not described
`case` expressions and colors read from the data can't be turned into legend items: a warning suggests writing a `legend`.
:::
