// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import { createEventBus } from '@kalisio/common-core/runtime'
import { SelectManager } from '../src/interactions/SelectManager.js'
import { buildFeaturePopupContent, getFeaturePopupPosition } from '../src/interactions/featurePopup.js'
import { selectionPlugin, popupsPlugin, drawPlugin, FEATURE_POPUP_ID } from '../src/interactions/plugins.js'

function createMap () {
  const listeners = {}
  const canvas = { style: { cursor: '' } }
  return {
    featureStates: new Map(),
    on (type, fn) { (listeners[type] ??= []).push(fn) },
    off (type, fn) { listeners[type] = (listeners[type] ?? []).filter(f => f !== fn) },
    fire (type, event) { for (const fn of listeners[type] ?? []) fn(event) },
    listenerCount (type) { return (listeners[type] ?? []).length },
    getCanvasContainer: () => canvas,
    getSource: () => ({}),
    setFeatureState ({ source, id }, state) { this.featureStates.set(`${source}/${id}`, state) },
    removeFeatureState ({ source, id }) { this.featureStates.delete(`${source}/${id}`) }
  }
}

const click = (map, x = 10, y = 20) => map.fire('click', { point: { x, y }, lngLat: { lng: 2, lat: 48 } })

const pointFeature = { type: 'Feature', id: 7, geometry: { type: 'Point', coordinates: [1, 45] }, properties: { name: 'A', count: 3 } }

describe('SelectManager', () => {
  it('emits feature:click with the feature and the screen position', () => {
    const map = createMap()
    const bus = createEventBus()
    const onFeatureClick = vi.fn()
    const pick = vi.fn(() => [
      { layerId: 'cities', feature: pointFeature, source: 'cities' },
      { layerId: 'regions', feature: { type: 'Feature', properties: {} }, source: 'regions' }
    ])
    const events = []
    bus.on('feature:click', ({ data }) => events.push(data))
    // eslint-disable-next-line no-new
    new SelectManager(map, bus, { pick, onFeatureClick })

    click(map, 10, 20)

    expect(pick).toHaveBeenCalledWith({ x: 10, y: 20 })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      layerId: 'cities',
      feature: pointFeature,
      properties: { name: 'A', count: 3 },
      lngLat: [2, 48],
      point: [10, 20]
    })
    expect(events[0].features.map(f => f.layerId)).toEqual(['cities', 'regions'])
    expect(onFeatureClick).toHaveBeenCalledWith(expect.objectContaining({ layerId: 'cities', feature: pointFeature, point: [10, 20] }))
    expect(map.featureStates.get('cities/7')).toEqual({ selected: true })
  })

  it('emits map:click and clears the selection when nothing is picked', () => {
    const map = createMap()
    const bus = createEventBus()
    let hits = [{ layerId: 'cities', feature: pointFeature, source: 'cities' }]
    const manager = new SelectManager(map, bus, { pick: () => hits })
    const mapClicks = []
    const changes = []
    bus.on('map:click', ({ data }) => mapClicks.push(data))
    bus.on('select:changed', ({ data }) => changes.push(data))

    click(map)
    expect(manager.getSelection()).toEqual([7])
    hits = []
    click(map, 5, 6)

    expect(mapClicks).toEqual([{ lngLat: [2, 48], point: [5, 6] }])
    expect(manager.hasSelection()).toBe(false)
    expect(map.featureStates.size).toBe(0)
    expect(changes.at(-1).selectedIds).toEqual([])
  })

  it('highlights a vector tile feature in its layer of the tiles', () => {
    const map = createMap()
    const states = []
    map.setFeatureState = (target, state) => states.push(['set', target, state])
    map.removeFeatureState = (target, key) => states.push(['remove', target, key])
    let hits = [{ layerId: 'parcels', feature: pointFeature, source: 'parcels', sourceLayer: 'cadastre' }]
    // eslint-disable-next-line no-new
    new SelectManager(map, createEventBus(), { pick: () => hits })

    click(map)
    hits = []
    click(map)

    expect(states).toEqual([
      ['set', { source: 'parcels', sourceLayer: 'cadastre', id: 7 }, { selected: true }],
      ['remove', { source: 'parcels', sourceLayer: 'cadastre', id: 7 }, 'selected']
    ])
  })

  it('does not break the click handling when picking throws', () => {
    const map = createMap()
    const bus = createEventBus()
    const mapClick = vi.fn()
    bus.on('map:click', mapClick)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    // eslint-disable-next-line no-new
    new SelectManager(map, bus, { pick: () => { throw new Error('boom') } })
    click(map)
    expect(mapClick).toHaveBeenCalled()
  })

  it('only emits map:click while disabled', () => {
    const map = createMap()
    const bus = createEventBus()
    const pick = vi.fn(() => [{ layerId: 'cities', feature: pointFeature, source: 'cities' }])
    const onFeatureClick = vi.fn()
    const featureClick = vi.fn()
    const mapClick = vi.fn()
    bus.on('feature:click', featureClick)
    bus.on('map:click', mapClick)
    const manager = new SelectManager(map, bus, { pick, onFeatureClick })

    manager.setEnabled(false)
    click(map)
    expect(pick).not.toHaveBeenCalled()
    expect(featureClick).not.toHaveBeenCalled()
    expect(onFeatureClick).not.toHaveBeenCalled()
    expect(mapClick).toHaveBeenCalledWith(expect.objectContaining({ type: 'map:click', data: { lngLat: [2, 48], point: [10, 20] } }))

    manager.setEnabled(true)
    click(map)
    expect(featureClick).toHaveBeenCalledTimes(1)
  })

  it('removes its listeners on destroy', () => {
    const map = createMap()
    const manager = new SelectManager(map, createEventBus())
    manager.destroy()
    expect(map.listenerCount('click')).toBe(0)
    expect(map.listenerCount('mousemove')).toBe(0)
  })
})

describe('feature popup', () => {
  it('lists all the properties by default, as text', () => {
    const feature = { properties: { name: '<img src=x onerror=alert(1)>', nested: { a: 1 }, point_count: 3 } }
    const element = buildFeaturePopupContent(feature)
    const cells = [...element.querySelectorAll('td')].map(td => td.textContent)
    expect(cells).toEqual(['name', '<img src=x onerror=alert(1)>', 'nested', '{"a":1}'])
    expect(element.querySelector('img')).toBeNull()
  })

  it('supports a title, a property selection and labels', () => {
    const element = buildFeaturePopupContent(
      { properties: { name: 'Paris', population: 2100000, code: 75 } },
      { title: 'name', properties: [{ key: 'population', label: 'Population' }, 'missing'] }
    )
    expect(element.querySelector('.kmaplibre-feature-popup__title').textContent).toBe('Paris')
    expect([...element.querySelectorAll('td')].map(td => td.textContent)).toEqual(['Population', '2100000'])
  })

  it('does not repeat the title property in the default list', () => {
    const element = buildFeaturePopupContent({ properties: { name: 'Paris', code: 75 } }, { title: 'name' })
    expect([...element.querySelectorAll('td')].map(td => td.textContent)).toEqual(['code', '75'])
  })

  it('delegates to a custom template', () => {
    const template = vi.fn(() => '<b>custom</b>')
    expect(buildFeaturePopupContent(pointFeature, { template }, { layerId: 'cities' })).toBe('<b>custom</b>')
    expect(template).toHaveBeenCalledWith(pointFeature, { layerId: 'cities' })
  })

  it('is anchored on the point itself for point features', () => {
    expect(getFeaturePopupPosition(pointFeature, [2, 48])).toEqual([1, 45])
    expect(getFeaturePopupPosition({ geometry: { type: 'Polygon' } }, [2, 48])).toEqual([2, 48])
  })
})

describe('plugins', () => {
  /** Plugin context as built by MapEngine, with a fake 'popups' plugin */
  function createContext (definitions = {}, hits = []) {
    const map = createMap()
    const bus = createEventBus()
    const popups = { open: vi.fn(), close: vi.fn() }
    const context = {
      map,
      events: bus,
      layers: { pickFeatures: vi.fn(() => hits), getDefinition: (id) => definitions[id] },
      getPlugin: (name) => name === 'popups' ? popups : undefined,
      whenReady: () => Promise.resolve()
    }
    return { map, bus, popups, context }
  }

  const hit = (layerId) => [{ layerId, feature: pointFeature, source: layerId }]

  it('opens the popup of the clicked layer, merged over the default one', () => {
    const definitions = {
      own: { interaction: { clickable: true, popup: { title: 'name' } } },
      unset: { interaction: { clickable: true, popup: null } },
      disabled: { interaction: { clickable: true, popup: false } }
    }
    const { map, popups, context } = createContext(definitions)
    const { api } = selectionPlugin({ popup: { maxWidth: '200px' } }).setup(context)

    context.layers.pickFeatures.mockReturnValue(hit('own'))
    click(map)
    expect(popups.open).toHaveBeenLastCalledWith(FEATURE_POPUP_ID, [1, 45], expect.any(HTMLElement), expect.objectContaining({ maxWidth: '200px' }))
    expect(popups.open.mock.lastCall[2].textContent).toContain('A')

    context.layers.pickFeatures.mockReturnValue(hit('unset'))
    click(map)
    expect(popups.open).toHaveBeenCalledTimes(2) // the default popup

    context.layers.pickFeatures.mockReturnValue(hit('disabled'))
    click(map)
    expect(popups.open).toHaveBeenCalledTimes(2)

    api.setEnabled(false)
    expect(api.isEnabled()).toBe(false)
    expect(popups.close).toHaveBeenCalledWith(FEATURE_POPUP_ID)
  })

  it('opens no popup without a default when the layer sets none', () => {
    const { map, popups, context } = createContext({ unset: { interaction: { clickable: true, popup: null } } }, hit('unset'))
    selectionPlugin().setup(context)
    click(map)
    expect(popups.open).not.toHaveBeenCalled()
  })

  it('removes its listeners on destroy', () => {
    const { map, context } = createContext()
    const { destroy } = selectionPlugin().setup(context)
    expect(map.listenerCount('click')).toBe(1)
    destroy()
    expect(map.listenerCount('click')).toBe(0)
  })

  it('exposes the popups and drawing APIs', async () => {
    const { context } = createContext()
    const popups = popupsPlugin().setup(context)
    expect(Object.keys(popups.api)).toEqual(['open', 'update', 'moveTo', 'close', 'closeAll', 'isOpen', 'getOpenPopupIds'])
    expect(popups.api.isOpen('x')).toBe(false)
    const draw = drawPlugin().setup(context)
    expect(draw.api.getActiveTool()).toBeNull()
    draw.destroy()
  })
})
