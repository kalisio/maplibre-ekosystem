/**
 * @file ThreeJsSceneManager.js
 * @description Owns the single `THREE.Scene` and the custom MapLibre `'3d'`
 * layer that renders it every frame, symmetrical to `DeckGlManager`.
 *
 * Registered as the `'threejs'` service by `threeJsPlugin()` and instantiated
 * lazily, once per map, by `LayerManager` on first use. Every
 * `ThreeJsLayerAdapter` calls `setGroup()`/`setGroupVisibility()`/
 * `removeGroup()` on it instead of managing its own Three.js scene/renderer,
 * so multiple 3D layers share the same WebGL renderer, camera and lighting.
 */
import * as THREE from 'three'

export const SCENE_MANAGER_LAYER_ID = 'internal:threejs-scene-manager'

export class ThreeJsSceneManager {
  _map

  /**
   * Named Three.js groups added to the scene, keyed by business layer id.
   * @type {Map<string, THREE.Group>}
   */
  _groups = new Map()

  /**
   * Requested visibility of each group, kept separately so that it survives
   * a group being replaced (`setGroup()` on new data) or set before it exists.
   * @type {Map<string, boolean>}
   */
  _visibility = new Map()

  /**
   * Lazily-created Three.js objects (renderer, scene, camera, lights, ground
   * plane) that depend on the WebGL context handed to `onAdd()`, keyed by name.
   * @type {Map<string, Object>}
   */
  _threeObjects = new Map()

  /**
   * Whether the custom `'3d'` MapLibre layer has been registered yet.
   * Created lazily, on the first `setGroup()` call — not in the constructor
   * (the manager itself may exist before any group is added). Adding
   * a custom `'3d'` layer immediately hooks a second `WebGLRenderer` into the
   * same GL context as MapLibre's own renderer, and its `render` callback
   * calls `renderer.resetState()` on every frame MapLibre draws from that
   * point on — even with an empty scene. Depending on
   * exactly when MapLibre first paints the base style's tiles relative to
   * this custom layer's own `onAdd`/first `render` call (a race, so it
   * doesn't reproduce on every reload), this can leave the base map
   * rendering black until something forces a full repaint (e.g. a pitch
   * change) — deferring registration until a 3D layer actually exists avoids
   * the race entirely. `DeckGlManager` defers its own overlay creation the
   * same way, for the same reason.
   * @type {boolean}
   */
  _layerAdded = false

  /**
   * @param {import('maplibre-gl').Map} map
   */
  constructor (map) {
    this._map = map
  }

  /**
   * Registers the custom MapLibre `'3d'` rendering-mode layer that owns the
   * Three.js renderer/scene/camera and re-renders them on every frame
   * MapLibre draws, if not already registered. Nothing is animated: MapLibre
   * only draws a frame when the view changes, or when the scene changes
   * (`_changed()`); a continuous repaint would redraw the whole map 60 times
   * per second, layers hidden or not. See the `_layerAdded` field doc above
   * for why this is deferred instead of happening in the constructor.
   * @param {string} [beforeId] - style layer to insert it before (its place in the layer order)
   */
  _ensureLayer (beforeId) {
    if (this._layerAdded) return
    this._layerAdded = true

    const map = this._map
    map.addLayer({
      id: SCENE_MANAGER_LAYER_ID,
      type: 'custom',
      renderingMode: '3d',
      onAdd: (map, gl) => {
        this._three('renderer', new THREE.WebGLRenderer({
          canvas: map.getCanvas(),
          context: gl,
          antialias: true
        }))
        this._three('renderer').autoClear = false // Don't clear the canvas before each render, as MapLibre GL JS will handle it
        const scene = new THREE.Scene()
        this._three('scene', scene)

        this._three('camera', new THREE.Camera())

        const directionalLight = new THREE.DirectionalLight(0xffffff)
        directionalLight.position.set(0, -70, 100).normalize()
        scene.add(directionalLight)
        this._three('directionalLight', directionalLight)

        // MapLibre's own basemap (2D tiles) writes nothing to the depth
        // buffer: it's drawn with the painter's algorithm, not depth
        // testing. Without this plane, no Three.js scene object can be
        // partially occluded by the "ground" (e.g. a box sitting on the ground would
        // always render in full even when its bottom half is below z = 0).
        // An invisible plane (colorWrite: false) is added here that writes
        // only to the depth buffer, to stand in for the ground.
        const groundPlane = this._createGroundPlane()
        scene.add(groundPlane)
        this._three('groundPlane', groundPlane)
      },
      render: (gl, options) => {
        // MapLibre >= 5 passes an object (`defaultProjectionData.mainMatrix`), older versions the matrix itself
        const matrix = options?.defaultProjectionData?.mainMatrix ?? options?.modelViewProjectionMatrix ?? options
        this._three('camera').projectionMatrix = new THREE.Matrix4().fromArray(matrix)
        // Reset the state of the renderer to avoid issues with MapLibre GL JS state
        this._three('renderer').resetState()
        this._three('renderer').render(this._three('scene'), this._three('camera'))
      }
    }, beforeId && map.getLayer(beforeId) ? beforeId : undefined)
  }

  /**
   * After a change of the scene: the custom layer is only drawn while a group
   * is visible (no Three.js render nor state reset per frame otherwise), and
   * MapLibre draws a new frame.
   */
  _changed () {
    if (!this.getStyleLayerId()) return
    const visible = [...this._groups.keys()].some(name => this._visibility.get(name) ?? true)
    const visibility = visible ? 'visible' : 'none'
    if (this._map.getLayoutProperty(SCENE_MANAGER_LAYER_ID, 'visibility') !== visibility) {
      this._map.setLayoutProperty(SCENE_MANAGER_LAYER_ID, 'visibility', visibility)
    }
    this._map.triggerRepaint()
  }

  /**
   * Adds (or replaces) a named group in the shared scene, registering the
   * custom `'3d'` layer first if this is the first group ever added.
   * @param {string} name - business layer id
   * @param {THREE.Group} group
   * @param {string} [beforeId] - where to insert the custom layer if it doesn't exist yet
   */
  setGroup (name, group, beforeId) {
    this._ensureLayer(beforeId)
    const existingGroup = this._groups.get(name)
    this._groups.set(name, group)
    if (existingGroup) {
      this._three('scene').remove(existingGroup)
    }
    // The camera used here has no valid matrixWorld (only its
    // projectionMatrix is populated, from the MapLibre matrix), so
    // Three.js's frustum culling can't be trusted: an object can be
    // wrongly dropped from rendering (as happened with the ground plane,
    // which vanished silently). It's disabled for every object in this
    // group rather than fixed case by case.
    group.visible = this._visibility.get(name) ?? true
    group.traverse((object) => {
      object.frustumCulled = false
    })
    this._three('scene').add(group)
    this._changed()
  }

  /**
   * Removes a named group from the scene entirely.
   * Called by `ThreeJsLayerAdapter.destroy()` so a removed layer doesn't
   * leave its geometry behind in the shared Three.js scene.
   * @param {string} name
   */
  removeGroup (name) {
    const group = this._groups.get(name)
    if (!group) return
    this._three('scene').remove(group)
    this._groups.delete(name)
    this._visibility.delete(name)
    this._changed()
  }

  /**
   * Toggles the visibility of one named group without touching the others.
   * @param {string} name
   * @param {boolean} visible
   */
  setGroupVisibility (name, visible) {
    this._visibility.set(name, visible)
    const group = this._groups.get(name)
    if (group) group.visible = visible
    this._changed()
  }

  /**
   * Builds the invisible depth-only ground plane described in the comment
   * below.
   * @returns {THREE.Mesh}
   */
  // Invisible plane covering the whole normalized Mercator space (0 to 1
  // in X/Y), at z = 0. It draws no color but writes its depth, which lets
  // 3D objects be correctly occluded by
  // the "ground" via depthTest.
  _createGroundPlane () {
    // Oversized (beyond [0,1]) as a safety margin, e.g. for objects whose
    // origin sits near the edges of the Mercator window.
    const geometry = new THREE.PlaneGeometry(3, 3)
    const material = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
      depthTest: true,
      // The Three.js camera here has no valid matrixWorld (only its
      // projectionMatrix is populated, from the MapLibre matrix), so which
      // side of the plane it sits on can't be known for sure. Without
      // DoubleSide, a wrong-facing normal would simply make the plane
      // disappear (back-face culling) and the depth buffer would never be
      // written to.
      side: THREE.DoubleSide
    })
    const plane = new THREE.Mesh(geometry, material)
    plane.position.set(0.5, 0.5, 0)
    plane.renderOrder = -1 // ensure it renders before the objects that depend on it
    // Three.js's frustum culling relies on camera.matrixWorldInverse,
    // which stays at identity here (only projectionMatrix is updated from
    // MapLibre): the test could therefore wrongly cull this plane. It's
    // disabled to guarantee the plane always renders.
    plane.frustumCulled = false
    return plane
  }

  /**
   * Getter/setter for the lazily-created Three.js objects in `_threeObjects`
   * (`'renderer'`, `'scene'`, `'camera'`, `'directionalLight'`, `'groundPlane'`).
   * @param {string} name
   * @param {Object} [value] - if provided, stores it under `name` before returning it
   * @returns {Object}
   */
  _three (name, value = null) {
    if (value) {
      this._threeObjects.set(name, value)
    }
    return this._threeObjects.get(name)
  }

  /**
   * @returns {string | null} id of the custom MapLibre layer drawing the scene, once added
   */
  getStyleLayerId () {
    return this._layerAdded && this._map.getLayer(SCENE_MANAGER_LAYER_ID) ? SCENE_MANAGER_LAYER_ID : null
  }

  /**
   * Moves the custom layer drawing the whole scene right before a style layer
   * (on top if undefined). The scene is a single MapLibre layer: all the
   * Three.js layers share one position in the layer order.
   * @param {string | undefined} beforeId
   */
  moveBefore (beforeId) {
    if (!this.getStyleLayerId()) return
    const order = this._map.getLayersOrder()
    if (order[order.indexOf(SCENE_MANAGER_LAYER_ID) + 1] === beforeId) return
    this._map.moveLayer(SCENE_MANAGER_LAYER_ID, beforeId)
  }

  /**
   * Removes the custom layer and every group. Called by `LayerManager.destroy()`.
   */
  destroy () {
    for (const name of this._groups.keys()) this.removeGroup(name)
    this._visibility.clear()
    if (this._layerAdded && this._map.getLayer(SCENE_MANAGER_LAYER_ID)) {
      this._map.removeLayer(SCENE_MANAGER_LAYER_ID)
    }
    this._layerAdded = false
    this._threeObjects.clear()
  }
}
