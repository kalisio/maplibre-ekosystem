---
title: API reference
description: MapEngine options, methods, events and exports
outline: [2, 3]
---

# API reference

## Constructor

```js
new MapEngine(container: HTMLElement, options?)
```

| Option | Default | Description |
|---|---|---|
| `style` | MapLibre demo style | Base map style (url or object). |
| `center`, `zoom`, `minZoom`, `maxZoom` | `[0, 0]`, `2` | Initial view. |
| `navigationControl`, `scaleControl` | `true`, `false` | MapLibre controls. |
| `plugins` | `[]` | Renderers, formats and engine features, see [Plugins](#plugins). |
| `interactions` | `true` | Installs the popups and selection plugins. |
| `popup` | `false` | Default feature popup configuration, see [Interactions](../guide/interactions#feature-popup). |
| `layersBeforeId` | — | Base map style layer the business layers stay below. |
| `connections` | — | `{ [name]: HttpClient }`, see [Connections](../guide/connections). |
| `request` | `{ retries: 2 }` | Default retries and timeout of the connections. |
| `transformRequest` | — | MapLibre `transformRequest`, applied after the connections. |
| `transformValues` | — | Value transformation, see [Gridded fields](../guide/fields#units-and-value-transformation). |
| `resolveImage` | — | `(id, engine) => …`: makes the images a style names but the map lacks. |
| `globalState` | — | `{ [name]: value }`: initial values of the global state variables, over the defaults of the style's `state`, see [Global state](../guide/style#global-state). |
| `eventBus` | own bus | Application bus (`createEventBus()` of `@kalisio/common-core/runtime`), left alive by `destroy()`. |

## Methods

### Lifecycle

| Method | Description |
|---|---|
| `whenReady()` | Promise resolved when the map style is loaded (`engine:ready`). |
| `destroy()` | Releases plugins, layers and shared resources, removes the map. Emits `engine:destroy` first. |
| `resize()` | To call when the container size changes. |
| `on(event, cb)` / `once(event, cb)` / `off(event, cb)` | Event subscription; `on` and `once` return an unsubscribe function. |
| `getPlugin(name)` / `hasPlugin(name)` | API of an engine plugin. |

### Layers

| Method | Description |
|---|---|
| `addLayer(definition, { position }?)` | Promise; rejects with a `LayerDefinitionError` or the loading error. |
| `removeLayer(id)` / `setLayerVisibility(id, visible)` | |
| `getLayerDefinition(id)` | Normalized, frozen definition. |
| `getLayerOrder()` / `moveLayer(id, position)` / `setLayerOrder(ids)` | `position`: `'top'`, `'bottom'`, `{ above }`, `{ below }`. |
| `setLayerClickable(id, clickable)` / `getFeaturesAt([x, y])` | See [Interactions](../guide/interactions). |
| `setLayerLevel(id, level)` | Vertical level of a Kazarr layer. |
| `getVariables(id)` / `getCoordinates(id)` / `getCoordinate(id, name)` / `getTimeBounds(id)` | Kazarr dataset metadata (promises). |
| `getProbeableLayers()` / `probe(id, lngLat, options?, { signal }?)` | See [Probing](../guide/interactions#probing). |

### Time and filters

| Method | Description |
|---|---|
| `setTime(time, ids?)` | Applies a time to every temporal layer, or to `ids`. |
| `setFilterActive(layerId, filterId, active)` | |
| `addFilter(layerId, filter, { position }?)` / `updateFilter(layerId, filterId, changes)` / `removeFilter(layerId, filterId)` | Promises resolved once redrawn; invalid filters throw a `LayerDefinitionError`. |
| `getLayerFilters(layerId)` | Current filters (the definition keeps the initial ones). |

### Style, images and legend

| Method | Description |
|---|---|
| `defineDefaultStyle(style)` / `applyStyle(layerId, style, filterId?)` / `resetStyle(layerId, filterId?)` | See [Style](../guide/style#changing-a-style). |
| `addImage(id, image, { sdf }?)` / `hasImage(id)` / `removeImage(id)` | Images for `icon-image`. |
| `addShape(id, options, { pixelRatio }?)` / `addIcon(id, options?)` | See [Icons and shapes](../guide/style#icons-and-shapes). |
| `getLegend({ scope }?)` / `getLayerLegend(id, { scope }?)` | Promises, KDK legend format. |
| `setGlobalState(name, value)` / `setGlobalState({ name: value })` / `getGlobalState(name?)` | Variables read by `['global-state', name]`, see [Global state](../guide/style#global-state). `setGlobalState` returns a promise resolved once the layers are updated. |

### Connections and navigation

| Method | Description |
|---|---|
| `registerConnection(name, client)` / `getConnection(name)` | |
| `flyTo(lon, lat, zoom?, options?)`, `flyToLayer(id, options?)`, `fitBounds(bounds, options?)`, `getBounds()`, `setZoom()`, `getZoom()`, `setCenter(lon, lat)`, `getCenter()` | Thin wrappers around MapLibre. |

## Plugins

| Plugin | From | Name | API |
|---|---|---|---|
| `popupsPlugin()` | `@kalisio/maplibre-engine` | `'popups'` | `open`, `update`, `moveTo`, `close`, `closeAll`, `isOpen`, `getOpenPopupIds` |
| `selectionPlugin({ popup?, hoverCursor? })` | `@kalisio/maplibre-engine` | `'selection'` | `setEnabled`, `isEnabled`, `getSelection`, `clearSelection`, `closeFeaturePopup` |
| `drawPlugin()` | `@kalisio/maplibre-engine` | `'draw'` | `setTool`, `stopDrawing`, `getFeatures`, `clearFeatures`, `getActiveTool` |
| `threeJsPlugin()` | `…/three` | | `renderer: 'threejs'` |
| `deckGlPlugin()` | `…/deckgl` | | `point-cloud`, `mesh` types |
| `kmlPlugin()` | `…/kml` | | `kml` format |

## Events

Listeners receive `{ type, timestamp, data }`; the payload below is `data`. Listeners are called synchronously; a throwing listener is logged without affecting the others.

| Event | Payload | When |
|---|---|---|
| `engine:ready` | — | The map is loaded. |
| `engine:destroy` | — | `destroy()` was called, before teardown. |
| `engine:error` | `{ message, cause? }` | MapLibre error (including tile errors). |
| `layer:added` / `layer:removed` | `{ layerId, layerType?, renderer? }` | |
| `layer:error` | `{ layerId, message, cause? }` | A layer fails to be added, loaded, restyled or updated. |
| `layer:visibility` | `{ layerId, visible }` | |
| `layer:order` | `{ order }` | The order changed (ids, bottom to top). |
| `time:changed` / `time:applied` | `{ time }` / `{ time, layerIds }` | Before / after the layers are updated. |
| `filter:active` | `{ layerId, filterId, active }` | |
| `filter:added` / `filter:updated` / `filter:removed` | `{ layerId, filter }` / `{ layerId, filterId }` | |
| `feature:click` | `{ layerId, feature, properties, features, lngLat, point }` | A clickable feature is clicked. |
| `map:click` | `{ lngLat, point }` | Any other click. |
| `select:changed` | `{ selectedIds, layerIds }` | |
| `popup:open` / `popup:close` | `{ popupId, lngLat? }` | |
| `map:movestart` / `map:moveend` | `{ center, zoom }` (moveend) | |
| `map:zoomstart` / `map:zoomend` | `{ zoom }` (zoomend) | |
| `globalstate:changed` | `{ values, layerIds }` | `setGlobalState()` changed variables: their new values, the layers reading them. |
| `legend:changed` | `{ layerIds, scope }` | Legends may have changed (`layerIds: null`: all). |
| `connection:unauthorized` | `{ connection, url, status }` | A service still refuses a request (401/403). |
| `draw:start` / `draw:stop` | `{ tool }` / `{ features }` | Drawing plugin. |

## Exports

```js
// Engine
import { MapEngine, HttpClient, auth, popupsPlugin, selectionPlugin, drawPlugin, FEATURE_POPUP_ID } from '@kalisio/maplibre-engine'

// Definitions, style, units (e.g. to validate a form)
import { normalizeLayerDefinition, LayerDefinitionError, inferSourceFormat, getUrlProtocol, TEMPORAL_STRATEGIES,
  validateStyleLayers, mergeStyleLayers, readStyleModel, toMapLibreLayer, DEFAULT_STYLE, STYLE_LAYER_TYPES,
  iconClassesToName, isIconClasses, normalizeUnit } from '@kalisio/maplibre-engine'

// Optional plugins
import { threeJsPlugin } from '@kalisio/maplibre-engine/three'
import { deckGlPlugin } from '@kalisio/maplibre-engine/deckgl'
import { kmlPlugin } from '@kalisio/maplibre-engine/kml'

// Plugin authors, see Under the hood
import { LayerRegistry, Layer, LayerAdapter, MapLibreLayerAdapter, LAYER_ID_SEPARATOR } from '@kalisio/maplibre-engine'
```
