---
title: Interactions
description: Popups, selection and drawing plugins
---

# Interactions

## Overview

The interactions (`src/interactions/`) wrap three independent interaction concerns — popups, selection and drawing — as [`MapEngine` plugins](/packages/maplibre-engine/#plugins), exported by `@kalisio/maplibre-engine`. The application reaches them through `engine.getPlugin(name)` and the engine's event bus; the managers behind them are implementation details.

| Plugin | Name | Installed | API (`engine.getPlugin(name)`) |
|---|---|---|---|
| `popupsPlugin()` | `'popups'` | by default | `open`, `update`, `moveTo`, `close`, `closeAll`, `isOpen`, `getOpenPopupIds` (see [`PopupManager`](#popupmanager)) |
| `selectionPlugin({ popup?, hoverCursor? })` | `'selection'` | by default | `setEnabled`, `isEnabled`, `getSelection`, `clearSelection`, `closeFeaturePopup` (see [`SelectManager`](#selectmanager)) |
| `drawPlugin()` | `'draw'` | opt-in | `setTool`, `stopDrawing`, `getFeatures`, `clearFeatures`, `getActiveTool` (see [`DrawManager`](#drawmanager)) |

A plugin only gets the engine's plugin context (`map`, `events` — the engine's event bus, whose listeners receive `{ type, timestamp, data }` —, `layers: { pickFeatures, getDefinition }`, `getPlugin`, `whenReady`): the interactions don't depend on the layers nor on `MapEngine`. The selection plugin opens the feature popup through the popups plugin, if installed.

## `DrawManager`

Encapsulates [terra-draw](https://github.com/JamesLMilner/terra-draw) for interactive geometric drawing, so the host application never imports terra-draw itself — it only knows business concepts: `setTool('polygon')`, `stopDrawing()`, and `GeoJSON.Feature` objects delivered via events.

Reached via `engine.getPlugin('draw')` (with `drawPlugin()` in the engine plugins), initialized on the map once its style is loaded.

Events: `draw:start` (`{ tool }`), `draw:stop` (`{ features }`).

::: warning Not wired up yet
`DrawManager.initialize()` and `setTool()` contain the intended terra-draw integration commented out (mode list, `finish` handler, etc.) — today, `setTool()` records the active tool and emits `draw:start`, but nothing is actually drawn on the map, and `getFeatures()`/`stopDrawing()` operate on an always-empty `_drawnFeatures` cache. Wiring the actual terra-draw instance is a known TODO, not a bug introduced by the recent refactor.
:::

## `SelectManager`

Handles click selection of rendered features. It doesn't know about layers: the selection plugin gives it a `pick(point)` function (backed by `LayerManager.pickFeatures()`, which only considers the visible clickable layers) and an `onFeatureClick` callback (used to open the feature popup). On click it emits `feature:click` — or `map:click` when nothing is picked — and highlights the clicked feature through MapLibre `feature-state` (`selected: true`). It also shows a pointer cursor over clickable features (one pick per animation frame).

| Method | Description |
|---|---|
| `setEnabled(enabled)` / `isEnabled()` | Suspends feature picking: while disabled, every click emits `map:click` (the selection plugin's `setEnabled()` also closes the feature popup). |
| `selectById(featureIds, layerIds, append?)` | Programmatic selection, with visual highlight (`layerIds` are the sources holding the features). |
| `clearSelection()` | Deselects everything. |
| `getSelection()` / `hasSelection()` | Read the current selection. |

Events: `feature:click` (`{ layerId, feature, properties, features, lngLat, point }`), `map:click` (`{ lngLat, point }`), `select:changed` (`{ selectedIds, layerIds }`). See [`MapEngine`](/packages/maplibre-engine/#feature-click-popup) for the details and the layer configuration.

## Feature popup

`buildFeaturePopupContent(feature, config?, context?)` builds the content of the feature popup: a table of the feature properties, created with DOM APIs and `textContent` only (property values are data and are never interpreted as HTML), or the result of `config.template`. `getFeaturePopupPosition(feature, lngLat)` anchors it on the point itself for point features. `MapEngine` opens it through `PopupManager` under the `'feature'` id.

The default content uses the `kmaplibre-feature-popup`, `kmaplibre-feature-popup__title` and `kmaplibre-feature-popup__properties` CSS classes, so it can be restyled by the host application.

## `PopupManager`

Encapsulates MapLibre `Popup` lifecycle behind a business-identifier-keyed registry, so several popups can be open and updated independently by id.

| Method | Description |
|---|---|
| `open(id, lngLat, content, options?)` | Opens a popup (closing any existing one with the same `id` first). |
| `close(id)` / `closeAll()` | Closes one or all popups. |
| `update(id, content)` | Updates an open popup's content in place. |
| `moveTo(id, lngLat)` | Repositions an open popup. |
| `isOpen(id)` / `getOpenPopupIds()` | Read popup state. |

Events: `popup:open` (`{ popupId, lngLat }`), `popup:close` (`{ popupId }`).
