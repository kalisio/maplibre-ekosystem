---
title: Interactions
description: Feature click, popups, probing and drawing
outline: [2, 3]
---

# Interactions

Interactions are engine plugins, reached with `engine.getPlugin(name)`:

| Plugin | Name | Installed |
|---|---|---|
| `popupsPlugin()` | `'popups'` | by default |
| `selectionPlugin({ popup?, hoverCursor? })` | `'selection'` | by default |
| `drawPlugin()` | `'draw'` | opt-in |

Pass a plugin of the same name in `plugins` to configure it, or `interactions: false` to drop both defaults.

## Feature click

A layer is clickable when its definition sets `interaction: { clickable: true }` or a popup (`clickable: false` always wins). Clicking one of its features:

1. emits `feature:click` with `{ layerId, feature, properties, features, lngLat, point }` (top-most feature first);
2. sets the `selected` feature-state, usable in the style: `['feature-state', 'selected']`;
3. opens the layer popup, if any.

A click elsewhere emits `map:click` and closes the popup. The cursor is a pointer over clickable features.

```js
engine.on('feature:click', ({ data: { layerId, properties } }) => openDetails(layerId, properties))
engine.setLayerClickable('roads', true)
engine.getFeaturesAt([x, y])            // [{ layerId, feature }], top-most first
```

::: info MapLibre renderings only
Three.js and deck.gl renderings are not clickable yet.
:::

### Feature popup

```js
const engine = new MapEngine(container, { popup: { maxWidth: '400px' } })   // default configuration

await engine.addLayer({
  id: 'cities', type: 'vector', source: { data },
  interaction: { popup: { title: 'name', properties: ['population', { key: 'zip', label: 'Zip code' }] } }
})
```

| `interaction.popup` | Result |
|---|---|
| not set | the engine default (`popup` option), none by default |
| `false` | none |
| `true` | the default configuration |
| object | merged over the default configuration |

| Key | Description |
|---|---|
| `title` | Property shown as title, or `(feature) => string`. |
| `properties` | Properties to list, as keys or `{ key, label }`. All by default. |
| `template` | `(feature, { layerId, lngLat }) => string \| HTMLElement`: custom content. A string is inserted as HTML: **escape the data**. |
| `maxWidth`, `className`, `offset`, `anchor`, `closeButton` | MapLibre popup options. |

The default content only uses `textContent`, and can be restyled with the `kmaplibre-feature-popup` CSS classes (`__title`, `__properties`).

### Tools using map clicks

A tool of the application (probe, measure…) can take over the clicks: `getPlugin('selection').setEnabled(false)`. While disabled, every click emits `map:click`, no feature is selected and no popup opens.

## Popups

Generic popups, identified by an application id, through `getPlugin('popups')`:

| Method | Description |
|---|---|
| `open(id, lngLat, content, options?)` | `content`: an `HTMLElement` or an HTML string (escape the data). Replaces a popup with the same id. |
| `update(id, content)` | No-op if the popup was closed meanwhile: safe for asynchronous results. |
| `moveTo(id, lngLat)`, `close(id)`, `closeAll()`, `isOpen(id)`, `getOpenPopupIds()` | |

They emit `popup:open` and `popup:close`; the feature popup uses the `'feature'` id (`FEATURE_POPUP_ID`).

## Probing

Layers backed by Kazarr can be probed: the values of their dataset at a position, for the layer's current time and level.

```js
const popups = engine.getPlugin('popups')
engine.getPlugin('selection').setEnabled(false)

engine.on('map:click', async ({ data: { lngLat } }) => {
  popups.open('probe', lngLat, 'Loading…')
  const { values } = await engine.probe('arpege', lngLat)   // [{ name, value, label?, units? }]
  popups.update('probe', values.map(v => `${v.label ?? v.name}: ${v.value} ${v.units ?? ''}`).join('<br>'))
})
```

`getProbeableLayers()` lists the probeable layers. `probe(layerId, lngLat, options?, { signal }?)` accepts request overrides (`variable`, `level`, `time`) and an `AbortSignal`. The example application implements a complete probe tool.

## Drawing

With `drawPlugin()`: `getPlugin('draw').setTool('polygon')`, `stopDrawing()`, `getFeatures()`, `clearFeatures()`, `getActiveTool()`; events `draw:start` (`{ tool }`) and `draw:stop` (`{ features }`).

::: warning Not available yet
The terra-draw integration is not wired: the API and events exist, but nothing is drawn on the map.
:::
