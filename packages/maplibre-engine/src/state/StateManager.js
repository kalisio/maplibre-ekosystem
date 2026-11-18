/**
 * @file StateManager.js
 * @description Engine-wide state manager of the cartographic engine.
 *
 * Responsibilities (deliberately narrow):
 * - Store the current global time
 * - Store the application default style
 *
 * Everything related to individual layers — the layer registry, business
 * sub-filters, combined MapLibre GL filter composition — is owned by
 * `LayerManager` and each `Layer` (see `../layers/`).
 * StateManager only holds state that is global to the engine, not tied to
 * any single layer.
 */

export class StateManager {
  /**
   * Current global time of the engine.
   * @type {Date | null}
   */
  _currentTime = null

  /**
   * Application default style.
   * @type {Object}
   */
  _appDefaultStyle = null

  // ── Time Management ───────────────────────────────────────────────────────

  /**
   * Updates the global time of the engine.
   * @param {Date} time - new temporal instant
   */
  setTime (time) {
    this._currentTime = time
  }

  /**
   * Returns the current global time.
   * @returns {Date | null}
   */
  getTime () {
    return this._currentTime
  }

  // ── Style Management ──────────────────────────────────────────────────────

  /**
   * Sets the application default style.
   * @param {Object[] | null} style - MapLibre style layers
   */
  setAppDefaultStyle (style) {
    this._appDefaultStyle = style
  }

  /**
   * Returns the application default style.
   * @returns {Object[] | null}
   */
  getAppDefaultStyle () {
    return this._appDefaultStyle
  }
}
