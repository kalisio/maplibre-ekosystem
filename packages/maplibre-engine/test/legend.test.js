import { vi, describe, it, expect, beforeEach } from 'vitest'

// The node build of common-graphics needs `sharp`: a ShapeFactory recording the shapes it renders
vi.mock('@kalisio/common-graphics/shapes', () => ({
  ShapeFactory: class {
    has (shape) { return ['circle', 'rect', 'polyline', 'star', 'triangle'].includes(shape) }
    build (options) { return { toSVG: () => `<svg data-options='${JSON.stringify(options)}'></svg>` } }
  }
}))

const { LayerManager } = await import('../src/layers/LayerManager.js')
const { normalizeLayerDefinition, LayerDefinitionError } = await import('../src/layers/definition.js')
const { INTERNAL_EVENTS } = await import('../src/layers/InternalEvents.js')
const { setImageSource, iconClassesToName, isIconClasses } = await import('../src/style/index.js')
const { findClassifier } = await import('../src/legend/classify.js')
const { FieldDomain, attributesDomain } = await import('../src/data/fieldDomain.js')

/** Minimal MapLibre map: style layers, sources, zoom and rendered features */
function createMap () {
  const layers = []
  const sources = new Map()
  const indexOf = (id) => layers.findIndex(layer => layer.id === id)
  return {
    zoom: 5,
    rendered: [],
    fired: [],
    on () {},
    off () {},
    once () {},
    fire (type, data) { this.fired.push([type, data]) },
    triggerRepaint () {},
    getZoom () { return this.zoom },
    getStyle: () => ({ layers: [...layers] }),
    getLayersOrder: () => layers.map(layer => layer.id),
    getLayer: (id) => layers.find(layer => layer.id === id),
    addLayer (layer, beforeId) {
      const index = beforeId === undefined ? -1 : indexOf(beforeId)
      const copy = { ...layer, layout: { ...layer.layout }, paint: { ...layer.paint } }
      if (index === -1) layers.push(copy)
      else layers.splice(index, 0, copy)
    },
    moveLayer (id, beforeId) {
      const [layer] = layers.splice(indexOf(id), 1)
      const index = beforeId === undefined ? -1 : indexOf(beforeId)
      if (index === -1) layers.push(layer)
      else layers.splice(index, 0, layer)
    },
    removeLayer (id) { layers.splice(indexOf(id), 1) },
    setLayoutProperty (id, key, value) { layers[indexOf(id)].layout[key] = value },
    setPaintProperty (id, key, value) { layers[indexOf(id)].paint[key] = value },
    setFilter (id, filter) { layers[indexOf(id)].filter = filter },
    addSource (id, source) { sources.set(id, { ...source, setData () {}, setTiles (tiles) { this.tiles = tiles } }) },
    getSource: (id) => sources.get(id),
    removeSource (id) { sources.delete(id) },
    hasImage: () => true,
    addImage () {},
    getImage: () => null,
    queryRenderedFeatures (options) {
      return this.rendered.filter(feature => options.layers.includes(feature.layer.id))
    }
  }
}

const point = (properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties })
const line = (properties) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] }, properties })
const collection = (...features) => ({ type: 'FeatureCollection', features })
/** A feature as `queryRenderedFeatures()` returns it */
const rendered = (styleLayerId, feature) => ({ ...feature, layer: { id: styleLayerId } })

/** Shape options of an item, read back from the SVG of the mocked ShapeFactory */
const svgOptions = (item) => JSON.parse(item.svg.match(/data-options='(.*)'/)[1])
const kshape = (item) => item.symbol['media/KShape'].options

describe('legend definition', () => {
  it('accepts KDK legend sections, false, or nothing', () => {
    const base = { id: 'v', type: 'vector', source: { data: collection() } }
    expect(normalizeLayerDefinition(base).legend).toBeNull()
    expect(normalizeLayerDefinition({ ...base, legend: false }).legend).toBe(false)
    const section = { type: 'symbols', label: 'L', content: { a: [{ symbol: { 'media/KShape': { options: { shape: 'circle' } } }, label: 'A' }] } }
    expect(normalizeLayerDefinition({ ...base, legend: section }).legend).toEqual([section])
  })

  it('reports invalid sections', () => {
    const define = (legend) => normalizeLayerDefinition({ id: 'v', type: 'vector', source: { data: collection() }, legend })
    expect(() => define([{ label: 'x' }])).toThrow(LayerDefinitionError)
    expect(() => define([{ type: 'symbols', content: { a: {} } }])).toThrow(/legend\[0\]\.content\.a/)
    expect(() => define([{ type: 'symbols', content: { a: [{ label: 'no symbol' }] } }])).toThrow(/symbol/)
    expect(() => define([{ type: 'symbols', minZoom: 'x', content: {} }])).toThrow(/minZoom/)
  })
})

describe('legend classes', () => {
  it('reads the categories of a match, with the fallback', () => {
    const classifier = findClassifier(['match', ['get', 'kind'], ['a', 'b'], 'red', 'c', 'blue', 'grey'])
    expect(classifier.property).toBe('kind')
    expect(classifier.classes.map(c => c.label)).toEqual(['a, b', 'c', undefined])
    expect(classifier.classes.at(-1)).toMatchObject({ fallback: true })
  })

  it('reads the intervals of a step and the stops of an interpolation, through a zoom interpolation', () => {
    const step = findClassifier(['step', ['to-number', ['get', 'pop']], 2, 10, 4, 100, 8])
    expect(step.classes.map(c => [c.label, c.range])).toEqual([['< 10', [null, 10]], ['10 – 100', [10, 100]], ['≥ 100', [100, null]]])
    const interpolate = findClassifier(['interpolate', ['linear'], ['zoom'], 5, ['interpolate', ['linear'], ['get', 't'], 0, 'blue', 30, 'red'], 10, 'black'])
    expect(interpolate).toMatchObject({ property: 't', kind: 'interpolate' })
    expect(interpolate.classes.map(c => c.value)).toEqual([0, 30])
  })

  it('does not describe what it cannot label', () => {
    expect(findClassifier(['case', ['>', ['get', 'x'], 1], 'red', 'blue'])).toBeNull()
    expect(findClassifier(['get', 'color'])).toBeNull()
    expect(findClassifier('red')).toBeNull()
  })
})

describe('icon classes', () => {
  it('names the sprite image of icon classes', () => {
    expect(iconClassesToName('las la-car')).toBe('car-solid')
    expect(iconClassesToName('lar la-star')).toBe('star')
    expect(iconClassesToName('fa-solid fa-car')).toBe('car-solid')
    expect(iconClassesToName('car-solid')).toBe('car-solid')
    expect(isIconClasses('las la-car')).toBe(true)
    expect(isIconClasses('fa-solid fa-car fa-lg')).toBe(true)
    expect(isIconClasses('car-solid')).toBe(false)
    expect(isIconClasses('my image')).toBe(false)
  })
})

describe('layer legends', () => {
  let map, manager
  beforeEach(() => {
    map = createMap()
    manager = new LayerManager(Object.freeze({ map, getTime: () => null, getAppDefaultStyle: () => null }))
  })

  it('derives one item per geometry kind of the data, with the style symbols', async () => {
    await manager.add({
      id: 'v',
      name: 'Stations',
      type: 'vector',
      source: { data: collection(point({}), line({})) },
      style: [
        { type: 'circle', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-color': 'rgba(0, 0, 255, 0.5)', 'circle-radius': 6, 'circle-stroke-color': 'white', 'circle-stroke-width': 2 } },
        { type: 'line', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#00ff00', 'line-width': 3 } }
      ]
    })
    const legend = await manager.getLayerLegend('v')
    expect(legend).toMatchObject({ layerId: 'v', name: 'Stations', visible: true })
    const [section] = legend.sections
    expect(section).toMatchObject({ type: 'symbols', label: 'Stations', auto: true })
    const items = section.content.Stations
    expect(items.map(item => item.geometry)).toEqual(['point', 'line'])
    expect(kshape(items[0])).toEqual({ shape: 'circle', color: '#0000ff', opacity: 0.5, radius: 6, stroke: { color: '#ffffff', width: 2 } })
    expect(svgOptions(items[0])).toMatchObject({ shape: 'circle', size: [12, 12] })
    expect(kshape(items[1])).toMatchObject({ shape: 'polyline', color: '#00ff00' })
  })

  it('derives the categories of a data-driven style, evaluated by the style expressions', async () => {
    await manager.add({
      id: 'v',
      type: 'vector',
      source: { data: collection(point({ kind: 'a' })) },
      style: [{
        type: 'circle',
        paint: {
          'circle-color': ['match', ['get', 'kind'], 'a', 'red', 'b', 'blue', 'grey'],
          'circle-radius': ['match', ['get', 'kind'], 'a', 10, 4]
        }
      }]
    })
    const { sections: [{ content }] } = await manager.getLayerLegend('v')
    expect(Object.keys(content)).toEqual(['kind'])
    expect(content.kind.map(item => [item.label, item.value, kshape(item).color, kshape(item).radius])).toEqual([
      ['a', 'a', '#ff0000', 10],
      ['b', 'b', '#0000ff', 4],
      [undefined, undefined, '#808080', 4]
    ])
    expect(content.kind.at(-1).fallback).toBe(true)
  })

  it('draws the shape of a shape image, and gives the classes of an icon image', async () => {
    const alert = { shape: 'triangle', color: '#d32f2f', radius: 10, icon: { classes: 'las la-exclamation', color: 'white', size: 10 } }
    setImageSource(map, 'alert', { shape: alert })
    setImageSource(map, 'las la-car', { icon: { classes: 'las la-car' } })
    await manager.add({
      id: 'v',
      type: 'vector',
      source: { data: collection(point({ kind: 'alert' }), point({ kind: 'car' })) },
      style: [{
        type: 'symbol',
        layout: { 'icon-image': ['match', ['get', 'kind'], 'alert', 'alert', 'las la-car'], 'icon-size': 2 },
        paint: { 'icon-color': 'blue' }
      }]
    })
    const items = Object.values((await manager.getLayerLegend('v')).sections[0].content)[0]
    expect(kshape(items[0])).toEqual({ ...alert, radius: 20, icon: { ...alert.icon, size: 20 } })
    expect(kshape(items[1]).icon).toMatchObject({ name: 'las la-car', classes: 'las la-car', color: '#0000ff' })
  })

  it('gives one group per filter, with its merged style', async () => {
    await manager.add({
      id: 'v',
      type: 'vector',
      source: { data: collection(point({})) },
      style: [{ type: 'circle', paint: { 'circle-color': 'red' } }],
      filters: [
        { id: 'f1', name: 'Measurements', expression: ['==', ['get', 'old'], false], style: [{ type: 'circle', paint: { 'circle-color': 'blue' } }] },
        { id: 'f2', name: 'Old measurements', expression: ['==', ['get', 'old'], true], active: false }
      ]
    })
    const { sections: [{ content }] } = await manager.getLayerLegend('v')
    expect(Object.keys(content)).toEqual(['Measurements', 'Old measurements'])
    expect(content.Measurements[0]).toMatchObject({ label: 'Measurements', filterId: 'f1' })
    expect(kshape(content.Measurements[0]).color).toBe('#0000ff')
    expect(kshape(content['Old measurements'][0]).color).toBe('#ff0000')
  })

  it('keeps the KDK legend of the definition, with the SVG of its shapes', async () => {
    const legend = [{
      type: 'symbols',
      label: 'Legend.OBSERVATIONS',
      minZoom: 6,
      content: {
        observations: [{ symbol: { 'media/KShape': { options: { shape: 'circle', color: '#00a9ce', radius: 10 } } }, label: 'Legend.MEASUREMENT' }],
        exceptions: [{ symbol: { 'media/KShape': { options: { shape: 'circle', color: 'black', radius: 10 } } }, label: 'Legend.OLD' }]
      }
    }, { type: 'image', label: 'Legend.IMAGE', content: { src: 'legend.png' } }]
    await manager.add({ id: 'v', type: 'vector', source: { data: collection(point({})) }, legend })
    const { sections } = await manager.getLayerLegend('v')
    expect(sections).toHaveLength(2)
    expect(sections[0].content.observations[0]).toMatchObject({ label: 'Legend.MEASUREMENT', svg: expect.stringContaining('#00a9ce') })
    expect(sections[1]).toEqual(legend[1])

    // Screen: the section is hidden below its min zoom
    map.rendered = [rendered('v~3', point({}))] // the circle layer of the default style
    expect((await manager.getLayerLegend('v', { scope: 'screen' })).sections.map(s => s.type)).toEqual(['image'])
    map.zoom = 7
    expect((await manager.getLayerLegend('v', { scope: 'screen' })).sections).toHaveLength(2)
  })

  it('has no legend when disabled, and none for a raster without definition', async () => {
    await manager.add({ id: 'v', type: 'vector', source: { data: collection(point({})) }, legend: false })
    await manager.add({ id: 'r', type: 'raster', source: { tiles: ['t'] } })
    expect(await manager.getLegend()).toEqual([])
  })

  it('lists the layers top-most first', async () => {
    await manager.add({ id: 'a', type: 'vector', source: { data: collection(point({})) } })
    await manager.add({ id: 'b', type: 'vector', source: { data: collection(point({})) } })
    expect((await manager.getLegend()).map(legend => legend.layerId)).toEqual(['b', 'a'])
    manager.moveLayer('a', 'top')
    expect((await manager.getLegend()).map(legend => legend.layerId)).toEqual(['a', 'b'])
  })

  it('draws the symbols with the values of the global state', async () => {
    const globalState = { alert: false }
    const stateful = new LayerManager(Object.freeze({ map, getTime: () => null, getAppDefaultStyle: () => null, getGlobalState: () => globalState }))
    await stateful.add({
      id: 'v',
      type: 'vector',
      source: { data: collection(point({})) },
      style: [{ type: 'circle', paint: { 'circle-color': ['case', ['global-state', 'alert'], '#ff0000', '#0000ff'] } }]
    })
    const color = async () => kshape((await stateful.getLayerLegend('v')).sections[0].content.v[0]).color
    expect(await color()).toBe('#0000ff')
    globalState.alert = true
    expect(await color()).toBe('#ff0000')
  })

  describe('screen scope', () => {
    const style = [
      { type: 'circle', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-color': ['match', ['get', 'kind'], 'a', 'red', 'b', 'blue', 'grey'] } },
      { type: 'line', filter: ['==', ['geometry-type'], 'LineString'] }
    ]

    it('only keeps the items whose features are rendered', async () => {
      await manager.add({ id: 'v', type: 'vector', source: { data: collection(point({ kind: 'a' }), point({ kind: 'b' }), line({})) }, style })
      map.rendered = [rendered('v~0', point({ kind: 'b' })), rendered('v~0', point({ kind: 'z' }))]
      const { sections: [{ content }] } = await manager.getLayerLegend('v', { scope: 'screen' })
      expect(content.kind.map(item => item.label ?? 'other')).toEqual(['b', 'other'])
      expect(content.v).toBeUndefined() // no line rendered

      const all = await manager.getLayerLegend('v')
      expect(all.sections[0].content.kind).toHaveLength(3)
      expect(all.sections[0].content.v.map(item => item.geometry)).toEqual(['line'])
    })

    it('tests the classes of a step on the distinct rendered values', async () => {
      const step = [{ type: 'circle', paint: { 'circle-color': ['step', ['get', 'level'], 'green', 10, 'orange', 20, 'red'] } }]
      await manager.add({ id: 'v', type: 'vector', source: { data: collection(point({ level: 1 })) }, style: step })
      map.rendered = [...Array(1000).keys()].map(i => rendered('v~0', point({ level: i % 2 === 0 ? 5 : 25 })))
      const { sections: [{ content }] } = await manager.getLayerLegend('v', { scope: 'screen' })
      expect(content.level.map(item => item.range)).toEqual([[null, 10], [20, null]])
    })

    it('leaves out the hidden layers, those out of their zoom range or without rendered features', async () => {
      await manager.add({ id: 'hidden', type: 'vector', visible: false, source: { data: collection(point({})) } })
      await manager.add({ id: 'far', type: 'vector', minzoom: 8, source: { data: collection(point({})) } })
      await manager.add({ id: 'empty', type: 'vector', source: { data: collection(point({})) } })
      await manager.add({ id: 'shown', type: 'vector', source: { data: collection(point({})) } })
      map.rendered = [rendered('far~3', point({})), rendered('shown~3', point({}))]
      expect((await manager.getLegend({ scope: 'screen' })).map(legend => legend.layerId)).toEqual(['shown'])
      expect((await manager.getLegend()).map(legend => [legend.layerId, legend.visible])).toEqual([
        ['shown', true], ['empty', true], ['far', true], ['hidden', false]
      ])
    })

    it('only keeps the active filters, and the KDK items whose filter matches a rendered feature', async () => {
      await manager.add({
        id: 'v',
        type: 'vector',
        source: { data: collection(point({})) },
        filters: [{ id: 'f1', expression: ['has', 'x'] }, { id: 'f2', expression: ['has', 'y'], active: false }]
      })
      map.rendered = [rendered('v~0:3', point({ x: 1 }))]
      const { sections: [{ content }] } = await manager.getLayerLegend('v', { scope: 'screen' })
      expect(Object.keys(content)).toEqual(['f1'])

      const symbol = { 'media/KShape': { options: { shape: 'circle' } } }
      await manager.add({
        id: 'k',
        type: 'vector',
        source: { data: collection(point({})) },
        legend: [{ type: 'symbols', content: { g: [{ symbol, label: 'new', filter: ['!', ['get', 'old']] }, { symbol, label: 'old', filter: ['get', 'old'] }] } }]
      })
      map.rendered = [rendered('k~3', point({ old: false }))]
      const legend = await manager.getLayerLegend('k', { scope: 'screen' })
      expect(legend.sections[0].content.g.map(item => item.label)).toEqual(['new'])
    })
  })
})

describe('field color scale', () => {
  it('prefers the style domain, then the metadata, then the values received', () => {
    const changes = []
    const domain = new FieldDomain()
    domain.onChange(value => changes.push(value))
    expect(domain.value).toBeNull()
    domain.observe(2, 5)
    domain.observe(1, 3)
    expect([domain.value, domain.source]).toEqual([[1, 5], 'data'])
    domain.reset()
    expect(domain.value).toEqual([1, 5]) // kept until new values arrive
    domain.observe(10, 12)
    expect(domain.value).toEqual([10, 12])
    domain.setFixed([0, 100], 'metadata')
    expect(domain.observe(-5, 200)).toBe(false)
    expect([domain.value, domain.source, domain.isFixed]).toEqual([[0, 100], 'metadata', true])
    expect(changes).toEqual([[2, 5], [1, 5], [10, 12], [0, 100]])
    expect(new FieldDomain([3, 4]).source).toBe('style')
  })

  it('reads the range a dataset declares', () => {
    expect(attributesDomain({ valid_min: 200, valid_max: 330 })).toEqual([200, 330])
    expect(attributesDomain({ valid_range: [0, 1] })).toEqual([0, 1])
    expect(attributesDomain({ actual_range: ['1', '2'] })).toEqual([1, 2])
    expect(attributesDomain({ units: 'K' })).toBeNull()
  })

  describe('field legends', () => {
    let map, manager
    const field = (extra = {}) => ({ id: 'f', name: 'Temperature', type: 'field', source: { url: 'kazarr://h/ds', options: { variable: 'temperature' } }, ...extra })
    const metadata = (variables) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ variables }) })))

    beforeEach(() => {
      vi.unstubAllGlobals()
      map = createMap()
      manager = new LayerManager(Object.freeze({ map, getTime: () => null, getAppDefaultStyle: () => null }))
    })

    it('gives the color scale of the style', async () => {
      metadata({})
      await manager.add(field({ style: [{ type: 'color-relief', paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, '#000000', 10, '#ffffff'], 'color-relief-opacity': 0.5 } }] }))
      const { sections } = await manager.getLayerLegend('f')
      expect(sections).toEqual([{
        type: 'gradient',
        label: 'Temperature',
        content: { colors: expect.any(Array), domain: [0, 10], domainSource: 'style', variable: 'temperature', opacity: 0.5, svg: expect.stringContaining('linearGradient') }
      }])
      expect([sections[0].content.colors[0], sections[0].content.colors.at(-1)]).toEqual(['#000000', '#ffffff'])
    })

    it('reads the domain and units the dataset declares', async () => {
      metadata({ temperature: { units: 'K', long_name: 'Air temperature', valid_min: 200, valid_max: 330 } })
      await manager.add(field())
      const { sections: [{ content }] } = await manager.getLayerLegend('f')
      expect(content).toMatchObject({ domain: [200, 330], domainSource: 'metadata', units: 'K', description: 'Air temperature' })
    })

    it('colors a relative scale over the range of the values received, not the declared one', async () => {
      metadata({ temperature: { units: 'K', valid_min: 200, valid_max: 330 } })
      await manager.add(field({ style: [{ type: 'color-relief', metadata: { domain: 'relative' }, paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, '#000000', 1, '#ffffff'] } }] }))
      expect((await manager.getLayerLegend('f')).sections[0].content).toMatchObject({ domain: null })
      expect((await manager.getLayerLegend('f')).sections[0].content.domainSource).toBeUndefined()
      manager.getLayer('f').getAdapter()._domain.observe(270, 290)
      const { content } = (await manager.getLayerLegend('f')).sections[0]
      expect(content).toMatchObject({ domain: [270, 290], domainSource: 'data' })
      expect([content.colors[0], content.colors.at(-1)]).toEqual(['#000000', '#ffffff'])
    })

    it('shares the range of the values received, and tells when it changes', async () => {
      metadata([{ name: 'temperature', attributes: { units: 'K' } }])
      await manager.add(field())
      expect((await manager.getLayerLegend('f')).sections[0].content).toMatchObject({ domain: null, units: 'K' })
      const domain = manager.getLayer('f').getAdapter()._domain
      domain.observe(270, 280)
      domain.observe(260, 275)
      expect((await manager.getLayerLegend('f')).sections[0].content).toMatchObject({ domain: [260, 280], domainSource: 'data' })
      expect(map.fired.filter(([type]) => type === INTERNAL_EVENTS.LAYER_LEGEND_UPDATED)).toHaveLength(2)
    })

    it('recolors a field restyled, and the raster tiles once the domain settles', async () => {
      metadata({})
      await manager.add(field({ rendering: 'raster' }))
      const adapter = manager.getLayer('f').getAdapter()
      adapter._domain.observe(0, 1)
      await new Promise(resolve => setTimeout(resolve, 300))
      expect(map.getSource('f').tiles[0]).toMatch(/\?v=1$/)

      manager.applyStyle('f', [{ type: 'color-relief', paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 5, '#ff0000', 6, '#0000ff'], 'color-relief-opacity': 0.3 } }])
      await new Promise(resolve => setTimeout(resolve, 10))
      expect([adapter._rasterConfig.colorRange[0], adapter._rasterConfig.colorRange.at(-1)]).toEqual(['#ff0000', '#0000ff'])
      expect(map.getLayer('f').paint['raster-opacity']).toBe(0.3)
      expect(map.getSource('f').tiles[0]).toMatch(/v=2/)
      expect((await manager.getLayerLegend('f')).sections[0].content).toMatchObject({ domain: [5, 6], domainSource: 'style' })
    })
  })
})

describe('Kazarr metadata', async () => {
  // Excerpt of a real `/metadata` response
  const METADATA = {
    id: 'surface/arpege/0.1/2026/10/23/06:00:00Z',
    variables: {
      windSpeed10m: {
        dimensions: ['step', 'latitude', 'longitude'],
        shape: [103, 521, 741],
        attributes: { GRIB_missingValue: 3.4028234663852886e38, long_name: '10 metre wind speed', units: 'm s**-1' }
      },
      temperature2m: { dimensions: ['step', 'latitude', 'longitude'], shape: [103, 521, 741], attributes: { long_name: '2 metre temperature', units: 'K' } }
    },
    coordinates: { latitude: { dimensions: ['latitude'], shape: [521], attributes: { units: 'degrees_north' } } },
    bounding_box: { lon: { min: -32.0, max: 42.0 }, lat: { min: 20.0, max: 72.0 } },
    time_bounds: { min: '2026-10-23T06:00:00.000000000', max: '2026-10-27T12:00:00.000000000' },
    attributes: { GRIB_edition: 2, Conventions: 'CF-1.7' }
  }
  const { KazarrProvider } = await import('../src/data/providers/KazarrProvider.js')
  const { meshResponseToTypedArrays } = await import('../src/renderers/maplibre/customLayers/GriddedFieldGL.js')
  const { missingValueOf, isValidValue } = await import('../src/data/fieldDomain.js')

  beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => METADATA }))))

  it('reads the variables, their attributes and the extents of the dataset', async () => {
    const provider = new KazarrProvider(normalizeLayerDefinition({ id: 'k', type: 'field', source: { url: 'kazarr://h/ds' } }))
    expect(await provider.getVariables()).toEqual(['windSpeed10m', 'temperature2m'])
    expect(await provider.getVariableAttributes('windSpeed10m')).toMatchObject({ units: 'm s**-1', long_name: '10 metre wind speed' })
    expect(await provider.getVariableAttributes('unknown')).toEqual({})
    expect(await provider.getBoundingBox()).toEqual([[-32, 20], [42, 72]])
    const { min, max } = await provider.getTimeBounds()
    expect([min.toISOString(), max.toISOString()]).toEqual(['2026-10-23T06:00:00.000Z', '2026-10-27T12:00:00.000Z'])
  })

  it('leaves the missing values out of the rendering and the color scale', () => {
    const missing = missingValueOf(METADATA.variables.windSpeed10m.attributes)
    expect(isValidValue(Math.fround(missing), missing)).toBe(false)
    expect(isValidValue(12.5, missing)).toBe(true)
    const parsed = meshResponseToTypedArrays({ vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2], values: [3, missing, 7] }, true, missing)
    expect([parsed.min, parsed.max]).toEqual([3, 7])
  })

  it('gives the legend and the extent of a field from the metadata', async () => {
    const map = createMap()
    const manager = new LayerManager(Object.freeze({ map, getTime: () => null, getAppDefaultStyle: () => null }))
    await manager.add({ id: 'w', name: 'Wind', type: 'field', source: { url: 'kazarr://h/ds', options: { variable: 'windSpeed10m' } } })
    expect(manager.getLayerBounds('w')).toEqual([[-32, 20], [42, 72]])
    expect((await manager.getLayerLegend('w')).sections[0].content).toMatchObject({ description: '10 metre wind speed', units: 'm/s', unitsCode: 'm/s', domain: null })
    expect(await manager.getTimeBounds('w')).toMatchObject({ min: new Date('2026-10-23T06:00:00Z') })
  })
})
