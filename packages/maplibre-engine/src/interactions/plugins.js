/**
 * @file plugins.js
 * @description The interactions, as `MapEngine` plugins (see
 * `@kalisio/maplibre-engine`). A plugin's `setup(context)` receives:
 *
 * - `map`: the MapLibre map
 * - `events`: the engine's public event bus (`on`, `once`, `off`, `emit`), created
 *   by `new EventBus()` of `@kalisio/common-core/primitives`: listeners receive
 *   `{ type, timestamp, data }`
 * - `layers`: `{ pickFeatures(point), getDefinition(id) }`, the business layers
 * - `getPlugin(name)`: the API of another plugin, if installed
 * - `whenReady()`: resolved once the map style is loaded
 *
 * and returns `{ api, destroy }`; the application reaches the `api` through
 * `engine.getPlugin(name)`.
 *
 * `popupsPlugin()` and `selectionPlugin()` are installed by default by
 * `MapEngine` (unless `options.interactions` is `false`); `drawPlugin()` is
 * opt-in.
 */
import { PopupManager } from './PopupManager.js'
import { SelectManager } from './SelectManager.js'
import { DrawManager } from './DrawManager.js'
import { buildFeaturePopupContent, getFeaturePopupPosition } from './featurePopup.js'

/** Id of the (single) popup opened on feature click, in the `'popups'` plugin */
export const FEATURE_POPUP_ID = 'feature'

/**
 * Named popups on the map.
 *
 * API (`engine.getPlugin('popups')`): `open(id, lngLat, content, options)`,
 * `update(id, content)`, `moveTo(id, lngLat)`, `close(id)`, `closeAll()`,
 * `isOpen(id)`, `getOpenPopupIds()`. A string content is inserted as HTML:
 * escape any data in it, or pass an `HTMLElement`.
 *
 * Events: `'popup:open'` `{ popupId, lngLat }`, `'popup:close'` `{ popupId }`.
 * @returns {Object} the plugin
 */
export function popupsPlugin () {
  return {
    name: 'popups',
    setup ({ map, events }) {
      const manager = new PopupManager(map, events)
      return {
        api: {
          open: (id, lngLat, content, options) => manager.open(id, lngLat, content, options),
          update: (id, content) => manager.update(id, content),
          moveTo: (id, lngLat) => manager.moveTo(id, lngLat),
          close: (id) => manager.close(id),
          closeAll: () => manager.closeAll(),
          isOpen: (id) => manager.isOpen(id),
          getOpenPopupIds: () => manager.getOpenPopupIds()
        },
        destroy: () => manager.destroy()
      }
    }
  }
}

/**
 * Feature clicks on the clickable layers (`interaction.clickable`): selection
 * highlight (`selected` feature-state), pointer cursor, and the feature popup
 * of the layer (`interaction.popup`, else the default given here), opened
 * through the `'popups'` plugin.
 *
 * API (`engine.getPlugin('selection')`): `setEnabled(enabled)` (while
 * disabled, every click is a `'map:click'` — for tools using map clicks:
 * probe, measure...), `isEnabled()`, `getSelection()`, `clearSelection()`,
 * `closeFeaturePopup()`.
 *
 * Events: `'feature:click'` `{ layerId, feature, properties, features, lngLat, point }`,
 * `'map:click'` `{ lngLat, point }`, `'select:changed'` `{ selectedIds, layerIds }`.
 *
 * @param {Object} [options]
 * @param {boolean | Object} [options.popup=false] - default feature popup of the clickable
 *   layers that don't set `interaction.popup` (`true` or a configuration, see
 *   `buildFeaturePopupContent()`)
 * @param {boolean} [options.hoverCursor=true] - pointer cursor over clickable features
 * @returns {Object} the plugin
 */
export function selectionPlugin ({ popup = false, hoverCursor = true } = {}) {
  return {
    name: 'selection',
    setup ({ map, events, layers, getPlugin }) {
      /**
       * `interaction.popup` of the layer: `false` disables it, `true` uses the
       * defaults, an object is merged over them; when not set, the defaults.
       * @returns {Object | null} configuration, `null` if no popup
       */
      const resolvePopupConfig = (layerId) => {
        const layerPopup = layers.getDefinition(layerId)?.interaction?.popup ?? null
        if (layerPopup === false) return null
        if (layerPopup === null) {
          if (!popup) return null
          return popup === true ? {} : { ...popup }
        }
        return {
          ...(popup && popup !== true ? popup : {}),
          ...(layerPopup === true ? {} : layerPopup)
        }
      }

      const openFeaturePopup = ({ layerId, feature, lngLat }) => {
        const popups = getPlugin('popups')
        const config = popups && resolvePopupConfig(layerId)
        if (!config) return
        const content = buildFeaturePopupContent(feature, config, { layerId, lngLat })
        if (content === null || content === undefined || content === '') return
        popups.open(FEATURE_POPUP_ID, getFeaturePopupPosition(feature, lngLat), content, {
          maxWidth: config.maxWidth ?? '320px',
          className: config.className,
          offset: config.offset,
          anchor: config.anchor,
          closeButton: config.closeButton
        })
      }

      const closeFeaturePopup = () => getPlugin('popups')?.close(FEATURE_POPUP_ID)

      const manager = new SelectManager(map, events, {
        pick: (point) => layers.pickFeatures(point),
        onFeatureClick: openFeaturePopup,
        hoverCursor
      })

      return {
        api: {
          setEnabled (enabled) {
            manager.setEnabled(enabled)
            if (!enabled) closeFeaturePopup()
          },
          isEnabled: () => manager.isEnabled(),
          getSelection: () => manager.getSelection(),
          clearSelection: () => manager.clearSelection(),
          closeFeaturePopup
        },
        destroy: () => manager.destroy()
      }
    }
  }
}

/**
 * Drawing tools (placeholder: terra-draw integration to come, see `DrawManager`).
 *
 * API (`engine.getPlugin('draw')`): `setTool(toolName, options)`,
 * `stopDrawing()`, `getFeatures()`, `clearFeatures()`, `getActiveTool()`.
 *
 * Events: `'draw:start'` `{ tool }`, `'draw:stop'` `{ features }`.
 * @returns {Object} the plugin
 */
export function drawPlugin () {
  return {
    name: 'draw',
    setup ({ map, events, whenReady }) {
      const manager = new DrawManager(events)
      let destroyed = false
      whenReady().then(() => { if (!destroyed) manager.initialize(map) })
      return {
        api: {
          setTool: (toolName, options) => manager.setTool(toolName, options),
          stopDrawing: () => manager.stopDrawing(),
          getFeatures: () => manager.getFeatures(),
          clearFeatures: () => manager.clearFeatures(),
          getActiveTool: () => manager.getActiveTool()
        },
        destroy: () => {
          destroyed = true
          manager.destroy()
        }
      }
    }
  }
}
