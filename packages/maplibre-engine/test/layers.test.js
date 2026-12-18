import { vi, describe, it, expect, beforeEach } from 'vitest'

// The node build of common-graphics needs `sharp`, irrelevant here (icons only)
vi.mock('@kalisio/common-graphics/shapes', () => ({ ShapeFactory: class { has () { return false } } }))

const { LayerManager } = await import('../src/layers/LayerManager.js')
const { LayerRegistry } = await import('../src/layers/LayerRegistry.js')
const { LayerAdapter } = await import('../src/renderers/LayerAdapter.js')
const { MapLibreLayerAdapter } = await import('../src/renderers/maplibre/MapLibreLayerAdapter.js')
const { normalizeLayerDefinition, LayerDefinitionError } = await import('../src/layers/definition.js')
const { validateStyleLayers, mergeStyleLayers, readStyleModel, toMapLibreLayer } = await import('../src/style/index.js')
const { entryKind } = await import('../src/style/model.js')
const { threeJsPlugin } = await import('../src/renderers/three/index.js')
const { kmlPlugin } = await import('../src/data/kml/index.js')
const { deckGlPlugin } = await import('../src/renderers/deckgl/index.js')
const { KazarrProvider } = await import('../src/data/providers/KazarrProvider.js')

// ── Test doubles ─────────────────────────────────────────────────────────────

/**
 * Minimal MapLibre map: events, and a style whose layer order is tracked
 * (`addLayer(spec, beforeId)`, `moveLayer(id, beforeId)`, `getLayersOrder()`).
 */
function createMap ({ styleLayers = [] } = {}) {
  const listeners = {}
  const layers = styleLayers.map(id => ({ id, type: 'background' }))
  const sources = new Map()
  const indexOf = (id) => layers.findIndex(layer => layer.id === id)
  const insert = (layer, beforeId) => {
    const index = beforeId === undefined ? -1 : indexOf(beforeId)
    if (beforeId !== undefined && index === -1) throw new Error(`Unknown beforeId "${beforeId}"`)
    if (index === -1) layers.push(layer)
    else layers.splice(index, 0, layer)
  }
  return {
    fired: [],
    on (type, fn) { (listeners[type] ??= []).push(fn) },
    off (type, fn) { listeners[type] = (listeners[type] ?? []).filter(f => f !== fn) },
    once (type, fn) { this.on(type, fn) },
    fire (type, data) { this.fired.push(type); for (const fn of listeners[type] ?? []) fn(data) },
    getStyle: () => ({ layers: [...layers] }),
    getLayersOrder: () => layers.map(layer => layer.id),
    getLayer: (id) => layers.find(layer => layer.id === id),
    addLayer (layer, beforeId) {
      if (indexOf(layer.id) !== -1) throw new Error(`Layer "${layer.id}" already exists`)
      insert({ ...layer, layout: { ...layer.layout }, paint: { ...layer.paint } }, beforeId)
    },
    moveLayer (id, beforeId) {
      const [layer] = layers.splice(indexOf(id), 1)
      insert(layer, beforeId)
    },
    removeLayer (id) { layers.splice(indexOf(id), 1) },
    setLayoutProperty (id, key, value) { layers[indexOf(id)].layout[key] = value },
    setPaintProperty (id, key, value) {
      if (value === undefined) delete layers[indexOf(id)].paint[key]
      else layers[indexOf(id)].paint[key] = value
    },
    setFilter (id, filter) { layers[indexOf(id)].filter = filter },
    addSource (id, source) { sources.set(id, { ...source, setData (data) { this.data = data } }) },
    getSource: (id) => sources.get(id),
    removeSource (id) { sources.delete(id) },
    hasImage: () => true,
    addImage () {},
    queryRenderedFeatures: vi.fn(() => [])
  }
}

function createEngineContext (map, state = {}) {
  return Object.freeze({
    map,
    getTime: () => state.time ?? null,
    getAppDefaultStyle: () => null
  })
}

/** Adapter recording every call made by its Layer */
class RecordingAdapter extends LayerAdapter {
  calls = []
  _initialize () { this.calls.push(['initialize']) }
  setVisibility (visible) { this.calls.push(['setVisibility', visible]) }
  setData (data) { this.calls.push(['setData', data]) }
  refreshFilters () {
    const active = this._layer.getFilters().map(f => `${f.id}:${f.active}`)
    this.calls.push(['refreshFilters', active.join(','), this._layer.getTemporalFilter()])
  }

  setTime (time) { this.calls.push(['setTime', time]) }
  applyStyle (style, filterId) { this.calls.push(['applyStyle', style, filterId]) }
  destroy () { this.calls.push(['destroy']) }
  count (name) { return this.calls.filter(c => c[0] === name).length }
  last (name) { return this.calls.filter(c => c[0] === name).at(-1) }
}

function createProvider () {
  const provider = {
    requests: [],
    timeDependent: true,
    async get (options) {
      provider.requests.push(options)
      return { type: 'FeatureCollection', features: [], request: provider.requests.length }
    }
  }
  return provider
}

/** Plugin registering a `'fake'` dataset layer type (provider format `'fake'`) with two recording renderers */
function fakePlugin (provider, typeOptions = {}) {
  return {
    name: 'fake',
    registerLayers (registry) {
      registry.registerProvider('fake', () => provider)
      registry.registerLayerType({
        name: 'fake',
        datasetFormat: 'geojson',
        temporalStrategy: (definition, p) => p?.timeDependent ? 'reload' : 'filter',
        renderers: {
          main: (layer) => new RecordingAdapter(layer),
          other: (layer) => new RecordingAdapter(layer)
        },
        ...typeOptions
      })
    }
  }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

// ── Definition schema ────────────────────────────────────────────────────────

describe('layer definition', () => {
  it('normalizes a definition without modifying it', () => {
    const definition = {
      id: 'v',
      type: 'vector',
      source: { url: 'https://example.org/data.geojson' },
      filters: [{ id: 'f', expression: ['==', ['get', 'a'], 1] }],
      interaction: { popup: { title: 'name' } }
    }
    const normalized = normalizeLayerDefinition(definition)
    expect(normalized).toMatchObject({
      visible: true,
      source: { url: 'https://example.org/data.geojson', format: 'geojson', options: {} },
      filters: [{ id: 'f', active: true }],
      time: null,
      interaction: { clickable: true, popup: { title: 'name' } }
    })
    expect(Object.isFrozen(normalized)).toBe(true)
    expect(Object.isFrozen(normalized.source)).toBe(true)
    expect(definition.source.format).toBeUndefined()
    expect(definition.visible).toBeUndefined()
    const options = { level: 850 }
    const withOptions = normalizeLayerDefinition({ id: 'k', type: 'field', source: { url: 'kazarr://h/ds', options } })
    expect(withOptions.source.options).toEqual({ level: 850 })
    expect(Object.isFrozen(options)).toBe(false) // the caller's own object
  })

  it('infers the source format', () => {
    const format = (source) => normalizeLayerDefinition({ id: 'x', type: 'vector', source }).source.format
    expect(format({ url: 'kazarr://localhost:5000/ds' })).toBe('kazarr')
    expect(format({ url: 'https://example.org/a.kml?x=1' })).toBe('kml')
    expect(format({ url: 'https://example.org/cloud.laz' })).toBe('las')
    expect(format({ data: { type: 'FeatureCollection', features: [] } })).toBe('geojson')
    expect(format({ data: { vertices: [], indices: [] } })).toBeUndefined()
    expect(format({ url: 'https://example.org/a', format: 'kml' })).toBe('kml')
  })

  it('rejects the unknown keys, listing every problem', () => {
    let error
    try {
      normalizeLayerDefinition({ id: 'k', type: 'vector', url: 'kazarr://h/ds', colour: 'red', filters: [{ id: 'f', activate: true, expression: [] }] })
    } catch (e) { error = e }
    expect(error).toBeInstanceOf(LayerDefinitionError)
    expect(error.layerId).toBe('k')
    expect(error.problems).toEqual(['unknown key "url"', 'unknown key "colour"', 'unknown key "filters[0].activate"'])
  })

  it('checks the sections', () => {
    const problems = (definition) => {
      try { normalizeLayerDefinition({ id: 'x', type: 't', ...definition }) } catch (e) { return e.problems }
      return []
    }
    expect(problems({ source: { url: 'a', tiles: ['b'] } })).toEqual(['"source" must have only one of data, url, tiles, wms (got url, tiles)'])
    expect(problems({ time: { strategy: 'set-data' } })).toEqual(["\"time.strategy\" must be one of 'reload', 'filter', 'renderer'"])
    expect(problems({ filters: [{ id: 'f', expression: [] }, { id: 'f', expression: [] }] })).toEqual(['duplicate filter id "f"'])
    expect(problems({ interaction: { clickable: false, popup: true } })).toEqual([])
    expect(normalizeLayerDefinition({ id: 'x', type: 't', interaction: { clickable: false, popup: true } }).interaction.clickable).toBe(false)
    expect(normalizeLayerDefinition({ id: 'x', type: 't', time: {} }).time).toEqual({})
  })

  it('applies the type-specific keys and checks when the layer is added', async () => {
    const manager = new LayerManager(createEngineContext(createMap()))
    await expect(manager.add({ id: 'v', type: 'vector' })).rejects.toThrow(/needs a source with one of: "source.data", "source.url"/)
    await expect(manager.add({ id: 'f', type: 'field', source: { url: 'kazarr://h/ds' }, rendering: 'points' })).rejects.toThrow(/"rendering" must be one of/)
    await expect(manager.add({ id: 'r', type: 'raster', source: { tiles: ['t'] }, time: {} })).rejects.toThrow(/time.urlTemplate/)
    await expect(manager.add({ id: 'r', type: 'raster', source: { tiles: ['t'] }, rendering: 'mesh' })).rejects.toThrow(/unknown key "rendering"/)
    expect(manager.getLayersOrder()).toEqual([])
  })
})

// ── Registry ─────────────────────────────────────────────────────────────────

describe('LayerRegistry', () => {
  it('only knows what MapLibre renders by default', () => {
    const registry = new LayerManager(createEngineContext(createMap())).getRegistry()
    for (const name of ['vector', 'raster', 'hillshade', 'field', 'vector-tiles']) {
      const type = registry.resolveLayerType({ id: 'x', type: name })
      expect(Object.keys(type.renderers)).toEqual(['maplibre'])
    }
    expect(registry.getLayerType('vector').data).toBe('dataset')
    expect(registry.getLayerType('field').data).toBe('stream')
    expect(registry.getLayerType('raster').data).toBe('external')
    expect(registry.getLayerType('vector-tiles').data).toBe('external')
    expect(registry.hasProvider('kazarr')).toBe(true)
    expect(registry.hasProvider('geojson')).toBe(true)
  })

  it('explains which plugin is missing', async () => {
    const manager = new LayerManager(createEngineContext(createMap()))
    const vector = { type: 'FeatureCollection', features: [] }
    await expect(manager.add({ id: 'p', type: 'point-cloud', source: { url: 'x' } })).rejects.toThrow(/deckGlPlugin/)
    await expect(manager.add({ id: 't', type: 'vector', renderer: 'threejs', source: { data: vector } })).rejects.toThrow(/threeJsPlugin/)
    await expect(manager.add({ id: 'k', type: 'vector', source: { url: 'https://x.org/a.kml' } })).rejects.toThrow(/kmlPlugin/)
    await expect(manager.add({ id: 'u', type: 'vector', source: { url: 'https://x.org/a' } })).rejects.toThrow(/set "source.format"/)
    await expect(manager.add({ id: 'w', type: 'weird' })).rejects.toThrow(/Unsupported layer type "weird".*Known types: vector, raster, hillshade, vector-tiles, field/)
  })

  it('infers the format of a point cloud from its url', async () => {
    const manager = new LayerManager(createEngineContext(createMap()), { plugins: [deckGlPlugin()] })
    const registry = manager.getRegistry()
    const type = registry.getLayerType('point-cloud')
    const format = (url) => normalizeLayerDefinition({ id: 'p', type: 'point-cloud', source: { url } }, { typeKeys: type.keys, validate: type.validate, inferFormat: type.inferFormat }).source.format
    expect(format('https://x.org/sete/tileset.json')).toBe('3d-tiles')
    expect(format('https://x.org/cloud.laz?token=1')).toBe('las')
  })

  it('checks the deck.gl coordinate system of a mesh', () => {
    const manager = new LayerManager(createEngineContext(createMap()), { plugins: [deckGlPlugin()] })
    const type = manager.getRegistry().getLayerType('mesh')
    const mesh = (placement) => normalizeLayerDefinition({ id: 'm', type: 'mesh', source: { data: { vertices: [0, 0, 0], indices: [0] } }, placement }, { typeKeys: type.keys, validate: type.validate })
    expect(mesh({ origin: [2, 48, 0], coordinateSystem: 'lnglat-offsets' }).placement.coordinateSystem).toBe('lnglat-offsets')
    expect(() => mesh({ coordinateSystem: 2 })).toThrow(/"placement.coordinateSystem" must be one of "default", "lnglat", "meter-offsets"/)
  })

  it('lets plugins add renderers, layer types and providers', () => {
    const manager = new LayerManager(createEngineContext(createMap()), { plugins: [threeJsPlugin(), kmlPlugin(), deckGlPlugin()] })
    const registry = manager.getRegistry()
    expect(Object.keys(registry.getLayerType('vector').renderers)).toEqual(['maplibre', 'threejs'])
    expect(registry.resolveRenderer(registry.getLayerType('vector'), { id: 'v' }).name).toBe('maplibre')
    expect(registry.getLayerType('point-cloud').renderers.deckgl).toBeTypeOf('function')
    expect(registry.createProvider({ id: 'k', source: { format: 'kml' } }).constructor.name).toBe('KmlProvider')
    expect(registry.getServiceFactory('threejs')).toBeTypeOf('function')
    expect(registry.getServiceFactory('deckgl')).toBeTypeOf('function')
  })

  it('ignores a plugin installed twice, and plugins without a layer part', () => {
    const registry = new LayerRegistry()
    const registerLayers = vi.fn()
    registry.use({ name: 'x', registerLayers }).use({ name: 'x', registerLayers }).use({ name: 'engine-only', setup () {} })
    expect(registerLayers).toHaveBeenCalledTimes(1)
    expect(registry.hasPlugin('engine-only')).toBe(true)
  })
})

// ── Layer state ──────────────────────────────────────────────────────────────

describe('Layer', () => {
  let map, state, provider, manager

  beforeEach(() => {
    map = createMap()
    state = { time: null }
    provider = createProvider()
    manager = new LayerManager(createEngineContext(map, state), { plugins: [fakePlugin(provider)] })
  })

  const definition = (extra = {}) => ({
    id: 'l',
    type: 'fake',
    source: { url: 'fake://data', format: 'fake' },
    filters: [{ id: 'f1', expression: ['==', 'a', 1] }, { id: 'f2', expression: ['==', 'a', 2], active: false }],
    ...extra
  })

  it('initializes the adapter of its renderer and fetches the data once', async () => {
    await manager.add(definition())
    const layer = manager.getLayer('l')
    const adapter = layer.getAdapter()
    expect(layer.renderer).toBe('main')
    expect(adapter.isInitialized()).toBe(true)
    expect(provider.requests).toHaveLength(1)
    expect(provider.requests[0].format).toBe('geojson') // the type's dataset format
    expect(adapter.last('setData')[1].request).toBe(1)
    expect(adapter.last('setVisibility')).toEqual(['setVisibility', true])
    expect(adapter.last('refreshFilters')[1]).toBe('f1:true,f2:false')
    expect(map.fired).toContain('internal:layer:data:updated')
  })

  it('uses the renderer named by the definition', async () => {
    await manager.add(definition({ renderer: 'other' }))
    expect(manager.getLayer('l').renderer).toBe('other')
    await expect(manager.add(definition({ id: 'm', renderer: 'missing' }))).rejects.toThrow(/no "missing" renderer for type "fake".*Available renderers: main, other/)
  })

  it('parses inline GeoJSON text', async () => {
    const plain = new LayerManager(createEngineContext(createMap()))
    await plain.add({ id: 'g', type: 'vector', source: { data: '{"type":"FeatureCollection","features":[]}', format: 'geojson' } })
    expect(plain.getLayer('g').getData()).toEqual({ type: 'FeatureCollection', features: [] })
  })

  it('pushes inline data without a provider', async () => {
    const data = { type: 'FeatureCollection', features: [] }
    await manager.add(definition({ source: { data } }))
    expect(manager.getLayer('l').provider).toBeUndefined()
    expect(manager.getLayer('l').getAdapter().last('setData')[1]).toBe(data)
    expect(provider.requests).toHaveLength(0)
  })

  it('forwards state changes to the adapter', async () => {
    await manager.add(definition())
    const adapter = manager.getLayer('l').getAdapter()
    manager.setFilterActive('l', 'f1', false)
    manager.applyStyle('l', [{ type: 'circle', paint: { 'circle-color': 'red' } }], 'f2')
    expect(adapter.last('refreshFilters')[1]).toBe('f1:false,f2:false')
    expect(adapter.last('applyStyle')).toEqual(['applyStyle', [{ type: 'circle', paint: { 'circle-color': 'red' } }], 'f2'])
  })

  it('reloads the data once per time change and keeps the provider options', async () => {
    await manager.add(definition({ time: {} }))
    expect(manager.getLayer('l').getTemporalStrategy()).toBe('reload')
    await manager.setLayerLevel('l', 850)
    const time = new Date('2026-01-01T00:00:00Z')
    await manager.setTime(time)
    expect(provider.requests).toHaveLength(3)
    expect(provider.requests[2]).toMatchObject({ level: 850, time, format: 'geojson' })
  })

  it('lets the renderer apply the time with the renderer strategy', async () => {
    await manager.add(definition({ time: { strategy: 'renderer' } }))
    const time = new Date(1000)
    await manager.setTime(time)
    expect(manager.getLayer('l').getAdapter().last('setTime')).toEqual(['setTime', time])
    expect(provider.requests).toHaveLength(1)
  })

  it('only initializes a layer added hidden when it is first shown', async () => {
    await manager.add(definition({ visible: false }))
    const adapter = manager.getLayer('l').getAdapter()
    manager.applyStyle('l', [{ type: 'circle', paint: { 'circle-color': 'green' } }])
    expect(adapter.isInitialized()).toBe(false)
    expect(provider.requests).toHaveLength(0)
    await manager.setVisibility('l', true)
    expect(adapter.isInitialized()).toBe(true)
    expect(adapter.last('applyStyle')).toEqual(['applyStyle', [{ type: 'circle', paint: { 'circle-color': 'green' } }], undefined])
    expect(provider.requests).toHaveLength(1)
    await manager.setVisibility('l', false)
    expect(adapter.last('setVisibility')).toEqual(['setVisibility', false])
  })

  it('reports the failures of fire-and-forget updates', async () => {
    const onLayerError = vi.fn()
    const failing = new LayerManager(createEngineContext(map, state), {
      onLayerError,
      plugins: [fakePlugin(provider, { renderers: { main: (layer) => Object.assign(new RecordingAdapter(layer), { _initialize () { throw new Error('boom') } }) } })]
    })
    await failing.add(definition({ visible: false }))
    await expect(failing.setVisibility('l', true)).rejects.toThrow('boom')
    expect(onLayerError).toHaveBeenCalledWith('l', expect.objectContaining({ message: 'boom' }))
  })

  it('waits for an asynchronous restyle, and reports its failure', async () => {
    const onLayerError = vi.fn()
    const styling = new LayerManager(createEngineContext(map, state), {
      onLayerError,
      plugins: [fakePlugin(provider, { renderers: { main: (layer) => Object.assign(new RecordingAdapter(layer), { async applyStyle () { throw new Error('no ramp') } }) } })]
    })
    await styling.add(definition())
    await expect(styling.applyStyle('l', [{ type: 'circle' }])).rejects.toThrow('no ramp')
    expect(onLayerError).toHaveBeenCalledWith('l', expect.objectContaining({ message: 'no ramp' }))
    expect(() => styling.applyStyle('l', { point: {} })).toThrow(/list of MapLibre style layers/)
  })

  it('keeps calls made while the layer is still initializing', async () => {
    const adding = manager.add(definition())
    manager.setVisibility('l', false) // not awaited by the caller
    manager.applyStyle('l', [{ type: 'circle', paint: { 'circle-color': 'blue' } }])
    await adding
    await flush()
    const adapter = manager.getLayer('l').getAdapter()
    expect(adapter.last('setVisibility')).toEqual(['setVisibility', false])
    expect(adapter.last('applyStyle')).toEqual(['applyStyle', [{ type: 'circle', paint: { 'circle-color': 'blue' } }], undefined])
  })

  it('discards a provider response superseded by a newer one', async () => {
    await manager.add(definition())
    const layer = manager.getLayer('l')
    let release
    provider.get = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({ stale: true }) }))
      .mockImplementationOnce(async () => ({ fresh: true }))
    const first = layer.loadData()
    await layer.loadData()
    release()
    await first
    expect(layer.getData()).toEqual({ fresh: true })
  })

  it('applies the temporal window for the filter strategy', async () => {
    provider.timeDependent = false
    await manager.add(definition({ time: { field: 't', step: 1000 } }))
    const time = new Date(5000)
    await manager.setTime(time)
    const adapter = manager.getLayer('l').getAdapter()
    expect(adapter.last('refreshFilters')[2]).toEqual(['all', ['>=', ['get', 't'], 5000], ['<', ['get', 't'], 6000]])
    expect(provider.requests).toHaveLength(1) // filtered client-side, no refetch
  })

  it('rejects duplicate ids and destroys the adapter on removal', async () => {
    await manager.add(definition())
    await expect(manager.add(definition())).rejects.toThrow(/already exists/)
    const adapter = manager.getLayer('l').getAdapter()
    manager.remove('l')
    expect(adapter.count('destroy')).toBe(1)
    expect(manager.has('l')).toBe(false)
    expect(manager.getLayersOrder()).toEqual([])
  })

  it('creates shared services lazily and destroys them with the manager', async () => {
    const service = { destroy: vi.fn() }
    const factory = vi.fn(() => service)
    manager.getRegistry().registerService('svc', factory)
    expect(factory).not.toHaveBeenCalled()
    await manager.add(definition())
    const context = manager.getLayer('l').context
    expect(context.getService('svc')).toBe(service)
    expect(context.getService('svc')).toBe(service)
    expect(factory).toHaveBeenCalledTimes(1)
    manager.destroy()
    expect(service.destroy).toHaveBeenCalled()
  })
})

// ── Layer order ──────────────────────────────────────────────────────────────

describe('layer order', () => {
  /** Draws a business layer with `count` style layers, once `release()` is called if `gated` */
  class StackAdapter extends MapLibreLayerAdapter {
    static gates = new Map()
    _initialize () {
      const add = () => {
        const count = this._definition.metadata?.count ?? 1
        for (let i = 0; i < count; i++) this._addStyleLayer({ id: count === 1 ? this._id : `${this._id}~${i}`, type: 'background' })
      }
      if (!this._definition.metadata?.gated) return add()
      return new Promise(resolve => StackAdapter.gates.set(this._id, () => { add(); resolve() }))
    }
  }

  const stackPlugin = {
    name: 'stack',
    registerLayers (registry) {
      registry.registerLayerType({ name: 'stack', data: 'external', renderers: { maplibre: (layer) => new StackAdapter(layer) } })
    }
  }

  let map, manager
  beforeEach(() => {
    map = createMap({ styleLayers: ['background', 'labels'] })
    manager = new LayerManager(createEngineContext(map), { plugins: [stackPlugin], beforeId: 'labels' })
  })

  const add = (id, metadata, options) => manager.add({ id, type: 'stack', metadata }, options)
  const business = () => map.getLayersOrder().filter(id => id !== 'background' && id !== 'labels')

  it('stacks the layers in the order of the add() calls, whatever the order they load in', async () => {
    const a = add('a', { gated: true })
    const b = add('b', { gated: true })
    const c = add('c')
    await c
    StackAdapter.gates.get('b')()
    await b
    StackAdapter.gates.get('a')()
    await a
    expect(manager.getLayersOrder()).toEqual(['a', 'b', 'c'])
    expect(map.getLayersOrder()).toEqual(['background', 'a', 'b', 'c', 'labels'])
  })

  it('inserts a layer at a given position', async () => {
    await add('a')
    await add('b')
    await add('c', {}, { position: { below: 'b' } })
    await add('d', {}, { position: 'bottom' })
    await add('e', {}, { position: { above: 'd' } })
    expect(manager.getLayersOrder()).toEqual(['d', 'e', 'a', 'c', 'b'])
    expect(business()).toEqual(['d', 'e', 'a', 'c', 'b'])
  })

  it('moves every style layer of a business layer together', async () => {
    await add('a', { count: 3 })
    await add('b')
    await add('c', { count: 2 })
    expect(manager.moveLayer('a', 'top')).toBe(true)
    expect(business()).toEqual(['b', 'c~0', 'c~1', 'a~0', 'a~1', 'a~2'])
    manager.moveLayer('a', { below: 'c' })
    expect(business()).toEqual(['b', 'a~0', 'a~1', 'a~2', 'c~0', 'c~1'])
    manager.moveLayer('c', 'bottom')
    expect(business()).toEqual(['c~0', 'c~1', 'b', 'a~0', 'a~1', 'a~2'])
    manager.moveLayer('b', { above: 'a' })
    expect(manager.getLayersOrder()).toEqual(['c', 'a', 'b'])
    expect(business()).toEqual(['c~0', 'c~1', 'a~0', 'a~1', 'a~2', 'b'])
    expect(map.getLayersOrder().at(-1)).toBe('labels')
  })

  it('reorders every layer at once, and rejects incomplete orders', async () => {
    await add('a')
    await add('b')
    await add('c')
    manager.setLayersOrder(['c', 'a', 'b'])
    expect(business()).toEqual(['c', 'a', 'b'])
    expect(() => manager.setLayersOrder(['c', 'a'])).toThrow(/every layer id exactly once/)
    expect(manager.moveLayer('missing', 'top')).toBe(false)
    expect(manager.moveLayer('a', 'middle')).toBe(false)
    expect(manager.getLayersOrder()).toEqual(['c', 'a', 'b'])
  })

  it('inserts a layer added hidden at its place when it is shown', async () => {
    await manager.add({ id: 'a', type: 'stack' })
    await manager.add({ id: 'b', type: 'stack', visible: false })
    await manager.add({ id: 'c', type: 'stack' })
    expect(business()).toEqual(['a', 'c'])
    await manager.setVisibility('b', true)
    expect(business()).toEqual(['a', 'b', 'c'])
  })

  it('places a layer added above a loading one correctly', async () => {
    const a = add('a', { gated: true })
    await add('b')
    expect(business()).toEqual(['b'])
    StackAdapter.gates.get('a')()
    await a
    expect(business()).toEqual(['a', 'b'])
    manager.remove('a')
    expect(manager.getLayersOrder()).toEqual(['b'])
  })

  it('keeps the vector sub-layers of a layer at its position', async () => {
    const data = { type: 'FeatureCollection', features: [] }
    await add('top')
    await manager.add({ id: 'v', type: 'vector', source: { data } }, { position: 'bottom' })
    const order = business()
    expect(order.at(-1)).toBe('top')
    expect(order.slice(0, -1).every(id => id.startsWith('v~'))).toBe(true)
  })
})

// ── Picking ──────────────────────────────────────────────────────────────────

describe('writing a plugin (the example of the architecture doc)', () => {
  class HeatmapAdapter extends MapLibreLayerAdapter {
    _initialize () {
      this._map.addSource(this._id, { type: 'geojson', data: this._layer.getData() ?? { type: 'FeatureCollection', features: [] } })
      this._addStyledLayers()
    }

    setData (data) { this._map.getSource(this._id)?.setData(data) }
  }

  const heatmapPlugin = () => ({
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

  it('draws, restyles and validates the style of the new layer type', async () => {
    const map = createMap()
    const manager = new LayerManager(createEngineContext(map), { plugins: [heatmapPlugin()] })
    const data = { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: {} }] }
    await manager.add({ id: 'density', type: 'heatmap', source: { data } })
    expect(map.getLayer('density')).toMatchObject({ type: 'heatmap', source: 'density', paint: { 'heatmap-radius': 20 } })
    expect(map.getSource('density').data).toEqual(data)
    await manager.applyStyle('density', [{ type: 'heatmap', paint: { 'heatmap-intensity': 2 } }])
    expect(map.getLayer('density').paint).toEqual({ 'heatmap-intensity': 2 })
    expect(() => manager.applyStyle('density', [{ type: 'circle' }])).toThrow(/can't draw this layer/)
  })
})

describe('LayerManager.pickFeatures', () => {
  /** Adapter owning MapLibre layers `<id>~a` and `<id>~b` */
  class QueryableAdapter extends RecordingAdapter {
    getQueryableLayerIds () { return [`${this._id}~a`, `${this._id}~b`] }
  }

  function setup (rendered) {
    const map = createMap()
    map.getLayer = () => ({})
    map.queryRenderedFeatures = vi.fn(() => rendered)
    const plugin = {
      name: 'queryable',
      registerLayers (registry) {
        registry.registerLayerType({ name: 'q', data: 'external', renderers: { maplibre: (layer) => new QueryableAdapter(layer) } })
      }
    }
    return { map, manager: new LayerManager(createEngineContext(map), { plugins: [plugin] }) }
  }

  const rendered = (layer, id, source = layer.split('~')[0]) => ({
    id, source, layer: { id: layer }, geometry: { type: 'Point', coordinates: [0, 0] }, properties: { id }
  })

  it('only queries visible clickable layers and maps hits to business ids', async () => {
    const { map, manager } = setup([rendered('a~b', 1), rendered('a~a', 1), rendered('b~a', 2)])
    await manager.add({ id: 'a', type: 'q', interaction: { clickable: true } })
    await manager.add({ id: 'b', type: 'q', interaction: { popup: true } })
    await manager.add({ id: 'c', type: 'q' }) // not clickable
    await manager.add({ id: 'd', type: 'q', interaction: { clickable: true }, visible: false })

    const hits = manager.pickFeatures({ x: 3, y: 4 })

    expect(map.queryRenderedFeatures).toHaveBeenCalledWith([3, 4], { layers: ['b~a', 'b~b', 'a~a', 'a~b'] })
    // feature 1 of layer "a" is drawn by two sub-layers but reported once
    expect(hits.map(h => [h.layerId, h.feature.id])).toEqual([['a', 1], ['b', 2]])
    expect(hits[0].feature).toEqual({ type: 'Feature', id: 1, geometry: { type: 'Point', coordinates: [0, 0] }, properties: { id: 1 } })
    expect(hits[0].source).toBe('a')
  })

  it('does not query MapLibre when no layer is clickable', async () => {
    const { map, manager } = setup([])
    await manager.add({ id: 'c', type: 'q' })
    expect(manager.pickFeatures([0, 0])).toEqual([])
    expect(map.queryRenderedFeatures).not.toHaveBeenCalled()
    manager.setClickable('c', true)
    manager.pickFeatures([0, 0])
    expect(map.queryRenderedFeatures).toHaveBeenCalled()
  })

  it('puts the features of custom pickers (3D renderings) first', async () => {
    const { manager } = setup([rendered('a~a', 1)])
    manager.getRegistry().registerLayerType({
      name: 'custom',
      data: 'external',
      renderers: { custom: (layer) => Object.assign(new RecordingAdapter(layer), { pick: () => [{ type: 'Feature', id: 'x', properties: {} }] }) }
    })
    await manager.add({ id: 'z', type: 'custom', interaction: { clickable: true } })
    await manager.add({ id: 'a', type: 'q', interaction: { clickable: true } })
    expect(manager.pickFeatures([0, 0]).map(h => h.layerId)).toEqual(['z', 'a'])
  })

  it('an explicit clickable: false wins over a popup', async () => {
    const { manager } = setup([])
    await manager.add({ id: 'p', type: 'q', interaction: { popup: true, clickable: false } })
    expect(manager.getLayer('p').isClickable()).toBe(false)
  })
})

// ── Vector tiles ─────────────────────────────────────────────────────────────

describe('vector tiles', () => {
  let map, manager
  beforeEach(() => {
    map = createMap()
    manager = new LayerManager(createEngineContext(map))
  })

  it('draws the layer of the tiles of a TileJSON with the style', async () => {
    await manager.add({
      id: 'parcels',
      type: 'vector-tiles',
      source: { url: 'https://martin.example.org/parcels', layer: 'parcels', attribution: '© IGN' },
      style: [{ type: 'fill', paint: { 'fill-color': 'green' } }, { type: 'line' }]
    })
    expect(map.getSource('parcels')).toMatchObject({ type: 'vector', url: 'https://martin.example.org/parcels', attribution: '© IGN' })
    expect(map.getSource('parcels').tileSize).toBeUndefined()
    expect(map.getLayer('parcels~0')).toMatchObject({ type: 'fill', source: 'parcels', 'source-layer': 'parcels', paint: { 'fill-color': 'green' }, metadata: { styleKind: 'polygon' } })
    expect(map.getLayer('parcels~1')).toMatchObject({ type: 'line', 'source-layer': 'parcels' })
    expect(manager.getLayer('parcels').definition.source.format).toBe('mvt')
  })

  it('takes tile urls, their zoom range and the property used as feature id', async () => {
    await manager.add({
      id: 'roads',
      type: 'vector-tiles',
      source: { tiles: ['https://martin.example.org/roads/{z}/{x}/{y}'], layer: 'roads', promoteId: 'gid', minzoom: 4, maxzoom: 14 }
    })
    expect(map.getSource('roads')).toMatchObject({ type: 'vector', tiles: ['https://martin.example.org/roads/{z}/{x}/{y}'], promoteId: 'gid', minzoom: 4, maxzoom: 14 })
    // The built-in style, on the layer of the tiles
    expect(['roads~0', 'roads~1', 'roads~2', 'roads~3'].map(id => map.getLayer(id)['source-layer'])).toEqual(['roads', 'roads', 'roads', 'roads'])
  })

  it('draws the business filters and filters the current time window client-side', async () => {
    const state = { time: new Date('2026-01-01T00:00:00Z') }
    manager = new LayerManager(createEngineContext(map, state))
    await manager.add({
      id: 'v',
      type: 'vector-tiles',
      source: { url: 'https://martin.example.org/obs', layer: 'obs' },
      style: [{ type: 'circle' }],
      filters: [{ id: 'hot', expression: ['>', ['get', 't'], 30] }, { id: 'cold', expression: ['<', ['get', 't'], 0], active: false }],
      time: { field: 'time', step: 3600000 }
    })
    const layer = manager.getLayer('v')
    expect(layer.getTemporalStrategy()).toBe('filter')
    const start = state.time.getTime()
    const window = ['all', ['>=', ['get', 'time'], start], ['<', ['get', 'time'], start + 3600000]]
    expect(map.getLayer('v~0:0')).toMatchObject({ 'source-layer': 'obs', filter: ['all', ['>', ['get', 't'], 30], window] })
    expect(map.getLayer('v~1:0').filter).toEqual(['has', '__hidden__'])
  })

  it('rebuilds the tile urls on each time change from time.urlTemplate', async () => {
    const state = { time: new Date('2026-01-01T00:00:00Z') }
    manager = new LayerManager(createEngineContext(map, state))
    await manager.add({
      id: 'v',
      type: 'vector-tiles',
      source: { tiles: ['https://martin.example.org/obs/{z}/{x}/{y}'], layer: 'obs' },
      time: { urlTemplate: 'https://martin.example.org/obs/{z}/{x}/{y}?time={time}' }
    })
    const layer = manager.getLayer('v')
    expect(layer.getTemporalStrategy()).toBe('renderer')
    const source = map.getSource('v')
    expect(source.tiles).toEqual(['https://martin.example.org/obs/{z}/{x}/{y}?time=2026-01-01T00:00:00.000Z'])
    source.setTiles = vi.fn()
    await layer.setTime(new Date('2026-01-02T00:00:00Z'))
    expect(source.setTiles).toHaveBeenCalledWith(['https://martin.example.org/obs/{z}/{x}/{y}?time=2026-01-02T00:00:00.000Z'])
  })

  it('rejects what tiles cannot do', async () => {
    const add = (definition) => manager.add({ id: 't', type: 'vector-tiles', ...definition })
    await expect(add({ source: { url: 'https://x.org/t' } })).rejects.toThrow(/needs "source.layer"/)
    await expect(add({ source: { layer: 'l' } })).rejects.toThrow(/needs a source with one of: "source.tiles", "source.url"/)
    await expect(add({ source: { url: 'https://x.org/t', layer: 'l', format: 'geojson' } })).rejects.toThrow(/"source.format" must be 'mvt'/)
    await expect(add({ source: { url: 'https://x.org/t', layer: 'l' }, cluster: { enabled: true } })).rejects.toThrow(/unknown key "cluster"/)
    await expect(add({ source: { url: 'https://x.org/t', layer: 'l' }, time: { strategy: 'reload' } })).rejects.toThrow(/must be 'filter' or 'renderer'/)
    await expect(add({ source: { url: 'https://x.org/t', layer: 'l' }, time: { strategy: 'renderer' } })).rejects.toThrow(/need "time.urlTemplate"/)
    await expect(add({ source: { url: 'https://x.org/t', layer: 'l', maxzoom: '14' } })).rejects.toThrow(/"source.maxzoom" must be a number/)
    await expect(add({ source: { url: 'https://x.org/t', layer: 'l' }, style: [{ type: 'raster' }] })).rejects.toThrow(/can't draw this layer/)
  })

  it('reports the layer of the tiles of the picked features', async () => {
    map.queryRenderedFeatures = vi.fn(() => [
      { id: 1, source: 'p', sourceLayer: 'parcels', layer: { id: 'p~0' }, geometry: { type: 'Point', coordinates: [0, 0] }, properties: {} },
      { id: 1, source: 'p', sourceLayer: 'parcels', layer: { id: 'p~1' }, geometry: { type: 'Point', coordinates: [0, 0] }, properties: {} }
    ])
    await manager.add({ id: 'p', type: 'vector-tiles', source: { url: 'https://x.org/p', layer: 'parcels' }, style: [{ type: 'fill' }, { type: 'line' }], interaction: { clickable: true } })
    const hits = manager.pickFeatures({ x: 0, y: 0 })
    expect(hits).toHaveLength(1) // drawn by two style layers, reported once
    expect(hits[0]).toMatchObject({ layerId: 'p', source: 'p', sourceLayer: 'parcels', feature: { id: 1 } })
  })

  it('tells the engine its legend changed once the tiles of the view are loaded', async () => {
    await manager.add({ id: 'p', type: 'vector-tiles', source: { url: 'https://x.org/p', layer: 'parcels' } })
    map.fired.length = 0
    map.fire('sourcedata', { sourceId: 'p', tile: {}, isSourceLoaded: false })
    map.fire('sourcedata', { sourceId: 'other', tile: {}, isSourceLoaded: true })
    expect(map.fired).not.toContain('internal:layer:legend:updated')
    map.fire('sourcedata', { sourceId: 'p', tile: {}, isSourceLoaded: true })
    expect(map.fired).toContain('internal:layer:legend:updated')

    await manager.remove('p')
    map.fired.length = 0
    map.fire('sourcedata', { sourceId: 'p', tile: {}, isSourceLoaded: true })
    expect(map.fired).not.toContain('internal:layer:legend:updated')
  })

  it('derives the legend from the style without loaded data', async () => {
    await manager.add({
      id: 'p',
      type: 'vector-tiles',
      name: 'Parcels',
      source: { url: 'https://x.org/p', layer: 'parcels' },
      style: [{ type: 'fill', paint: { 'fill-color': ['match', ['get', 'kind'], 'a', '#ff0000', '#0000ff'] } }]
    })
    const legend = await manager.getLayer('p').getLegend()
    expect(legend.sections[0].content.kind.map(item => [item.value, item.fallback])).toEqual([['a', undefined], [undefined, true]])
  })
})

// ── Kazarr ───────────────────────────────────────────────────────────────────

describe('KazarrProvider', () => {
  const probeResponse = {
    type: 'FeatureCollection',
    properties: {
      times: ['2026-01-23T12:00:00'],
      variables: { temperature: { long_name: 'Air temperature', units: 'K' } }
    },
    features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [2, 48] }, properties: { id: 0, temperature: [281.5] } }]
  }

  function mockFetch (body = probeResponse) {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => body }))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  const kazarr = (options = {}) => normalizeLayerDefinition({
    id: 'k', type: 'field', source: { url: 'kazarr://localhost:5000/datasets/arpege', options }
  })

  it('requests the response format its caller asks for, with the layer defaults', async () => {
    const fetchMock = mockFetch({})
    const provider = new KazarrProvider(kazarr({ variable: 'temperature', level: 1000 }))
    await provider.get()
    await provider.get({ format: 'mesh', level: 850 })
    const params = (call) => Object.fromEntries(new URL(fetchMock.mock.calls[call][0]).searchParams)
    expect(params(0)).toMatchObject({ format: 'geojson', variable: 'temperature', level: '1000' })
    expect(params(1)).toMatchObject({ format: 'mesh', level: '850' })
    await expect(provider.get({ format: 'png' })).rejects.toThrow(/Unsupported response format "png"/)
    vi.unstubAllGlobals()
  })

  it('queries /probe for one point, with the layer defaults, without touching the data requests state', async () => {
    const fetchMock = mockFetch()
    const provider = new KazarrProvider(kazarr({ variable: 'temperature', level: 1000, latitude: { min: 40, max: 50 } }))
    const time = new Date('2026-01-23T12:00:00Z')

    const result = await provider.probe({ longitude: 0, latitude: 48.5, time })

    const url = new URL(fetchMock.mock.calls[0][0])
    expect(url.origin + url.pathname).toBe('http://localhost:5000/datasets/arpege/probe')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ lat: '48.5', lon: '0', variable: 'temperature', level: '1000', time: time.toISOString(), format: 'geojson' })
    expect(url.searchParams.has('lat_min')).toBe(false) // the layer bbox is not a probe parameter
    expect(fetchMock.mock.calls[0][1].method).toBe('GET')
    expect(provider._parameters).toEqual({}) // the layer's own request state is untouched
    expect(result.time).toBe('2026-01-23T12:00:00')
    expect(result.values).toEqual([{ name: 'temperature', value: 281.5, label: 'Air temperature', units: 'K', unitsCode: 'K' }])
    vi.unstubAllGlobals()
  })

  it('rejects invalid coordinates', async () => {
    const provider = new KazarrProvider(kazarr())
    await expect(provider.probe({ longitude: 'a', latitude: 1 })).rejects.toThrow(/longitude/)
  })

  it('falls back to the feature properties when the response has no variables description', () => {
    const { values } = KazarrProvider.parseProbeResponse({ features: [{ properties: { id: 3, wind: [4.2, 5], gust: 7 } }] })
    expect(values).toEqual([{ name: 'wind', value: 4.2 }, { name: 'gust', value: 7 }])
  })

  it('probes a layer at its current time and level', async () => {
    const map = createMap()
    const state = { time: new Date('2026-01-01T00:00:00Z') }
    const provider = { ...createProvider(), probe: vi.fn(async () => ({ values: [] })) }
    const manager = new LayerManager(createEngineContext(map, state), { plugins: [fakePlugin(provider)] })
    await manager.add({ id: 'l', type: 'fake', source: { url: 'fake://x', format: 'fake' } })
    await manager.add({ id: 'other', type: 'fake', source: { data: { type: 'FeatureCollection', features: [] } } }) // no provider
    await manager.setLayerLevel('l', 850)

    const signal = new AbortController().signal
    await manager.probe('l', [2, 48], { variable: 'wind' }, { signal })

    expect(provider.probe).toHaveBeenCalledWith({ level: 850, time: state.time, variable: 'wind', longitude: 2, latitude: 48 }, { signal })
    expect(manager.getProbeableLayerIds()).toEqual(['l'])
    await expect(manager.probe('other', [0, 0])).rejects.toThrow(/cannot be probed/)
    await expect(manager.probe('missing', [0, 0])).rejects.toThrow(/not found/)
  })

  it('only gives the opacity to the MapLibre layer of a raster field', async () => {
    const map = createMap()
    const manager = new LayerManager(createEngineContext(map))
    await manager.add({ id: 'f', type: 'field', rendering: 'raster', source: { url: 'kazarr://h/ds' }, style: [{ type: 'color-relief', paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, '#000', 1, '#fff'], 'color-relief-opacity': 0.6 } }] })
    const layer = map.getLayer('f')
    expect(layer.paint).toEqual({ 'raster-opacity': 0.6 })
    expect(map.getSource('f').tiles[0]).toMatch(/^kazarr-field:\/\/field-\d+\/\{z\}/)
    manager.remove('f')
  })

  it('sets the level of a gridded field, which requests its data itself', async () => {
    const map = createMap()
    const manager = new LayerManager(createEngineContext(map))
    await manager.add({ id: 'f', type: 'field', rendering: 'raster', source: { url: 'kazarr://h/ds', options: { variable: 't', level: 1000 } } })
    const layer = manager.getLayer('f')
    const source = map.getSource('f')
    source.setTiles = vi.fn()
    await manager.setLayerLevel('f', 850)
    expect(layer.getLevel()).toBe(850)
    // The tiles get a new identity, so that MapLibre requests them again at the new level
    expect(source.setTiles).toHaveBeenCalledTimes(1)
    expect(source.setTiles.mock.calls[0][0][0]).toMatch(/[?&]level=850/)
    expect(layer.getAdapter()._rasterConfig.getLevel()).toBe(850)
    manager.remove('f')
  })

  it('gives each gridded field raster source a unique protocol key', async () => {
    const { registerGriddedFieldSource, unregisterGriddedFieldSource } = await import('../src/renderers/maplibre/protocols/GriddedFieldProtocol.js')
    const first = registerGriddedFieldSource({ tileSize: 256 })
    const second = registerGriddedFieldSource({ tileSize: 256 })
    expect(first).not.toBe(second)
    unregisterGriddedFieldSource(first)
    unregisterGriddedFieldSource(second)
  })
})

// ── Connections ──────────────────────────────────────────────────────────────

describe('connections', () => {
  const okJson = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => body })

  it('makes the Kazarr provider fetch through its connection, probes included', async () => {
    const client = { fetch: vi.fn(async () => okJson({ type: 'FeatureCollection', features: [] })) }
    const globalFetch = vi.fn()
    vi.stubGlobal('fetch', globalFetch)
    const provider = new KazarrProvider(normalizeLayerDefinition({ id: 'k', type: 'vector', source: { url: 'kazarr://localhost:5000/ds' } }), { client })

    await provider.get({ variable: 'temperature' })
    await provider.probe({ longitude: 2, latitude: 48 })

    expect(client.fetch).toHaveBeenCalledTimes(2)
    expect(client.fetch.mock.calls[0][0]).toMatch(/^http:\/\/localhost:5000\/ds\/extract\?/)
    expect(client.fetch.mock.calls[1][0]).toMatch(/^http:\/\/localhost:5000\/ds\/probe\?/)
    expect(globalFetch).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('makes the KML and GeoJSON providers download through their connection', async () => {
    const { KmlProvider } = await import('../src/data/kml/KmlProvider.js')
    const client = { fetch: vi.fn(async () => ({ ok: false, status: 403, statusText: 'Forbidden' })) }
    const kml = new KmlProvider(normalizeLayerDefinition({ id: 'kml', type: 'vector', source: { url: 'kml://secure.org/file.kml' } }), { client })
    await expect(kml.get()).rejects.toThrow(/Forbidden/)
    expect(client.fetch).toHaveBeenCalledWith('https://secure.org/file.kml', expect.objectContaining({ headers: expect.any(Object) }))

    const manager = new LayerManager(createEngineContext(createMap()), { resolveConnection: () => client })
    await expect(manager.add({ id: 'g', type: 'vector', source: { url: 'https://secure.org/data.geojson' } })).rejects.toThrow(/403 Forbidden/)
    expect(client.fetch).toHaveBeenLastCalledWith('https://secure.org/data.geojson', expect.any(Object))
  })

  it('resolves the connection of each layer and hands it to its provider', async () => {
    const client = { fetch: vi.fn() }
    const provider = createProvider()
    let receivedClient
    const plugin = {
      name: 'connected',
      registerLayers (registry) {
        registry.registerProvider('fake', (definition, { client }) => { receivedClient = client; return provider })
        registry.registerLayerType({ name: 'fake', renderers: { main: (layer) => new RecordingAdapter(layer) } })
      }
    }
    const resolveConnection = vi.fn((source) => {
      if (source.connection === 'unknown') throw new Error('Unknown connection "unknown"')
      return source.connection ? client : null
    })
    const manager = new LayerManager(createEngineContext(createMap()), { plugins: [plugin], resolveConnection })

    await manager.add({ id: 'a', type: 'fake', source: { url: 'fake://x', format: 'fake', connection: 'secured' } })
    expect(resolveConnection).toHaveBeenLastCalledWith({ id: 'a', connection: 'secured', url: 'fake://x' })
    expect(receivedClient).toBe(client)
    expect(manager.getLayer('a').client).toBe(client)

    await manager.add({ id: 'b', type: 'fake', source: { url: 'fake://x', format: 'fake' } })
    expect(receivedClient).toBeNull()
    expect(manager.getLayer('b').client).toBeNull()

    await expect(manager.add({ id: 'c', type: 'fake', source: { url: 'fake://x', format: 'fake', connection: 'unknown' } })).rejects.toThrow(/Unknown connection/)
    expect(manager.has('c')).toBe(false)
  })
})

// ── deck.gl renderer ─────────────────────────────────────────────────────────

describe('DeckGlLayerAdapter', async () => {
  const { DeckGlLayerAdapter } = await import('../src/renderers/deckgl/DeckGlLayerAdapter.js')

  it('gives the deck.gl loaders the connection fetch', async () => {
    const client = { fetch: vi.fn(async () => 'response') }
    const options = new DeckGlLayerAdapter({ client })._loadOptions({ worker: false })
    expect(options.core.worker).toBe(false)
    expect(await options.core.fetch('https://x.org/tileset.json', { method: 'GET' })).toBe('response')
    expect(client.fetch).toHaveBeenCalledWith('https://x.org/tileset.json', { method: 'GET' })
    expect(new DeckGlLayerAdapter({ client: null })._loadOptions()).toEqual({ core: {} })
  })

  it('keeps its visibility across clones', () => {
    const overlay = { setLayer: vi.fn() }
    const adapter = new DeckGlLayerAdapter({ id: 'pc', map: createMap(), context: { getService: () => overlay } })
    const deckLayer = (props) => ({ props, clone: (changes) => deckLayer({ ...props, ...changes }) })
    adapter._deckLayer = deckLayer({ visible: true })
    adapter.setVisibility(false)
    adapter.moveBefore('x')
    expect(adapter._deckLayer.props).toEqual({ visible: false, beforeId: 'x' })
    expect(overlay.setLayer).toHaveBeenLastCalledWith('pc', adapter._deckLayer)
  })

  it('takes its place in the layer order through the deck.gl layer groups', () => {
    const overlay = { setLayer: vi.fn() }
    const map = createMap({ styleLayers: ['deck-maplibre-layer-group-before:x'] })
    const adapter = new DeckGlLayerAdapter({ id: 'pc', map, context: { getService: () => overlay } })
    const deckLayer = (beforeId) => ({ props: { beforeId }, clone: (props) => deckLayer(props.beforeId) })
    adapter._deckLayer = deckLayer('x')
    expect(adapter.getStyleLayerIds()).toEqual(['deck-maplibre-layer-group-before:x'])
    adapter.moveBefore('x')
    expect(overlay.setLayer).not.toHaveBeenCalled()
    adapter.moveBefore(undefined)
    expect(overlay.setLayer).toHaveBeenCalledWith('pc', expect.objectContaining({ props: { beforeId: undefined } }))
    expect(adapter.getStyleLayerIds()).toEqual([]) // the 'last' group doesn't exist in this map
  })
})

// ── Style ────────────────────────────────────────────────────────────────────

const polygonFilter = ['==', ['geometry-type'], 'Polygon']
const pointFilter = ['==', ['geometry-type'], 'Point']
const lineFilter = ['==', ['geometry-type'], 'LineString']

describe('MapLibre style', () => {
  it('accepts MapLibre style layers only', () => {
    expect(validateStyleLayers([{ type: 'circle', paint: { 'circle-color': 'red' }, layout: { visibility: 'visible' }, filter: pointFilter }])).toEqual([])
    expect(validateStyleLayers({ point: { color: 'red' } })).toEqual(['"style" must be a list of MapLibre style layers [{ type, paint, layout, filter }]'])
    expect(validateStyleLayers([{ type: 'dot' }])[0]).toMatch(/"style\[0\]\.type" must be a MapLibre layer type/)
    expect(validateStyleLayers([{ type: 'line', id: 'x', source: 's', paint: { 'circle-color': 'red' }, foo: 1 }])).toEqual([
      '"style[0].id" is set by the engine, remove it',
      '"style[0].source" is set by the engine, remove it',
      'unknown key "style[0].foo"',
      '"style[0].paint.circle-color" is not a property of a "line" layer'
    ])
    expect(validateStyleLayers([{ type: 'symbol', layout: { 'icon-image': 'car', 'text-field': ['get', 'name'] } }])).toEqual([])
    expect(validateStyleLayers([{ type: 'circle' }], 'style', { types: ['raster'] })[0]).toMatch(/can't draw this layer \(use raster\)/)
  })

  it('reports the style of a definition, and of its filters', async () => {
    expect(() => normalizeLayerDefinition({ id: 'v', type: 'vector', source: { data: {} }, style: { point: { color: 'red' } } })).toThrow(LayerDefinitionError)
    expect(() => normalizeLayerDefinition({ id: 'v', type: 'vector', source: { data: {} }, filters: [{ id: 'a', expression: ['has', 'x'], style: [{ type: 'nope' }] }] })).toThrow(/filters\[0\]\.style\[0\]\.type/)
    const manager = new LayerManager(createEngineContext(createMap()))
    await expect(manager.add({ id: 'r', type: 'raster', source: { tiles: ['t'] }, style: [{ type: 'circle' }] })).rejects.toThrow(/can't draw this layer \(use raster\)/)
    await expect(manager.add({ id: 'f', type: 'field', source: { url: 'kazarr://h/ds' }, style: { colorRange: ['#000', '#fff'] } })).rejects.toThrow(LayerDefinitionError)
  })

  it('merges a filter style over the layer style, by layer type', () => {
    const base = [{ type: 'circle', paint: { 'circle-color': 'red', 'circle-radius': 6 } }, { type: 'line', paint: { 'line-color': 'blue' } }]
    expect(mergeStyleLayers(base, [{ type: 'circle', paint: { 'circle-color': 'green' } }, { type: 'fill', paint: { 'fill-color': 'black' } }])).toEqual([
      { type: 'circle', paint: { 'circle-color': 'green', 'circle-radius': 6 }, layout: {} },
      { type: 'line', paint: { 'line-color': 'blue' } },
      { type: 'fill', paint: { 'fill-color': 'black' } }
    ])
  })

  it('reads a renderer-neutral model, with the MapLibre defaults', () => {
    const ramp = ['interpolate', ['linear'], ['get', 'temperature'], 255, '#053061', 311, '#a50026']
    const model = readStyleModel([
      { type: 'fill', filter: polygonFilter, paint: { 'fill-color': 'green', 'fill-opacity': 0.4 } },
      { type: 'line', filter: polygonFilter, paint: { 'line-color': 'black', 'line-width': 2 } },
      { type: 'line', filter: lineFilter, paint: { 'line-color': 'blue', 'line-width': 3, 'line-dasharray': [2, 2] } },
      { type: 'circle', filter: pointFilter, paint: { 'circle-color': ramp, 'circle-radius': 8 } },
      { type: 'symbol', layout: { 'icon-image': 'car', 'text-field': ['get', 'name'] } }
    ])
    expect(model.polygon).toEqual({ color: 'green', opacity: 0.4, filter: polygonFilter, stroke: { color: 'black', width: 2, opacity: 1 } })
    expect(model.line).toEqual({ color: 'blue', width: 3, opacity: 1, filter: lineFilter })
    expect(model.point).toMatchObject({ color: ramp, size: 8, opacity: 1, stroke: { width: 0 }, filter: pointFilter, icon: { name: 'car', size: 1 } })
    expect(model.maplibre).toEqual({ paint: { 'line-dasharray': [2, 2] }, layout: { 'text-field': ['get', 'name'] } })
    expect(readStyleModel([{ type: 'color-relief', paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, 'blue', 1, 'red'] } }]).field)
      .toEqual({ color: ['interpolate', ['linear'], ['elevation'], 0, 'blue', 1, 'red'], opacity: 1 })
    expect(entryKind({ type: 'line', filter: ['all', ['has', 'x'], polygonFilter] })).toBe('polygon')
    expect(entryKind({ type: 'symbol' })).toBe('point')
  })

  it('builds the MapLibre layers', () => {
    expect(toMapLibreLayer({ type: 'circle', filter: pointFilter, paint: { 'circle-color': 'red' }, minzoom: 5 }, { id: 'v~0', source: 'v', filter: ['has', 'x'], visible: false, maxzoom: 12, metadata: { a: 1 } }))
      .toEqual({ id: 'v~0', type: 'circle', source: 'v', filter: ['all', pointFilter, ['has', 'x']], minzoom: 5, maxzoom: 12, paint: { 'circle-color': 'red' }, layout: { visibility: 'none' }, metadata: { a: 1 } })
  })
})

describe('layer style', () => {
  const data = { type: 'FeatureCollection', features: [] }
  let map, manager
  beforeEach(() => {
    map = createMap()
    manager = new LayerManager(createEngineContext(map))
  })

  it('draws one MapLibre layer per style layer, the built-in style without one', async () => {
    await manager.add({ id: 'd', type: 'vector', source: { data } })
    expect(['d~0', 'd~1', 'd~2', 'd~3'].map(id => map.getLayer(id).type)).toEqual(['fill', 'line', 'line', 'circle'])
    await manager.add({ id: 'v', type: 'vector', source: { data }, style: [{ type: 'line', paint: { 'line-color': 'blue' } }] })
    expect(map.getLayer('v~0')).toMatchObject({ type: 'line', paint: { 'line-color': 'blue' }, layout: { visibility: 'visible' }, metadata: { styleKind: 'line' } })
    expect(map.getLayer('v~1')).toBeUndefined()
  })

  it('merges a filter style over the layer style, and restyles in place', async () => {
    await manager.add({
      id: 'v',
      type: 'vector',
      source: { data },
      style: [{ type: 'circle', paint: { 'circle-color': 'red', 'circle-radius': 6 } }],
      filters: [
        { id: 'a', expression: ['==', ['get', 'k'], 1], style: [{ type: 'circle', paint: { 'circle-color': 'blue' } }] },
        { id: 'b', expression: ['==', ['get', 'k'], 2] }
      ]
    })
    expect(map.getLayer('v~0:0')).toMatchObject({ paint: { 'circle-color': 'blue', 'circle-radius': 6 }, filter: ['==', ['get', 'k'], 1] })
    expect(map.getLayer('v~1:0').paint).toEqual({ 'circle-color': 'red', 'circle-radius': 6 })

    manager.applyStyle('v', [{ type: 'circle', paint: { 'circle-radius': 10, 'circle-stroke-width': 3 } }])
    expect(map.getLayer('v~0:0').paint).toEqual({ 'circle-color': 'blue', 'circle-radius': 10, 'circle-stroke-width': 3 })
    expect(map.getLayer('v~1:0').paint).toEqual({ 'circle-radius': 10, 'circle-stroke-width': 3 })

    manager.resetStyle('v')
    expect(map.getLayer('v~1:0').paint).toEqual({ 'circle-color': 'red', 'circle-radius': 6 })
    expect(() => manager.applyStyle('v', { point: { color: 'red' } })).toThrow(/list of MapLibre style layers/)
  })

  it('adds, changes and removes filters without reloading the data', async () => {
    await manager.add({ id: 'below', type: 'vector', source: { data }, style: [{ type: 'circle' }] })
    await manager.add({ id: 'v', type: 'vector', source: { data }, style: [{ type: 'circle', paint: { 'circle-color': 'red' } }] })
    await manager.add({ id: 'above', type: 'vector', source: { data }, style: [{ type: 'circle' }] })
    const layer = manager.getLayer('v')
    const source = map.getSource('v')
    expect(map.getLayer('v~0')).toBeDefined()

    await manager.addFilter('v', { id: 'hot', name: 'Hot', expression: ['>', ['get', 't'], 30], style: [{ type: 'circle', paint: { 'circle-color': 'orange' } }] })
    await manager.addFilter('v', { id: 'cold', expression: ['<', ['get', 't'], 0], active: false }, { position: 0 })
    expect(layer.getFilters().map(filter => filter.id)).toEqual(['cold', 'hot'])
    expect(map.getLayer('v~0')).toBeUndefined()
    expect(map.getLayer('v~0:0')).toMatchObject({ filter: ['has', '__hidden__'] }) // inactive
    expect(map.getLayer('v~1:0')).toMatchObject({ paint: { 'circle-color': 'orange' }, filter: ['>', ['get', 't'], 30] })
    // At the place of the layer
    expect(map.getLayersOrder()).toEqual(['below~0', 'v~0:0', 'v~1:0', 'above~0'])

    // In place: the filter of the MapLibre layer follows the expression
    await manager.updateFilter('v', 'hot', { expression: ['>', ['get', 't'], 35] })
    expect(map.getLayer('v~1:0').filter).toEqual(['>', ['get', 't'], 35])
    await manager.updateFilter('v', 'cold', { active: true, style: [{ type: 'circle', paint: { 'circle-color': 'blue' } }] })
    expect(map.getLayer('v~0:0')).toMatchObject({ paint: { 'circle-color': 'blue' }, filter: ['<', ['get', 't'], 0] })

    await manager.removeFilter('v', 'cold')
    expect(layer.getFilters().map(filter => filter.id)).toEqual(['hot'])
    expect(map.getLayer('v~0:0').filter).toEqual(['>', ['get', 't'], 35])
    await manager.removeFilter('v', 'hot')
    expect(map.getLayer('v~0')).toMatchObject({ paint: { 'circle-color': 'red' } })
    expect(map.getLayer('v~0').filter ?? null).toBeNull()
    expect(map.getLayersOrder()).toEqual(['below~0', 'v~0', 'above~0'])
    expect(map.getSource('v')).toBe(source)
  })

  it('checks the filters added or changed', async () => {
    await manager.add({ id: 'v', type: 'vector', source: { data }, filters: [{ id: 'a', expression: ['has', 'x'] }] })
    expect(() => manager.addFilter('v', { id: 'a', expression: ['has', 'y'] })).toThrow(/duplicate filter id "a"/)
    expect(() => manager.addFilter('v', { id: 'b', expression: 'x', colour: 1 })).toThrow(/unknown key "filter.colour"[\s\S]*"filter.expression" must be a MapLibre expression/)
    expect(() => manager.addFilter('v', { id: 'c', expression: ['has', 'x'], style: [{ type: 'raster' }] })).toThrow(/can't draw this layer/)
    expect(() => manager.updateFilter('v', 'z', { name: 'Z' })).toThrow(/Filter "z" not found/)
    expect(() => manager.updateFilter('v', 'a', { id: 'b' })).toThrow(/can't be changed/)
    expect(() => manager.updateFilter('v', 'a', { expression: null })).toThrow(/must be a MapLibre expression/)
    expect(manager.getLayer('v').getFilters()).toEqual([{ id: 'a', expression: ['has', 'x'], active: true }])
  })

  it('updates the filters of a style layer restyled in place', async () => {
    await manager.add({ id: 'v', type: 'vector', source: { data }, style: [{ type: 'circle', filter: ['has', 'a'] }] })
    await manager.applyStyle('v', [{ type: 'circle', filter: ['has', 'b'] }])
    expect(map.getLayer('v~0').filter).toEqual(['has', 'b'])
  })

  it('replaces the MapLibre layers at their place when the style layers change, keeping filters and visibility', async () => {
    await manager.add({ id: 'below', type: 'vector', source: { data }, style: [{ type: 'circle' }] })
    await manager.add({ id: 'v', type: 'vector', source: { data }, style: [{ type: 'circle' }], filters: [{ id: 'a', expression: ['has', 'x'], active: false }] })
    await manager.add({ id: 'above', type: 'vector', source: { data }, style: [{ type: 'circle' }] })
    await manager.setVisibility('v', false)
    // Style layers of other types than the layer's are added to the filter's
    manager.applyStyle('v', [{ type: 'symbol', layout: { 'icon-image': 'marker' } }, { type: 'line' }], 'a')
    expect(map.getLayersOrder()).toEqual(['below~0', 'v~0:0', 'v~0:1', 'v~0:2', 'above~0'])
    expect(map.getLayer('v~0:1')).toMatchObject({ type: 'symbol', layout: { 'icon-image': 'marker', visibility: 'none' }, filter: ['has', '__hidden__'] })
    manager.resetStyle('v', 'a')
    expect(map.getLayersOrder()).toEqual(['below~0', 'v~0:0', 'above~0'])
    expect(map.getLayer('v~0:0')).toMatchObject({ type: 'circle', layout: { visibility: 'none' } })
  })

  it('styles rasters, and the application default style applies to the vector layers', async () => {
    const appDefault = [{ type: 'line', paint: { 'line-width': 4 } }]
    const styled = new LayerManager(Object.freeze({ map, getTime: () => null, getAppDefaultStyle: () => appDefault }))
    await styled.add({ id: 'r', type: 'raster', source: { tiles: ['t'] }, style: [{ type: 'raster', paint: { 'raster-opacity': 0.5, 'raster-saturation': -1 } }] })
    expect(map.getLayer('r').paint).toEqual({ 'raster-opacity': 0.5, 'raster-saturation': -1 })
    await styled.add({ id: 'r2', type: 'raster', source: { tiles: ['t'] } })
    expect(map.getLayer('r2')).toMatchObject({ type: 'raster', paint: {} })
    await styled.add({ id: 'v', type: 'vector', source: { data } })
    expect(map.getLayer('v~0').paint).toEqual({ 'line-width': 4 })
  })
})

// ── Three.js renderer ────────────────────────────────────────────────────────

describe('Three.js renderer style', async () => {
  const THREE = await import('three')
  const { compileStyleValue, compileFilter, toEvaluationFeature } = await import('../src/style/evaluator.js')

  /** Records the groups given to the scene */
  function createScene () {
    return {
      groups: new Map(),
      setGroup (name, group) { this.groups.set(name, group) },
      setGroupVisibility () {},
      removeGroup (name) { this.groups.delete(name) },
      getStyleLayerId: () => null,
      moveBefore () {}
    }
  }

  const feature = (geometry, properties = {}) => ({ type: 'Feature', geometry, properties })
  const data = {
    type: 'FeatureCollection',
    features: [
      feature({ type: 'Point', coordinates: [2, 48] }, { kind: 'a', t: 20, at: 5000 }),
      feature({ type: 'Point', coordinates: [3, 48] }, { kind: 'b', t: 0, at: 9000 }),
      feature({ type: 'LineString', coordinates: [[2, 48], [3, 49]] }, { kind: 'a' }),
      feature({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }, { kind: 'a' })
    ]
  }

  async function setup (definition) {
    const map = createMap()
    map.getZoom = () => 5
    const scene = createScene()
    const manager = new LayerManager(createEngineContext(map), { plugins: [threeJsPlugin()] })
    manager.getRegistry().registerService('threejs', () => scene)
    await manager.add({ id: 't', type: 'vector', renderer: 'threejs', source: { data }, ...definition })
    await flush()
    const objects = () => [...scene.groups.get('t').children].flatMap(group => group.children)
    return { manager, scene, map, objects }
  }

  const hex = (material) => '#' + material.color.getHexString(THREE.SRGBColorSpace)

  it('evaluates values and filters like MapLibre', () => {
    const color = compileStyleValue('point.color', ['interpolate', ['linear'], ['get', 't'], 0, 'blue', 10, 'red'])
    expect(color.evaluate(toEvaluationFeature(data.features[0]))).toEqual([1, 0, 0, 1])
    expect(color.zoomDependent).toBe(false)
    const radius = compileStyleValue('point.size', ['interpolate', ['linear'], ['zoom'], 0, 1, 10, 11])
    expect(radius.evaluate(undefined, { zoom: 5 })).toBe(6)
    expect(radius.zoomDependent).toBe(true)
    const polygons = compileFilter(polygonFilter)
    expect(data.features.map(f => polygons(toEvaluationFeature(f)))).toEqual([false, false, false, true])
  })

  it('draws the features with the layer style, data-driven values included', async () => {
    const { objects } = await setup({
      style: [
        { type: 'circle', filter: pointFilter, paint: { 'circle-color': ['match', ['get', 'kind'], 'a', '#ff0000', '#0000ff'], 'circle-radius': 4, 'circle-opacity': 0.5 } },
        { type: 'line', filter: lineFilter, paint: { 'line-color': 'green' } },
        { type: 'fill', filter: polygonFilter, paint: { 'fill-color': '#ffff00' } },
        { type: 'line', filter: polygonFilter, paint: { 'line-color': '#000000' } }
      ]
    })
    const [pointA, pointB, line, fill, outline] = objects()
    expect(pointA).toBeInstanceOf(THREE.Points)
    expect([hex(pointA.material), pointA.material.size, pointA.material.opacity, pointA.material.transparent]).toEqual(['#ff0000', 8, 0.5, true])
    expect(hex(pointB.material)).toBe('#0000ff')
    expect(hex(line.material)).toBe('#008000')
    expect(fill).toBeInstanceOf(THREE.Mesh)
    expect(hex(fill.material)).toBe('#ffff00')
    expect(outline).toBeInstanceOf(THREE.LineLoop)
    expect(hex(outline.material)).toBe('#000000')
  })

  it('only draws the kinds of geometry the style has style layers for', async () => {
    const { objects } = await setup({ style: [{ type: 'circle', filter: ['==', ['get', 'kind'], 'b'] }] })
    expect(objects().map(o => o.type)).toEqual(['Points'])
  })

  it('applies the filters, their styles and the time window, and restyles', async () => {
    const { manager, objects } = await setup({
      style: [{ type: 'circle', paint: { 'circle-color': 'red' } }, { type: 'line' }, { type: 'fill' }, { type: 'line', filter: polygonFilter }],
      filters: [
        { id: 'a', expression: ['==', ['get', 'kind'], 'a'], style: [{ type: 'circle', paint: { 'circle-color': 'blue' } }] },
        { id: 'b', expression: ['==', ['get', 'kind'], 'b'], active: false }
      ],
      time: { field: 'at', step: 1000 }
    })
    expect(objects().map(o => o.type)).toEqual(['Points', 'Line', 'Mesh', 'LineLoop']) // kind 'b' filter inactive
    expect(hex(objects()[0].material)).toBe('#0000ff')

    manager.setFilterActive('t', 'b', true)
    manager.applyStyle('t', [{ type: 'circle', paint: { 'circle-color': 'yellow' } }], 'b')
    await flush()
    expect(objects().filter(o => o.type === 'Points').map(o => hex(o.material))).toEqual(['#0000ff', '#ffff00'])

    await manager.setTime(new Date(5000))
    await flush()
    // Only the features of the time window (at ∈ [5000, 6000[) are drawn
    expect(objects().map(o => o.type)).toEqual(['Points'])
  })

  it('warns about what WebGL lines and points cannot draw', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await setup({
      style: [
        { type: 'circle', paint: { 'circle-stroke-width': 2 } },
        { type: 'symbol', layout: { 'icon-image': 'car' } },
        { type: 'line', paint: { 'line-width': 3, 'line-dasharray': [2, 2] } }
      ]
    })
    const messages = warn.mock.calls.map(c => c[0])
    expect(messages).toEqual(expect.arrayContaining([
      '[Style] layer "t": "icon-image" is not drawn by the threejs renderer (no icons), ignored.',
      '[Style] layer "t": "circle-stroke-width" is not drawn by the threejs renderer (no point outline), ignored.',
      '[Style] layer "t": "line-width" is not drawn by the threejs renderer (WebGL lines are 1 px wide), ignored.',
      '[Style] layer "t": "line-dasharray" is not drawn by the threejs renderer (MapLibre-only property), ignored.'
    ]))
    warn.mockRestore()
  })

  it('rebuilds on zoom only when a value depends on it, and releases the materials', async () => {
    const { manager, map, scene } = await setup({ style: [{ type: 'circle', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 0, 1, 10, 11] } }] })
    const first = scene.groups.get('t')
    const material = first.children[0].children[0].material
    const dispose = vi.spyOn(material, 'dispose')
    map.fire('zoomend')
    expect(scene.groups.get('t')).not.toBe(first)
    expect(dispose).toHaveBeenCalled()
    manager.remove('t')
    map.fire('zoomend')
    expect(scene.groups.has('t')).toBe(false)
  })
})

// ── Color ramps & deck.gl style ──────────────────────────────────────────────

describe('field color ramps', async () => {
  const { resolveFieldStyle, loadFieldStyle, stopsDomain } = await import('../src/style/ramp.js')
  const { compileStyleValue } = await import('../src/style/evaluator.js')
  const relief = (paint) => [{ type: 'color-relief', paint }]
  const resolve = (style) => resolveFieldStyle(readStyleModel(style).field, { compile: compileStyleValue })

  it('builds a lookup table of a ramp once, and indexes the values over a domain', async () => {
    const { colorLookupTable, lookupIndex, lookupScale, LOOKUP_TABLE_SIZE } = await import('../src/style/ramp.js')
    const table = colorLookupTable(['#000000', '#ffffff'])
    expect(colorLookupTable(['#000000', '#ffffff'])).toBe(table)
    expect(table).toHaveLength(LOOKUP_TABLE_SIZE * 4)
    expect([...table.slice(0, 4)]).toEqual([0, 0, 0, 255])
    expect([...table.slice(-4)]).toEqual([255, 255, 255, 255])
    expect([...colorLookupTable(['#ff0000']).slice(-4)]).toEqual([255, 0, 0, 255])
    const scale = lookupScale([10, 20])
    expect(lookupIndex(10, 10, scale)).toBe(0)
    expect(lookupIndex(20, 10, scale)).toBe((LOOKUP_TABLE_SIZE - 1) * 4)
    expect(lookupIndex(-5, 10, scale)).toBe(0)
    expect(lookupIndex(99, 10, scale)).toBe((LOOKUP_TABLE_SIZE - 1) * 4)
    expect(lookupIndex(Number.NaN, 10, scale)).toBe(0)
    expect(lookupIndex(15, 10, scale) / 4).toBe(128)
  })

  it('samples the color-relief color over its stops, else uses the default ramp', () => {
    const { colorRange, domain, opacity } = resolve(relief({ 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, '#000000', 10, '#ffffff'], 'color-relief-opacity': 0.5 }))
    expect([domain, opacity]).toEqual([[0, 10], 0.5])
    expect(colorRange).toHaveLength(64)
    expect([colorRange[0], colorRange[63]]).toEqual(['#000000', '#ffffff'])
    const steps = resolve(relief({ 'color-relief-color': ['step', ['elevation'], 'blue', 5, 'red', 8, 'green'] })).colorRange
    expect([steps[0], steps[63]]).toEqual(['#ff0000', '#008000'])
    expect(stopsDomain(['step', ['elevation'], 'blue', 5, 'red', 8, 'green'])).toEqual([5, 8])
    expect(resolve(relief({ 'color-relief-color': 'red' })).colorRange).toEqual(['#ff0000', '#ff0000'])
    expect(resolve([]).colorRange).toEqual(['#2166ac', '#f7f7f7', '#b2182b'])
  })

  it('reads relative stops as positions in [0, 1] of the range of the data', () => {
    const relative = (paint, domain = 'relative') => [{ type: 'color-relief', metadata: { domain }, paint }]
    const { colorRange, domain, relative: isRelative } = resolve(relative({ 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, '#000000', 1, '#ffffff'] }))
    expect([domain, isRelative]).toEqual([undefined, true])
    expect([colorRange[0], colorRange[63]]).toEqual(['#000000', '#ffffff'])
    // The ramp covers [0, 1] whatever the stops: the end colors before and after them
    const inner = resolve(relative({ 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0.5, '#000000', 1, '#ffffff'] })).colorRange
    expect([inner[0], inner[31], inner[63]]).toEqual(['#000000', '#000000', '#ffffff'])
    // Without color, the default ramp over the range of the data
    expect(resolve(relative({}))).toMatchObject({ colorRange: ['#2166ac', '#f7f7f7', '#b2182b'], domain: undefined, relative: true })
    // 'absolute' is the default
    expect(resolve(relative({ 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, '#000000', 10, '#ffffff'] }, 'absolute'))).toMatchObject({ domain: [0, 10] })
    expect(resolve(relative({ 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, '#000000', 10, '#ffffff'] }, 'absolute')).relative).toBeUndefined()
  })

  it('warns about an unknown domain and relative stops out of [0, 1]', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const ramp = ['interpolate', ['linear'], ['elevation'], 255, '#000000', 313, '#ffffff']
    expect(resolve([{ type: 'color-relief', metadata: { domain: 'auto' }, paint: { 'color-relief-color': ramp } }]).domain).toEqual([255, 313])
    expect(warn).toHaveBeenLastCalledWith(expect.stringMatching(/unknown "metadata.domain" "auto"/))
    resolve([{ type: 'color-relief', metadata: { domain: 'relative' }, paint: { 'color-relief-color': ramp } }])
    expect(warn).toHaveBeenLastCalledWith(expect.stringMatching(/positions in \[0, 1\], got \[255, 313\]/))
    warn.mockRestore()
  })

  it('warns when an expression has no stops, and loads the evaluator only when needed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(resolve(relief({ 'color-relief-color': ['case', ['>', ['elevation'], 1], 'red', 'blue'] })).colorRange).toEqual(['#2166ac', '#f7f7f7', '#b2182b'])
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/needs top-level interpolate or step stops/))
    warn.mockRestore()
    expect(await loadFieldStyle({ opacity: 0.4 })).toEqual({ colorRange: ['#2166ac', '#f7f7f7', '#b2182b'], domain: undefined, opacity: 0.4 })
    expect((await loadFieldStyle({ color: ['interpolate', ['linear'], ['elevation'], 0, '#000000', 1, '#ffffff'] })).colorRange).toHaveLength(64)
  })

  it('colors gridded fields with the resolved ramp', async () => {
    const map = createMap()
    const manager = new LayerManager(createEngineContext(map))
    await manager.add({
      id: 'f',
      type: 'field',
      rendering: 'raster',
      source: { url: 'kazarr://h/ds' },
      style: relief({ 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 250, '#0000ff', 310, '#ff0000'], 'color-relief-opacity': 0.7 })
    })
    const values = manager.getLayer('f').getAdapter()._fieldStyleValues
    expect(values.domain).toEqual([250, 310])
    expect(values.colorRange.at(-1)).toBe('#ff0000')
    expect(map.getLayer('f').paint).toEqual({ 'raster-opacity': 0.7 })
  })
})

describe('deck.gl style', async () => {
  const { pointCloudStyle, meshStyle } = await import('../src/renderers/deckgl/style.js')

  it('styles point clouds with constants only', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(pointCloudStyle(readStyleModel([{ type: 'circle', paint: { 'circle-color': 'red', 'circle-radius': 3, 'circle-opacity': 0.5 } }])))
      .toEqual({ color: [255, 0, 0, 255], size: 3, opacity: 0.5 })
    expect(pointCloudStyle(readStyleModel([{ type: 'circle', paint: { 'circle-color': ['get', 'c'] } }, { type: 'line' }]), 'layer "pc"'))
      .toEqual({ color: undefined, size: 5, opacity: 1 })
    expect(warn.mock.calls.map(c => c[0])).toEqual([
      '[Style] layer "pc": "line" is not drawn by the deckgl renderer (not used by a point cloud), ignored.',
      '[Style] layer "pc": "point.color" is not drawn by the deckgl renderer (the points of a point cloud have no properties, only constants (or global state) are supported), ignored.'
    ])
    warn.mockRestore()
  })

  it('colors meshes from the color-relief style layer', () => {
    expect(meshStyle(readStyleModel([{ type: 'color-relief', paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, '#000000', 1, '#ffffff'] } }])))
      .toMatchObject({ domain: [0, 1], opacity: 1 })
  })

  it('applies the layer style to its deck.gl layers', async () => {
    const { DeckGlLayerAdapter } = await import('../src/renderers/deckgl/DeckGlLayerAdapter.js')
    const layer = {
      id: 'pc',
      definition: { type: 'point-cloud', source: { format: 'las' } },
      getStyleModel: () => readStyleModel([{ type: 'circle', paint: { 'circle-color': '#00ff00', 'circle-radius': 4 } }])
    }
    const adapter = new DeckGlLayerAdapter(layer)
    expect(adapter._pointCloudProps()).toEqual({ pointSize: 4, opacity: 1, getColor: [0, 255, 0, 255] })
    layer.definition.source.format = '3d-tiles'
    expect(adapter._pointCloudProps()).toMatchObject({ getPointColor: [0, 255, 0, 255] })
  })
})

// ── Global state ─────────────────────────────────────────────────────────────

describe('global state', async () => {
  const { compileStyleValue, compileFilter } = await import('../src/style/evaluator.js')
  const { globalStateRefs } = await import('../src/style/model.js')
  const { pointCloudStyle, meshStyle } = await import('../src/renderers/deckgl/style.js')

  it('evaluates the style values and filters with the state given at compilation, following its changes', () => {
    const globalState = { alert: false, kind: 'a' }
    const color = compileStyleValue('line.color', ['case', ['global-state', 'alert'], 'red', 'blue'], 'style', { globalState })
    expect(color.constant).toBe(true) // the same for every feature: evaluated again on a change
    expect(color.evaluate()).toEqual([0, 0, 1, 1])
    globalState.alert = true
    expect(color.evaluate()).toEqual([1, 0, 0, 1])

    const filter = compileFilter(['==', ['get', 'kind'], ['global-state', 'kind']], 'filter', { globalState })
    const feature = (kind) => ({ type: 1, properties: { kind } })
    expect([filter(feature('a')), filter(feature('b'))]).toEqual([true, false])
    globalState.kind = 'b'
    expect([filter(feature('a')), filter(feature('b'))]).toEqual([false, true])
  })

  it('lists the variables a style reads', () => {
    const style = [
      { type: 'circle', filter: ['>=', ['get', 'level'], ['global-state', 'minLevel']], paint: { 'circle-color': ['case', ['global-state', 'alert'], 'red', 'blue'] } },
      { type: 'line', paint: { 'line-color': ['literal', ['global-state', 'not-read']] } }
    ]
    expect([...globalStateRefs(style)]).toEqual(['minLevel', 'alert'])
    expect(globalStateRefs('red').size).toBe(0)
  })

  it('styles point clouds and meshes with the state', () => {
    const globalState = { size: 4, dark: true }
    expect(pointCloudStyle(readStyleModel([{ type: 'circle', paint: { 'circle-radius': ['global-state', 'size'] } }]), 'pc', { globalState }))
      .toMatchObject({ size: 4 })
    const relief = [{ type: 'color-relief', paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, ['case', ['global-state', 'dark'], '#000000', '#ffffff'], 1, '#ff0000'] } }]
    expect(meshStyle(readStyleModel(relief), 'mesh', { globalState }).colorRange[0]).toBe('#000000')
    globalState.dark = false
    expect(meshStyle(readStyleModel(relief), 'mesh', { globalState }).colorRange[0]).toBe('#ffffff')
  })

  it('restyles the renderings evaluating the style when a variable they read changes', async () => {
    const globalState = { mode: 'a' }
    const context = Object.freeze({ ...createEngineContext(createMap()), getGlobalState: () => globalState })
    const manager = new LayerManager(context, { plugins: [fakePlugin(createProvider())] })
    const style = [{ type: 'circle', paint: { 'circle-color': ['match', ['global-state', 'mode'], 'a', 'red', 'blue'] } }]
    await manager.add({ id: 'styled', type: 'fake', source: { url: 'fake://data', format: 'fake' }, style })
    await manager.add({ id: 'filtered', type: 'fake', source: { url: 'fake://data', format: 'fake' }, filters: [{ id: 'f', expression: ['==', ['get', 'level'], ['global-state', 'level']] }] })
    await manager.add({ id: 'other', type: 'fake', source: { url: 'fake://data', format: 'fake' } })
    const restyles = (id) => manager.getLayer(id).getAdapter().count('applyStyle')
    const before = ['styled', 'filtered', 'other'].map(restyles)

    expect(manager.getLayer('styled').getGlobalState()).toBe(globalState)
    expect(await manager.globalStateChanged(['mode'])).toEqual(['styled'])
    expect(await manager.globalStateChanged(['level', 'unknown'])).toEqual(['filtered'])
    expect(['styled', 'filtered', 'other'].map(restyles)).toEqual([before[0] + 1, before[1] + 1, before[2]])
  })

  it('leaves the MapLibre layers to MapLibre', async () => {
    const manager = new LayerManager(createEngineContext(createMap()))
    await manager.add({ id: 'v', type: 'vector', source: { data: { type: 'FeatureCollection', features: [] } }, style: [{ type: 'circle', paint: { 'circle-radius': ['global-state', 'size'] } }] })
    const adapter = manager.getLayer('v').getAdapter()
    const applyStyle = vi.spyOn(adapter, 'applyStyle')
    expect(adapter.evaluatesGlobalState).toBe(false)
    expect(await manager.globalStateChanged(['size'])).toEqual(['v']) // its legend may change
    expect(applyStyle).not.toHaveBeenCalled()
  })
})
