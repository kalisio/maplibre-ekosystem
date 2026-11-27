/* global requestAnimationFrame, cancelAnimationFrame */
/**
 * @file SelectManager.js
 * @description Click selection of rendered features.
 *
 * `SelectManager` doesn't know about layers: it is given a `pick(point)`
 * function (by `MapEngine`, backed by `LayerManager.pickFeatures()`) which
 * returns the features of the interactive layers under a screen position.
 * On click it emits typed events on the bus — so that VueJS can react to the
 * selection without ever manipulating MapLibre directly — highlights the
 * clicked feature through MapLibre `feature-state` (`['feature-state',
 * 'selected']` can be used in styles), and notifies an optional
 * `onFeatureClick` callback (used by `MapEngine` to open the feature popup).
 */

/**
 * @typedef {Object} PickedFeature
 * @property {string} layerId - business layer id
 * @property {Object} feature - GeoJSON feature
 * @property {string} [source] - MapLibre source id, when rendered by MapLibre
 * @property {string} [sourceLayer] - layer of a vector tile source
 *
 * @typedef {Object} FeatureClickEvent
 * @property {string} layerId - business id of the layer of the top-most feature
 * @property {Object} feature - top-most clicked feature (GeoJSON)
 * @property {Object} properties - shortcut to `feature.properties`
 * @property {{ layerId: string, feature: Object }[]} features - every feature under the click, top-most first
 * @property {[number, number]} lngLat - geographic position of the click
 * @property {[number, number]} point - screen position of the click, in pixels relative to the map container
 */

export class SelectManager {
  /** @type {import('maplibre-gl').Map} */
  _map

  /** @type {{ emit: (event: string, data?: *) => void }} */
  _eventBus

  /** @type {(point: { x: number, y: number }) => PickedFeature[]} */
  _pick

  /** @type {((event: FeatureClickEvent) => void) | null} */
  _onFeatureClick

  /**
   * Currently highlighted features.
   * @type {{ source: string, sourceLayer?: string, id: string | number }[]}
   */
  _selected = []

  /** Whether the cursor turns into a pointer over interactive features */
  _hoverCursor = true

  /** When disabled, clicks only emit `'map:click'` (no picking, selection or callback) */
  _enabled = true

  /** Pending `requestAnimationFrame` id of the hover check */
  _hoverFrame = null

  /** Last mouse position, checked on the next animation frame */
  _hoverPoint = null

  /**
   * @param {import('maplibre-gl').Map} map - internal `maplibregl.Map` instance
   * @param {{ emit: (event: string, data?: *) => void }} eventBus - shared event bus of the engine
   * @param {Object} [options]
   * @param {(point: { x: number, y: number }) => PickedFeature[]} [options.pick] - returns the
   *   interactive features under a screen position, top-most first
   * @param {(event: FeatureClickEvent) => void} [options.onFeatureClick] - called after `'feature:click'` is emitted
   * @param {boolean} [options.hoverCursor=true] - pointer cursor over interactive features
   */
  constructor (map, eventBus, { pick = () => [], onFeatureClick = null, hoverCursor = true } = {}) {
    this._map = map
    this._eventBus = eventBus
    this._pick = pick
    this._onFeatureClick = onFeatureClick
    this._hoverCursor = hoverCursor

    this._clickHandler = this._onMapClick.bind(this)
    this._moveHandler = this._onMouseMove.bind(this)
    this._map.on('click', this._clickHandler)
    this._map.on('mousemove', this._moveHandler)
  }

  // ── Activation ─────────────────────────────────────────────────────────────

  /**
   * Suspends (or resumes) feature picking — e.g. while the host application
   * uses map clicks for a tool of its own. While disabled, every click emits
   * `'map:click'` and the selection is cleared.
   * @param {boolean} enabled
   */
  setEnabled (enabled) {
    this._enabled = !!enabled
    if (!this._enabled) {
      this.clearSelection()
      this._map.getCanvasContainer().style.cursor = ''
    }
  }

  /** @returns {boolean} */
  isEnabled () {
    return this._enabled
  }

  // ── Selection Access ───────────────────────────────────────────────────────

  /**
   * @returns {(string | number)[]} identifiers of the selected features
   */
  getSelection () {
    return this._selected.map(entry => entry.id)
  }

  /** @returns {boolean} */
  hasSelection () {
    return this._selected.length > 0
  }

  // ── Selection Operations ───────────────────────────────────────────────────

  /**
   * Deselects all features and removes the visual highlight.
   * @emits `'select:changed'` (only if something was selected)
   */
  clearSelection () {
    if (!this.hasSelection()) return
    const layerIds = [...new Set(this._selected.map(entry => entry.source))]
    this._unhighlight()
    this._eventBus.emit('select:changed', { selectedIds: [], layerIds })
  }

  /**
   * Selects features by id (programmatic selection).
   * @param {(string | number)[]} featureIds
   * @param {string[]} layerIds - layers (i.e. sources) holding the features
   * @param {boolean} [append=false] - add to the selection instead of replacing it
   * @emits `'select:changed'`
   */
  selectById (featureIds, layerIds, append = false) {
    if (!append) this._unhighlight()
    for (const source of layerIds) {
      for (const id of featureIds) this._highlight(source, id)
    }
    this._eventBus.emit('select:changed', {
      selectedIds: this.getSelection().map(String),
      layerIds
    })
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  /**
   * Releases listeners and resources. Called by `MapEngine.destroy()`.
   */
  destroy () {
    this._map.off('click', this._clickHandler)
    this._map.off('mousemove', this._moveHandler)
    if (this._hoverFrame !== null) cancelAnimationFrame(this._hoverFrame)
    this._selected = []
  }

  // ── Private Methods ────────────────────────────────────────────────────────

  /**
   * @param {import('maplibre-gl').MapMouseEvent} e
   * @emits `'feature:click'` when an interactive feature is clicked, `'map:click'` otherwise
   */
  _onMapClick (e) {
    const lngLat = [e.lngLat.lng, e.lngLat.lat]
    const point = [e.point.x, e.point.y]
    const hits = this._enabled ? this._safePick(e.point) : []

    if (hits.length === 0) {
      this.clearSelection()
      this._eventBus.emit('map:click', { lngLat, point })
      return
    }

    const top = hits[0]
    this._unhighlight()
    if (top.source && top.feature.id !== undefined) {
      this._highlight(top.source, top.feature.id, top.sourceLayer)
      this._eventBus.emit('select:changed', { selectedIds: [String(top.feature.id)], layerIds: [top.layerId] })
    }

    /** @type {FeatureClickEvent} */
    const event = {
      layerId: top.layerId,
      feature: top.feature,
      properties: top.feature.properties ?? {},
      features: hits.map(({ layerId, feature }) => ({ layerId, feature })),
      lngLat,
      point
    }
    this._eventBus.emit('feature:click', event)
    this._onFeatureClick?.(event)
  }

  /**
   * Throttled (one check per animation frame) pointer cursor over interactive features.
   * @param {import('maplibre-gl').MapMouseEvent} e
   */
  _onMouseMove (e) {
    if (!this._hoverCursor || !this._enabled) return
    this._hoverPoint = e.point
    if (this._hoverFrame !== null) return
    this._hoverFrame = requestAnimationFrame(() => {
      this._hoverFrame = null
      const hovering = this._safePick(this._hoverPoint).length > 0
      // On the canvas container, like MapLibre's own 'grab' cursor class
      this._map.getCanvasContainer().style.cursor = hovering ? 'pointer' : ''
    })
  }

  /**
   * @param {{ x: number, y: number }} point
   * @returns {PickedFeature[]}
   */
  _safePick (point) {
    try {
      return this._pick(point) ?? []
    } catch (error) {
      console.error('[SelectManager] Feature picking failed:', error)
      return []
    }
  }

  /**
   * @param {string} source
   * @param {string | number} id
   * @param {string} [sourceLayer] - layer of a vector tile source (required by MapLibre for those)
   */
  _highlight (source, id, sourceLayer) {
    const target = sourceLayer === undefined ? { source, id } : { source, sourceLayer, id }
    try {
      this._map.setFeatureState(target, { selected: true })
      this._selected.push(target)
    } catch (error) {
      // e.g. a source that doesn't support feature-state: selection still reported
      console.warn(`[SelectManager] Cannot highlight feature "${id}" of source "${source}":`, error)
    }
  }

  _unhighlight () {
    for (const target of this._selected) {
      if (this._map.getSource(target.source)) this._map.removeFeatureState(target, 'selected')
    }
    this._selected = []
  }
}
