import { vi, describe, it, expect } from 'vitest'

// The node build of common-graphics needs `sharp`, irrelevant here (icons only)
vi.mock('@kalisio/common-graphics/shapes', () => ({ ShapeFactory: class { has () { return false } } }))

/** Stand-in for the MapLibre map (no WebGL in tests): events, style layers, sources */
class FakeMap {
  static instances = []
  _listeners = {}
  _layers = []
  _sources = new Map()
  removed = false

  constructor (options) {
    this.options = options
    FakeMap.instances.push(this)
  }

  on (type, fn) { (this._listeners[type] ??= []).push(fn) }
  off (type, fn) { this._listeners[type] = (this._listeners[type] ?? []).filter(f => f !== fn) }
  once (type, fn) {
    const wrapper = (event) => { this.off(type, wrapper); fn(event) }
    this.on(type, wrapper)
  }

  fire (type, event) { for (const fn of this._listeners[type] ?? []) fn(event) }
  addControl () {}
  getZoom () { return 5 }
  getCenter () { return { lng: 0, lat: 0 } }
  remove () { this.removed = true }
  getCanvasContainer () { return { style: {} } }
  getLayersOrder () { return this._layers.map(layer => layer.id) }
  getStyle () { return { layers: [...this._layers] } }
  getLayer (id) { return this._layers.find(layer => layer.id === id) }
  addLayer (layer, beforeId) {
    const index = beforeId ? this._layers.findIndex(l => l.id === beforeId) : -1
    if (index === -1) this._layers.push({ ...layer, layout: {} })
    else this._layers.splice(index, 0, { ...layer, layout: {} })
  }

  moveLayer (id, beforeId) {
    const layer = this.getLayer(id)
    this._layers = this._layers.filter(l => l !== layer)
    const index = beforeId ? this._layers.findIndex(l => l.id === beforeId) : -1
    if (index === -1) this._layers.push(layer)
    else this._layers.splice(index, 0, layer)
  }

  removeLayer (id) { this._layers = this._layers.filter(l => l.id !== id) }
  setLayoutProperty (id, key, value) { this.getLayer(id).layout[key] = value }
  setFilter () {}
  addSource (id, source) { this._sources.set(id, { ...source, setData () {} }) }
  getSource (id) { return this._sources.get(id) }
  removeSource (id) { this._sources.delete(id) }
  hasImage () { return true }
  getImage () { return null }
  setMissingStyleImageResolver (resolver) { this.resolveImage = resolver }
  // The live object, updated in place (as MapLibre's)
  _globalState = {}
  getGlobalState () { return this._globalState }
  setGlobalStateProperty (name, value) { this._globalState[name] = value ?? this.options.style?.state?.[name]?.default ?? null }
}

vi.mock('maplibre-gl', async (importOriginal) => ({
  ...await importOriginal(),
  Map: FakeMap,
  NavigationControl: class {},
  ScaleControl: class {}
}))

const { MapEngine, drawPlugin, LayerDefinitionError } = await import('../src/index.js')

/** Engine whose map has loaded its style */
async function createEngine (options = {}) {
  const engine = new MapEngine({}, { style: { version: 8, sources: {}, layers: [] }, ...options })
  FakeMap.instances.at(-1).fire('load')
  await engine.whenReady()
  return engine
}

const tiles = (id, extra = {}) => ({ id, type: 'raster', source: { tiles: [`https://tiles.org/${id}/{z}/{x}/{y}.png`] }, ...extra })

describe('MapEngine plugins', () => {
  it('installs the popups and selection plugins by default', async () => {
    const engine = await createEngine()
    expect(Object.keys(engine.getPlugin('popups'))).toContain('open')
    expect(Object.keys(engine.getPlugin('selection'))).toContain('setEnabled')
    expect(engine.getPlugin('draw')).toBeUndefined()
    expect((await createEngine({ interactions: false })).getPlugin('selection')).toBeUndefined()
  })

  it('sets up engine plugins with a context, and destroys them in reverse order', async () => {
    const calls = []
    const plugin = (name) => ({
      name,
      setup (context) {
        calls.push(['setup', name, Object.keys(context).sort().join(',')])
        return { api: { name }, destroy: () => calls.push(['destroy', name]) }
      }
    })
    const engine = await createEngine({ plugins: [plugin('a'), plugin('b'), drawPlugin()] })
    expect(engine.getPlugin('a')).toEqual({ name: 'a' })
    expect(engine.getPlugin('draw')).toBeDefined()
    expect(calls).toEqual([
      ['setup', 'a', 'events,getPlugin,layers,map,whenReady'],
      ['setup', 'b', 'events,getPlugin,layers,map,whenReady']
    ])
    engine.destroy()
    expect(calls.slice(2)).toEqual([['destroy', 'b'], ['destroy', 'a']])
  })

  it('lets a plugin replace a default one, and contribute layer types', async () => {
    const replacement = { name: 'selection', setup: () => ({ api: { custom: true } }) }
    const layers = {
      name: 'heatmap',
      registerLayers (registry) {
        const adapter = { initialize: async () => {}, isInitialized: () => true, setVisibility () {}, refreshFilters () {}, getStyleLayerIds: () => [], moveBefore () {} }
        registry.registerLayerType({ name: 'heatmap', data: 'external', renderers: { maplibre: () => adapter } })
      }
    }
    const engine = await createEngine({ plugins: [replacement, layers] })
    expect(engine.getPlugin('selection')).toEqual({ custom: true })
    expect(engine.hasPlugin('heatmap')).toBe(true)
    await engine.addLayer({ id: 'h', type: 'heatmap' })
    expect(engine.getLayerOrder()).toEqual(['h'])
  })

  it('rejects invalid plugins before creating a map', () => {
    const count = FakeMap.instances.length
    expect(() => new MapEngine({}, { plugins: [{ name: 'x' }] })).toThrow(/neither a "registerLayers" nor a "setup" hook/)
    expect(() => new MapEngine({}, { plugins: [{ setup () {} }] })).toThrow(/must be an object/)
    expect(() => new MapEngine({}, { plugins: [{ name: 'x', setup () {} }, { name: 'x', setup () {} }] })).toThrow(/given twice/)
    expect(FakeMap.instances.length).toBe(count)
  })
})

describe('MapEngine layers', () => {
  it('waits for the style before adding layers, in the order of the calls', async () => {
    const engine = new MapEngine({}, {})
    const added = []
    engine.on('layer:added', ({ data }) => added.push(data))
    const adding = [engine.addLayer(tiles('a')), engine.addLayer(tiles('b'))]
    FakeMap.instances.at(-1).fire('load')
    await Promise.all(adding)
    expect(engine.getLayerOrder()).toEqual(['a', 'b'])
    expect(added.map(e => [e.layerId, e.layerType, e.renderer])).toEqual([['a', 'raster', 'maplibre'], ['b', 'raster', 'maplibre']])
    expect(engine.getLayerDefinition('a')).toMatchObject({ visible: true, source: { options: {} } })
  })

  it('reports an invalid definition as a layer error', async () => {
    const engine = await createEngine()
    const errors = []
    engine.on('layer:error', ({ data }) => errors.push(data))
    await expect(engine.addLayer({ id: 'old', type: 'vector', activate: false, data: {} })).rejects.toBeInstanceOf(LayerDefinitionError)
    expect(errors[0]).toMatchObject({ layerId: 'old', message: expect.stringMatching(/unknown key "activate"/) })
  })

  it('adds, changes and removes filters, and notifies the application', async () => {
    const engine = await createEngine()
    const events = []
    for (const type of ['filter:added', 'filter:updated', 'filter:removed']) engine.on(type, ({ type, data }) => events.push([type, data]))
    await engine.addLayer({ id: 'v', type: 'vector', source: { data: { type: 'FeatureCollection', features: [] } } })
    await engine.addFilter('v', { id: 'hot', expression: ['>', ['get', 't'], 30] })
    await engine.updateFilter('v', 'hot', { name: 'Hot' })
    const filters = engine.getLayerFilters('v')
    expect(filters).toEqual([{ id: 'hot', name: 'Hot', expression: ['>', ['get', 't'], 30], active: true }])
    expect(Object.isFrozen(filters[0])).toBe(true)
    await engine.removeFilter('v', 'hot')
    await engine.removeFilter('v', 'hot') // already removed: no event
    expect(engine.getLayerFilters('v')).toEqual([])
    expect(events.map(([type, data]) => [type, data.layerId, data.filter?.id ?? data.filterId])).toEqual([
      ['filter:added', 'v', 'hot'], ['filter:updated', 'v', 'hot'], ['filter:removed', 'v', 'hot']
    ])
    expect(() => engine.addFilter('v', { id: 'x' })).toThrow(LayerDefinitionError)
    expect(engine.getLayerFilters('unknown')).toEqual([])
  })

  it('reorders the layers and notifies the application', async () => {
    const engine = await createEngine()
    const orders = []
    engine.on('layer:order', ({ data }) => orders.push(data.order))
    await engine.addLayer(tiles('a'))
    await engine.addLayer(tiles('b'))
    await engine.addLayer(tiles('c'), { position: { below: 'a' } })
    expect(engine.getLayerOrder()).toEqual(['c', 'a', 'b'])
    engine.moveLayer('c', 'top')
    engine.moveLayer('missing', 'top')
    engine.setLayerOrder(['b', 'c', 'a'])
    expect(orders).toEqual([['a', 'b', 'c'], ['b', 'c', 'a']])
    expect(FakeMap.instances.at(-1).getLayersOrder()).toEqual(['b', 'c', 'a'])
  })

  it('has no render mode anymore', async () => {
    const engine = await createEngine()
    expect(engine.setRenderMode).toBeUndefined()
    expect(engine.openPopup).toBeUndefined()
  })
})

describe('MapEngine requests', () => {
  it('sends the requests of the layers through a connection, anonymous by default, with the request options', async () => {
    const calls = []
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      calls.push(String(url))
      return calls.length === 1
        ? new Response(null, { status: 503 })
        : new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 })
    }))
    try {
      const engine = await createEngine({ request: { retries: 1, retryDelay: 0 } })
      await engine.addLayer({ id: 'g', type: 'vector', source: { url: 'https://data.org/points.geojson' } })
      const layer = engine._layerManager.getLayer('g')
      expect(layer.client).toBe(engine._connections.anonymous)
      expect(layer.client.getRequestOptions()).toEqual({ retries: 1, retryDelay: 0 })
      expect(calls).toEqual(['https://data.org/points.geojson', 'https://data.org/points.geojson'])
      expect(layer.getData()).toEqual({ type: 'FeatureCollection', features: [] })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('MapEngine events', () => {
  it('delivers { type, timestamp, data } and unsubscribes through the returned function', async () => {
    const engine = await createEngine()
    const events = []
    const unsubscribe = engine.on('layer:visibility', (event) => events.push(event))
    const once = []
    engine.once('layer:visibility', ({ data }) => once.push(data.visible))
    await engine.addLayer(tiles('a'))
    await engine.setLayerVisibility('a', false)
    unsubscribe()
    await engine.setLayerVisibility('a', true)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ type: 'layer:visibility', timestamp: expect.any(Number), data: { layerId: 'a', visible: false } })
    expect(once).toEqual([false])
  })

  it('gives the plugins the same bus, and rejects subscriptions once destroyed', async () => {
    let events
    const engine = await createEngine({ plugins: [{ name: 'spy', setup (context) { events = context.events } }] })
    const received = []
    events.on('custom:event', ({ data }) => received.push(data))
    engine.on('engine:destroy', () => received.push('destroy'))
    events.emit('custom:event', 42)
    engine.destroy()
    events.emit('custom:event', 43)
    expect(received).toEqual([42, 'destroy'])
    expect(() => engine.on('layer:added', () => {})).toThrow(/destroyed/)
  })

  it('emits on the event bus of the application, and leaves it alive on destroy', async () => {
    const { EventBus } = await import('@kalisio/common-core/primitives')
    const bus = new EventBus()
    const added = []
    bus.on('layer:added', ({ data }) => added.push(data.layerId))
    const engine = await createEngine({ eventBus: bus })
    await engine.addLayer(tiles('a'))
    engine.destroy()
    expect(added).toEqual(['a'])
    expect(bus.destroyed).toBe(false)
  })
})

describe('MapEngine legend', () => {
  it('returns the legends of the layers, top-most first', async () => {
    const engine = await createEngine()
    await engine.addLayer({ id: 'v', name: 'Vector', type: 'vector', source: { data: { type: 'FeatureCollection', features: [] } }, style: [{ type: 'circle', paint: { 'circle-color': 'blue' } }] })
    await engine.addLayer({ ...tiles('r'), legend: [{ type: 'image', content: { src: 'r.png' } }] })
    const legend = await engine.getLegend()
    expect(legend.map(l => l.layerId)).toEqual(['r', 'v'])
    expect(legend[1].sections[0]).toMatchObject({ type: 'symbols', auto: true })
    expect(await engine.getLayerLegend('r')).toMatchObject({ sections: [{ type: 'image', content: { src: 'r.png' } }] })
  })

  it('tells when the legends change, gathering the changes of the same moment', async () => {
    const engine = await createEngine()
    const changes = []
    engine.on('legend:changed', ({ data }) => changes.push(data))
    await engine.addLayer({ id: 'v', type: 'vector', source: { data: { type: 'FeatureCollection', features: [] } }, filters: [{ id: 'f', expression: ['has', 'x'] }] })
    engine.setFilterActive('v', 'f', false)
    await new Promise(resolve => setTimeout(resolve, 80))
    expect(changes).toEqual([{ layerIds: ['v'], scope: 'all' }])

    const map = FakeMap.instances.at(-1)
    map.fire('moveend')
    await new Promise(resolve => setTimeout(resolve, 80))
    map.fire('moveend')
    await new Promise(resolve => setTimeout(resolve, 80))
    expect(changes.slice(1)).toEqual([{ layerIds: null, scope: 'all' }, { layerIds: null, scope: 'screen' }])
  })

  it('transforms the data values with the function of the application', async () => {
    const transformValues = ({ variable }) => variable === 'temp' ? (value) => value - 273.15 : null
    const engine = await createEngine({ transformValues })
    const data = { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: { temp: 283.15 } }] }
    await engine.addLayer({ id: 'v', type: 'vector', source: { data } })
    expect(engine._layerManager.getLayer('v').getData().features[0].properties.temp).toBeCloseTo(10)
  })

  it('only accepts MapLibre style, and adds images for the icons', async () => {
    const engine = await createEngine()
    await engine.addLayer({ id: 'v', type: 'vector', source: { data: { type: 'FeatureCollection', features: [] } } })
    expect(() => engine.applyStyle('v', { point: { color: 'red' } })).toThrow(/list of MapLibre style layers/)
    expect(() => engine.defineDefaultStyle([{ type: 'raster' }])).toThrow(/can't draw this layer/)
    const map = FakeMap.instances.at(-1)
    map.images = new Map()
    map.hasImage = (id) => map.images.has(id)
    map.addImage = (id, image) => map.images.set(id, image)
    map.updateImage = (id, image) => map.images.set(id, image)
    map.removeImage = (id) => map.images.delete(id)
    engine.addImage('car', { width: 1, height: 1, data: new Uint8Array(4) })
    expect(engine.hasImage('car')).toBe(true)
    engine.removeImage('car')
    expect(engine.hasImage('car')).toBe(false)
  })

  it('adds the images of icon classes, from the sprite, also when the style needs them', async () => {
    const resolveImage = vi.fn(async (id, engine) => { if (id === 'mine') engine.addImage('mine', { width: 1, height: 1, data: new Uint8Array(4) }) })
    const engine = await createEngine({ resolveImage })
    const map = FakeMap.instances.at(-1)
    const sprite = { 'car-solid': { data: { width: 2, height: 2, data: new Uint8Array(16) }, pixelRatio: 2, sdf: true } }
    map.images = new Map()
    map.added = []
    map.getImage = (id) => sprite[id] ?? map.images.get(id)
    map.hasImage = (id) => Boolean(map.getImage(id))
    map.addImage = (id, image, options) => { map.added.push([id, options]); map.images.set(id, { data: image, ...options }) }
    map.removeImage = (id) => map.images.delete(id)
    expect(await engine.addIcon('car', { classes: 'las la-car' })).toBe('car')
    expect(map.added).toEqual([['car', { pixelRatio: 2, sdf: true }]])
    // Without the icon font (node), unknown classes have no image
    expect(await engine.addIcon('las la-unknown')).toBeNull()
    await map.resolveImage('las la-car')
    await map.resolveImage('mine')
    await map.resolveImage('other')
    expect(map.added.map(([id]) => id)).toEqual(['car', 'las la-car', 'mine'])
    expect(resolveImage.mock.calls.map(([id]) => id)).toEqual(['las la-car', 'mine', 'other'])
  })
})

describe('MapEngine global state', () => {
  const style = (state) => ({ version: 8, sources: {}, layers: [], state })

  it('sets the initial values over the defaults of the style, and reads them back', async () => {
    const engine = await createEngine({ style: style({ mode: { default: 'day' } }), globalState: { level: 2 } })
    const map = FakeMap.instances.at(-1)
    map._globalState.mode = 'day' // the defaults MapLibre reads in the style
    expect(engine.getGlobalState()).toEqual({ mode: 'day', level: 2 })
    expect(engine.getGlobalState('level')).toBe(2)
    engine.getGlobalState().level = 99 // a copy
    expect(engine.getGlobalState('level')).toBe(2)
  })

  it('sets variables, reports the layers reading them, and resets a variable to its default', async () => {
    const engine = await createEngine({ style: style({ highlight: { default: 'none' } }) })
    await engine.addLayer({
      id: 'stations',
      type: 'vector',
      source: { data: { type: 'FeatureCollection', features: [] } },
      style: [{ type: 'circle', paint: { 'circle-color': ['match', ['get', 'kind'], ['global-state', 'highlight'], 'red', 'grey'] } }]
    })
    await engine.addLayer({ id: 'other', type: 'vector', source: { data: { type: 'FeatureCollection', features: [] } } })
    const events = []
    engine.on('globalstate:changed', ({ data }) => events.push(data))
    const legends = []
    await new Promise(resolve => setTimeout(resolve, 100)) // the legend changes of the additions
    engine.on('legend:changed', ({ data }) => legends.push(data))

    await engine.setGlobalState('highlight', 'station')
    await engine.setGlobalState({ highlight: 'station', unused: 1 })
    await engine.setGlobalState('highlight', null)
    expect(events).toEqual([
      { values: { highlight: 'station' }, layerIds: ['stations'] },
      { values: { unused: 1 }, layerIds: [] },
      { values: { highlight: 'none' }, layerIds: ['stations'] }
    ])
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(legends).toEqual([{ layerIds: ['stations'], scope: 'all' }])
  })
})
