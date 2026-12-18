import { vi, describe, it, expect, beforeEach } from 'vitest'

// The node build of common-graphics needs `sharp`, irrelevant here
vi.mock('@kalisio/common-graphics/shapes', () => ({ ShapeFactory: class { has () { return false } } }))

const { normalizeUnit } = await import('../src/data/units.js')
const { normalizeLayerDefinition } = await import('../src/layers/definition.js')
const { LayerManager } = await import('../src/layers/LayerManager.js')
const { KazarrProvider } = await import('../src/data/providers/KazarrProvider.js')

const MISSING = 3.4028234663852886e38
const METADATA = {
  variables: {
    temperature2m: { dimensions: ['step', 'latitude', 'longitude'], attributes: { long_name: '2 metre temperature', units: 'K', GRIB_missingValue: MISSING } },
    windSpeed10m: { dimensions: ['step', 'latitude', 'longitude'], attributes: { long_name: '10 metre wind speed', units: 'm s**-1', GRIB_missingValue: MISSING } },
    totalPrecipitation: { dimensions: ['step', 'latitude', 'longitude'], attributes: { units: 'kg m**-2', valid_min: 0, valid_max: 50 } }
  }
}

/** fetch answering the metadata, and `responses[endpoint]` for the data requests */
function stubKazarr (responses = {}) {
  const requests = []
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    requests.push(url)
    const endpoint = new URL(url).pathname.split('/').pop()
    const body = endpoint === 'metadata' ? METADATA : structuredClone(responses[endpoint])
    return { ok: true, json: async () => body }
  }))
  return requests
}

const definition = (extra = {}) => normalizeLayerDefinition({ id: 'k', type: 'field', source: { url: 'kazarr://h/ds', options: { variable: 'temperature2m' } }, ...extra })

describe('unit notation', () => {
  it('reads the notations of the datasets', () => {
    expect(normalizeUnit('m s**-1')).toEqual({ code: 'm/s', symbol: 'm/s' })
    expect(normalizeUnit('m.s-1')).toEqual({ code: 'm/s', symbol: 'm/s' })
    expect(normalizeUnit('kg m**-2')).toEqual({ code: 'kg/m2', symbol: 'kg/m²' })
    expect(normalizeUnit('m2 s-2')).toEqual({ code: 'm2/s2', symbol: 'm²/s²' })
    expect(normalizeUnit('Degree true')).toEqual({ code: 'deg', symbol: '°' })
    expect(normalizeUnit('degrees_north')).toEqual({ code: 'degN', symbol: '°N' })
    expect(normalizeUnit('K')).toEqual({ code: 'K', symbol: 'K' })
    expect(normalizeUnit('1')).toEqual({ code: '1', symbol: '' })
    expect(normalizeUnit('some unit (weird)')).toEqual({ code: 'some unit (weird)', symbol: 'some unit (weird)' })
    expect(normalizeUnit('')).toBeNull()
  })
})

/** The application's transformation: kelvin to degrees Celsius, m/s to km/h */
const transformValues = vi.fn(({ units }) => {
  if (units?.code === 'K') return { transform: (value) => value - 273.15, units: '°C' }
  if (units?.code === 'm/s') return (value) => value * 3.6 // the unit stays (for the example)
})

describe('values transformed by the application', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    transformValues.mockClear()
  })

  it('describes a variable with the unit of its transformed values, once per variable', async () => {
    stubKazarr()
    const provider = new KazarrProvider(definition(), { transformValues })
    expect(await provider.describeVariable('temperature2m')).toMatchObject({
      description: '2 metre temperature', units: { code: 'degC', symbol: '°C' }, sourceUnits: { code: 'K' }, missingValue: MISSING
    })
    await provider.describeVariable('temperature2m')
    expect(transformValues).toHaveBeenCalledTimes(1)
    expect(transformValues).toHaveBeenCalledWith({ layerId: 'k', definition: expect.objectContaining({ id: 'k' }), variable: 'temperature2m', units: { code: 'K', symbol: 'K' } })
    expect(await provider.describeVariable('totalPrecipitation')).toMatchObject({ units: { code: 'kg/m2', symbol: 'kg/m²' }, transform: null, domain: [0, 50] })
  })

  it('transforms the gridded and mesh values, the missing ones becoming null', async () => {
    stubKazarr({ extract: { shape: [1, 3], longitudes: [0, 1, 2], latitudes: [0, 0, 0], values: { temperature2m: [273.15, MISSING, 283.15] } } })
    const provider = new KazarrProvider(definition(), { transformValues })
    const raw = await provider.get({ format: 'raw', longitude: { min: 0, max: 2 }, latitude: { min: -1, max: 1 } })
    expect(raw.values.temperature2m).toEqual([0, null, 10])

    stubKazarr({ extract: { vertices: [0, 0, 0], indices: [0], values: [300.15] } })
    const mesh = await new KazarrProvider(definition(), { transformValues }).get({ format: 'mesh', longitude: { min: 0, max: 2 }, latitude: { min: -1, max: 1 } })
    expect(mesh.values[0]).toBeCloseTo(27)
  })

  it('transforms the probes, with the units to display', async () => {
    const probe = {
      type: 'FeatureCollection',
      properties: { variables: { temperature2m: { long_name: '2 metre temperature', units: 'K' }, windSpeed10m: { units: 'm s**-1' } } },
      features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [2, 48] }, properties: { id: 0, temperature2m: [283.15], windSpeed10m: [10] } }]
    }
    stubKazarr({ probe })
    const result = await new KazarrProvider(definition(), { transformValues }).probe({ longitude: 2, latitude: 48 })
    expect(result.values).toEqual([
      { name: 'temperature2m', value: 10, label: '2 metre temperature', units: '°C', unitsCode: 'degC' },
      { name: 'windSpeed10m', value: 36, units: 'm/s', unitsCode: 'm/s' }
    ])
  })

  it('requests the metadata once for concurrent descriptions', async () => {
    const requests = stubKazarr()
    const provider = new KazarrProvider(definition(), { transformValues })
    const [temperature, wind] = await Promise.all([provider.describeVariable('temperature2m'), provider.describeVariable('windSpeed10m')])
    expect(temperature.units).toEqual({ code: 'degC', symbol: '°C' })
    expect(wind.units).toEqual({ code: 'm/s', symbol: 'm/s' })
    expect(requests.filter(url => url.endsWith('/metadata'))).toHaveLength(1)
  })

  it('requests nothing more without transformation', async () => {
    const requests = stubKazarr({ extract: { shape: [1, 1], longitudes: [0], latitudes: [0], values: { temperature2m: [280] } } })
    const raw = await new KazarrProvider(definition()).get({ format: 'raw', longitude: { min: 0, max: 1 }, latitude: { min: 0, max: 1 } })
    expect(raw.values.temperature2m).toEqual([280])
    expect(requests.map(url => new URL(url).pathname.split('/').pop())).toEqual(['extract'])
  })

  const createMap = () => ({
    on () {},
    off () {},
    once () {},
    fire () {},
    triggerRepaint () {},
    getZoom: () => 3,
    getLayersOrder: () => [],
    getLayer: () => undefined,
    addLayer () {},
    getStyle: () => ({ layers: [] }),
    addSource () {},
    getSource: () => ({ setData (data) { this.data = data } }),
    removeSource () {},
    hasImage: () => true,
    setFilter () {}
  })

  it('gives the legend of a field in the unit of the transformed values', async () => {
    stubKazarr()
    const manager = new LayerManager(Object.freeze({ map: createMap(), getTime: () => null, getAppDefaultStyle: () => null }), { transformValues })
    await manager.add({ id: 't', type: 'field', source: { url: 'kazarr://h/ds', options: { variable: 'temperature2m' } }, style: [{ type: 'color-relief', paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'], -10, 'blue', 30, 'red'] } }] })
    expect((await manager.getLayerLegend('t')).sections[0].content).toMatchObject({ units: '°C', unitsCode: 'degC', domain: [-10, 30] })
  })

  it('transforms the numeric properties of GeoJSON data, without touching the input', async () => {
    const byProperty = vi.fn(({ variable }) => variable === 'temp' ? (value) => value - 273.15 : null)
    const manager = new LayerManager(Object.freeze({ map: createMap(), getTime: () => null, getAppDefaultStyle: () => null }), { transformValues: byProperty })
    const data = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: { name: 'a', temp: 283.15, count: 2 } },
        { type: 'Feature', geometry: { type: 'Point', coordinates: [1, 1] }, properties: { name: 'b', temp: [273.15, 274.15], count: 3 } }
      ]
    }
    const layer = await manager.add({ id: 'v', type: 'vector', source: { data } })
    expect(layer.getData().features.map(f => f.properties.temp)).toEqual([10, [0, 1]])
    expect(layer.getData().features[0].properties).toMatchObject({ name: 'a', count: 2 })
    expect(data.features[0].properties.temp).toBe(283.15)
    expect(byProperty.mock.calls.map(([context]) => [context.variable, context.units])).toEqual([['temp', null], ['count', null]])
  })
})
