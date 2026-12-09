import 'maplibre-gl/dist/maplibre-gl.css'
import { MapEngine, HttpClient, auth } from '@kalisio/maplibre-engine'
// Optional plugins: only needed because this example showcases the Three.js
// renderer, point clouds / meshes and KML data — a 2D-only app omits them
// (and doesn't need to install three, deck.gl or loaders.gl)
import { threeJsPlugin } from '@kalisio/maplibre-engine/three'
import { deckGlPlugin } from '@kalisio/maplibre-engine/deckgl'
import { kmlPlugin } from '@kalisio/maplibre-engine/kml'
import './style.css'
import { defaultLayers } from './layers.js'
import { styles, shapes } from './styles.js'
import { setupLegend } from './legend.js'

// The Kazarr server and its JWT come from the environment variables
// VITE_KAZARR_URL and VITE_KAZARR_TOKEN, defined when the dev server starts (see README.md).
const kazarrUrl = import.meta.env.VITE_KAZARR_URL || 'http://localhost:5000'
const kazarrToken = import.meta.env.VITE_KAZARR_TOKEN
// --- CONNECTIONS ---
// Authenticated access to the Kazarr service. The layers whose source url
// points to one of its origins (kazarr://localhost:5000/...) use it
// automatically; a layer can also name it with `source.connection: 'kazarr'`.
// The token comes from the VITE_KAZARR_TOKEN environment variable (e.g.
// `VITE_KAZARR_TOKEN=xxx pnpm dev`): without it, no Authorization header is sent.
const kazarrConnection = new HttpClient({
  origins: [kazarrUrl],
  auth: auth.bearer(() => kazarrToken)
})

// --- STATE ---
let engine
const layersState = [...defaultLayers]
const activeMainLayers = new Set()
const activeFilters = new Set()
let styleTarget = null // { layerId, filterId }
let levels = []; let levelMetadata = null
const probe = {
  layerId: null, // layer being probed, null when the pipette is off
  controller: null // AbortController of the pending probe request
}
const PROBE_POPUP_ID = 'probe'
// Layer the levels of the slider are read from; the slider sets the level of
// every Kazarr layer (features and fields), see `setupVerticalSlider()`
const LEVEL_LAYER_ID = 'kazarr-geojson'
const LEVEL_LAYER_IDS = layersState.filter(layer => layer.id.startsWith('kazarr-')).map(layer => layer.id)

// --- DOM ELEMENTS ---
const dom = {
  rightPanel: document.getElementById('right-panel'),
  toggleRightBtn: document.getElementById('toggle-right-panel'),
  floatingToggleBtn: document.getElementById('floating-toggle-btn'),
  layersList: document.getElementById('layers-list'),
  fabAdd: document.getElementById('fab-add-layer'),
  modal: document.getElementById('add-layer-modal'),
  modalCancel: document.getElementById('modal-cancel'),
  modalSubmit: document.getElementById('modal-submit'),
  inputLayerName: document.getElementById('new-layer-name'),
  inputLayerGeojson: document.getElementById('new-layer-geojson'),
  styleModal: document.getElementById('style-modal'),
  styleModalCancel: document.getElementById('style-modal-cancel'),
  styleModalSubmit: document.getElementById('style-modal-submit'),
  styleOptionsContainer: document.getElementById('style-options-container'),
  levelSlider: document.getElementById('right-altitude-slider'),
  timeInput: document.getElementById('time-input'),
  timeSelect: document.getElementById('time-step-select'),
  prevTimeStepBtn: document.getElementById('prev-time-step-btn'),
  nextTimeStepBtn: document.getElementById('next-time-step-btn'),
  mapContainer: document.getElementById('map-container'),
  probeBtn: document.getElementById('probe-btn'),
  probeMenu: document.getElementById('probe-menu'),
  legendPanel: document.getElementById('legend-panel'),
  legendContent: document.getElementById('legend-content'),
  legendToggle: document.getElementById('legend-toggle')
}

// --- INIT ---
function init () {
  const mapContainer = document.getElementById('map-container')

  engine = new MapEngine(mapContainer, {
    style: {
      version: 8,
      name: 'basic-map',
      sources: {},
      sprite: window.location.origin + '/fonts/lineawesome-sprite',
      layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#f8f9fa' } }]
    },
    center: [2.3522, 48.8566],
    zoom: 4,
    scaleControl: true,
    plugins: [threeJsPlugin(), deckGlPlugin(), kmlPlugin()],
    connections: { kazarr: kazarrConnection },
    // Images of common-graphics shapes, made when a style names them
    resolveImage: (id, engine) => shapes[id] && engine.addShape(id, shapes[id])
  })

  engine.on('connection:unauthorized', ({ data: { connection, url, status } }) => {
    console.warn(`[Connection] "${connection}" refused (${status}) for ${url} — check VITE_KAZARR_TOKEN`)
  })

  engine.on('engine:ready', async () => {
    console.log('Engine ready.')
    setupUI()
    setupTimeControls()
    setupProbeTool()
    setupLegend(engine, {
      panel: dom.legendPanel,
      content: dom.legendContent,
      toggle: dom.legendToggle,
      scopes: dom.legendPanel.querySelectorAll('.legend-scope')
    })

    dom.timeInput.value = new Date().toISOString().slice(0, 16)
    const selectedTime = new Date(dom.timeInput.value)
    engine.setTime(selectedTime)

    for (const layer of layersState) {
      // Not awaited: the layers are stacked in the order of these calls anyway
      engine.addLayer(layer).catch(error => console.error(`[Layers] "${layer.id}":`, error.message))

      // The initial visibility and filter states come from the definitions
      if (layer.visible !== false) activeMainLayers.add(layer.id)
      for (const filter of layer.filters ?? []) {
        if (filter.active !== false) activeFilters.add(filter.id)
      }
    }

    renderLayersList()
  })

  // The list shows the layers in the map order
  engine.on('layer:order', () => renderLayersList())

  engine.on('feature:click', ({ data: { layerId, feature, point, lngLat } }) => {
    console.log(`Feature clicked on layer "${layerId}" at screen position`, point, lngLat, feature)
  })

  engine.on('layer:added', async ({ data: { layerId } }) => {
    if (layerId === LEVEL_LAYER_ID) {
      let levelCoordinate
      try {
        levelCoordinate = await engine.getCoordinate(layerId, 'isobaricInhPa')
      } catch (error) {
        console.warn(`[Levels] Cannot read the levels of "${layerId}":`, error.message)
        return
      }
      levels = levelCoordinate.values
      levelMetadata = levelCoordinate.metadata
      console.log('Levels for isobaricInhPa:', levels, levelMetadata)
      setupVerticalSlider()
    }
  })

  // Close menus when clicking outside
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.menu-container')) {
      document.querySelectorAll('.dropdown-menu.show').forEach(m => m.classList.remove('show'))
    }
  })
}

// --- PROBE TOOL (PIPETTE) ---
// Pick a Kazarr layer in the pipette menu, then click the map: the value of
// the layer's dataset at that point (current time and level) is shown in a
// popup, with a loader while the request runs.
function setupProbeTool () {
  dom.probeBtn.addEventListener('click', () => {
    const isOpen = dom.probeMenu.classList.contains('show')
    document.querySelectorAll('.dropdown-menu.show').forEach(m => m.classList.remove('show'))
    if (!isOpen) {
      renderProbeMenu()
      dom.probeMenu.classList.add('show')
    }
    dom.probeBtn.setAttribute('aria-expanded', String(!isOpen))
  })

  // Feature interactions are suspended while probing: every click is a 'map:click'
  engine.on('map:click', ({ data: { lngLat } }) => {
    if (probe.layerId) runProbe(probe.layerId, lngLat)
  })

  // Closing the popup cancels a pending request
  engine.on('popup:close', ({ data: { popupId } }) => {
    if (popupId === PROBE_POPUP_ID) probe.controller?.abort()
  })

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && probe.layerId) setProbeLayer(null)
  })
}

function renderProbeMenu () {
  dom.probeMenu.replaceChildren()

  const header = document.createElement('div')
  header.className = 'dropdown-header'
  header.textContent = 'Couche à sonder'
  dom.probeMenu.appendChild(header)

  // Layers the engine can actually probe (Kazarr-backed and successfully added)
  const probeable = new Set(engine.getProbeableLayers())
  const layers = layersState.filter(layer => probeable.has(layer.id))
  if (layers.length === 0) {
    const empty = document.createElement('button')
    empty.className = 'dropdown-item'
    empty.disabled = true
    empty.textContent = 'Aucune couche Kazarr disponible'
    dom.probeMenu.appendChild(empty)
    return
  }

  for (const layer of layers) {
    const item = document.createElement('button')
    item.className = 'dropdown-item' + (layer.id === probe.layerId ? ' selected' : '')
    item.setAttribute('role', 'menuitemradio')
    item.setAttribute('aria-checked', String(layer.id === probe.layerId))
    item.textContent = layer.name ?? layer.id
    item.addEventListener('click', () => setProbeLayer(layer.id))
    dom.probeMenu.appendChild(item)
  }

  if (probe.layerId) {
    const separator = document.createElement('div')
    separator.className = 'dropdown-separator'
    dom.probeMenu.appendChild(separator)
    const stop = document.createElement('button')
    stop.className = 'dropdown-item'
    stop.textContent = 'Désactiver la pipette'
    stop.addEventListener('click', () => setProbeLayer(null))
    dom.probeMenu.appendChild(stop)
  }
}

/** Turns the pipette on for a layer, or off (`null`) */
function setProbeLayer (layerId) {
  probe.layerId = layerId
  dom.probeMenu.classList.remove('show')
  dom.probeBtn.setAttribute('aria-expanded', 'false')
  dom.probeBtn.classList.toggle('active', !!layerId)
  dom.mapContainer.classList.toggle('probing', !!layerId)
  const layerName = layersState.find(l => l.id === layerId)?.name ?? layerId
  dom.probeBtn.title = layerId ? `Pipette : ${layerName} (Échap pour quitter)` : 'Pipette (Probing)'
  engine.getPlugin('selection').setEnabled(!layerId)
  if (!layerId) {
    probe.controller?.abort()
    engine.getPlugin('popups').close(PROBE_POPUP_ID)
  }
}

async function runProbe (layerId, lngLat) {
  probe.controller?.abort() // a new click replaces the pending probe
  probe.controller = null
  // Opened before the new request is tracked: replacing the previous popup
  // fires its 'popup:close', which must not cancel the new request
  const popups = engine.getPlugin('popups')
  popups.open(PROBE_POPUP_ID, lngLat, buildProbeLoading(), { maxWidth: '300px' })
  const controller = new AbortController()
  probe.controller = controller
  try {
    const result = await engine.probe(layerId, lngLat, {}, { signal: controller.signal })
    if (controller.signal.aborted) return
    popups.update(PROBE_POPUP_ID, buildProbeResult(layerId, lngLat, result))
  } catch (error) {
    if (controller.signal.aborted || error.name === 'AbortError') return
    console.error('[Probe] Request failed:', error)
    popups.update(PROBE_POPUP_ID, buildProbeError(layerId, lngLat, error))
  } finally {
    if (probe.controller === controller) probe.controller = null
  }
}

function buildProbeHeader (container, layerId, lngLat, time) {
  const title = document.createElement('div')
  title.className = 'probe-popup__title'
  title.textContent = layersState.find(l => l.id === layerId)?.name ?? layerId
  container.appendChild(title)

  const meta = document.createElement('div')
  meta.className = 'probe-popup__meta'
  const position = `${lngLat[1].toFixed(4)}°, ${lngLat[0].toFixed(4)}°`
  meta.textContent = time ? `${position} · ${new Date(time).toLocaleString()}` : position
  container.appendChild(meta)
}

function buildProbeLoading () {
  const container = document.createElement('div')
  container.className = 'probe-popup probe-popup__loading'
  const spinner = document.createElement('div')
  spinner.className = 'probe-spinner'
  spinner.setAttribute('role', 'progressbar')
  const label = document.createElement('span')
  label.textContent = 'Sondage en cours…'
  container.append(spinner, label)
  return container
}

function formatProbeValue (value) {
  if (typeof value !== 'number') return value === null || value === undefined ? '—' : String(value)
  if (!Number.isFinite(value)) return '—'
  const magnitude = Math.abs(value)
  if (magnitude !== 0 && (magnitude < 1e-3 || magnitude >= 1e6)) return value.toExponential(3)
  return value.toLocaleString(undefined, { maximumFractionDigits: 3 })
}

function buildProbeResult (layerId, lngLat, { time, values }) {
  const container = document.createElement('div')
  container.className = 'probe-popup'
  buildProbeHeader(container, layerId, lngLat, time)

  if (values.length === 0) {
    const empty = document.createElement('em')
    empty.textContent = 'Aucune valeur à cet endroit'
    container.appendChild(empty)
    return container
  }

  for (const { name, label, value, units } of values) {
    const row = document.createElement('div')
    row.className = 'probe-popup__value'
    const nameEl = document.createElement('span')
    nameEl.className = 'probe-popup__value-name'
    nameEl.textContent = label ?? name
    nameEl.title = name
    const valueEl = document.createElement('span')
    valueEl.className = 'probe-popup__value-number'
    valueEl.textContent = units ? `${formatProbeValue(value)} ${units}` : formatProbeValue(value)
    row.append(nameEl, valueEl)
    container.appendChild(row)
  }
  return container
}

function buildProbeError (layerId, lngLat, error) {
  const container = document.createElement('div')
  container.className = 'probe-popup'
  buildProbeHeader(container, layerId, lngLat, null)
  const message = document.createElement('div')
  message.className = 'probe-popup__error'
  message.textContent = `Sondage impossible : ${error.message}`
  container.appendChild(message)
  return container
}

// --- UI SETUP ---
function setupUI () {
  const togglePanel = () => {
    dom.rightPanel.classList.toggle('collapsed')
    setTimeout(() => engine.resize(), 300)
  }
  dom.toggleRightBtn.addEventListener('click', togglePanel)
  dom.floatingToggleBtn.addEventListener('click', togglePanel)

  // FAB & Modal
  dom.fabAdd.addEventListener('click', () => {
    dom.inputLayerName.value = ''
    dom.inputLayerGeojson.value = ''
    dom.modal.showModal()
  })

  dom.modalCancel.addEventListener('click', () => dom.modal.close())

  dom.modalSubmit.addEventListener('click', () => {
    const name = dom.inputLayerName.value.trim()
    const rawData = dom.inputLayerGeojson.value.trim()
    if (!name || !rawData) {
      console.log('Missing name or GeoJSON data:', { name, rawData })
      return
    }

    let data
    try {
      data = JSON.parse(rawData)
    } catch (e) {
      console.log('Invalid GeoJSON:', e)
      return
    }

    const id = `custom-layer-${Date.now()}`
    const newLayer = {
      id,
      name,
      type: 'vector',
      source: { data },
      style: [
        { type: 'fill', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#ffb703', 'fill-opacity': 0.4 } },
        { type: 'line', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#ffb703' } },
        { type: 'circle', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-color': '#ffb703', 'circle-radius': 8 } }
      ]
    }

    layersState.push(newLayer)
    activeMainLayers.add(id)
    dom.modal.close()
    renderLayersList()

    engine.addLayer(newLayer)
      .then(() => centerOnLayer(id))
      .catch(error => console.error(`[Layers] "${id}":`, error.message))
  })

  // Style Modal
  dom.styleOptionsContainer.innerHTML = styles.map((s, idx) => `
    <label style="display: block; margin-bottom: 8px;">
      <input type="radio" name="style-choice" value="${idx}" ${idx === 0 ? 'checked' : ''}>
      ${s.name}
    </label>
  `).join('')
  dom.styleModalCancel.addEventListener('click', () => {
    dom.styleModal.close()
    styleTarget = null
  })
  dom.styleModalSubmit.addEventListener('click', () => {
    if (!styleTarget) return
    const selectedIdx = document.querySelector('input[name="style-choice"]:checked').value
    const selectedStyle = styles[selectedIdx].style

    engine.applyStyle(styleTarget.layerId, selectedStyle, styleTarget.filterId)

    dom.styleModal.close()
    styleTarget = null
  })
}

function setupVerticalSlider () {
  dom.levelSlider.min = 0
  dom.levelSlider.max = levels.length - 1
  dom.levelSlider.step = 1
  dom.levelSlider.value = 0
  document.getElementById('slider-value').textContent = `${levels[0]} ${levelMetadata?.attributes?.units || ''}`
  dom.levelSlider.addEventListener('change', () => {
    const levelIndex = Number.parseInt(dom.levelSlider.value)
    const levelValue = levels[levelIndex]
    const textElement = document.getElementById('slider-value')
    textElement.textContent = `${levelValue} ${levelMetadata?.attributes?.units || ''}`
    for (const layerId of LEVEL_LAYER_IDS) {
      Promise.resolve(engine.setLayerLevel(layerId, levelValue))
        .catch(error => console.error(`[Levels] "${layerId}":`, error.message))
    }
  })
}

function setupTimeControls () {
  dom.timeInput.addEventListener('change', () => {
    const selectedTime = new Date(dom.timeInput.value)
    engine.setTime(selectedTime)
  })

  dom.prevTimeStepBtn.addEventListener('click', () => {
    const currentTime = new Date(dom.timeInput.value + 'Z')
    const stepValue = dom.timeSelect.value
    const newTime = new Date(currentTime.getTime() - parseTimeStep(stepValue))
    console.log('New time after previous step:', newTime)
    dom.timeInput.value = newTime.toISOString().slice(0, 16)
    engine.setTime(newTime)
  })
  dom.nextTimeStepBtn.addEventListener('click', () => {
    const currentTime = new Date(dom.timeInput.value + 'Z')
    const stepValue = dom.timeSelect.value
    const newTime = new Date(currentTime.getTime() + parseTimeStep(stepValue))
    console.log('New time after next step:', newTime)
    dom.timeInput.value = newTime.toISOString().slice(0, 16)
    engine.setTime(newTime)
  })
}

function parseTimeStep (step) {
  const unit = step.slice(-1)
  const value = Number.parseInt(step.slice(0, -1))
  switch (unit) {
    case 'm': return value * 60 * 1000 // minutes to milliseconds
    case 'h': return value * 60 * 60 * 1000 // hours to milliseconds
    case 'd': return value * 24 * 60 * 60 * 1000 // days to milliseconds
    default: return 0
  }
}

// --- LAYER LOGIC ---
async function toggleLayer (layerId, forceEnable = null) {
  const isEnabled = forceEnable !== null ? forceEnable : !activeMainLayers.has(layerId)

  if (isEnabled) {
    activeMainLayers.add(layerId)
    engine.setLayerVisibility(layerId, true)
  } else {
    activeMainLayers.delete(layerId)
    engine.setLayerVisibility(layerId, false)
  }

  // Update UI checkbox
  const cb = document.getElementById(`cb-${layerId}`)
  if (cb) cb.checked = isEnabled
}

function toggleSubFilter (layerId, filterId, layerDef) {
  if (activeFilters.has(filterId)) {
    activeFilters.delete(filterId)
    console.log(`Deactivating sub-filter ${filterId} for layer ${layerId}`)
    engine.setFilterActive(layerId, filterId, false)
  } else {
    activeFilters.add(filterId)
    console.log(`Activating sub-filter ${filterId} for layer ${layerId}`)
    engine.setFilterActive(layerId, filterId, true)
  }
}

/**
 * Moves a layer one step up or down in the map's layer order.
 * @param {string} layerId
 * @param {1 | -1} step
 */
function moveLayerStep (layerId, step) {
  const order = engine.getLayerOrder()
  const index = order.indexOf(layerId)
  const neighbour = order[index + step]
  if (index === -1 || !neighbour) return
  engine.moveLayer(layerId, step > 0 ? { above: neighbour } : { below: neighbour })
}

function centerOnLayer (layerId) {
  // engine.flyTo(-73.63835, 48.15876, 7)
  // engine.fitBounds([
  //   [-78.39843750000001, 46.12274903582433],
  //   [-67.85156250000001, 49.55728898983402]
  // ]);
  engine.flyToLayer(layerId)
}

async function changeLayerStyle (layerId, filterId = null) {
  const layerDef = layersState.find(l => l.id === layerId)
  if (layerDef?.type !== 'vector') {
    console.log('Layer is not vector type, cannot change style:', layerDef)
    return
  }

  if (!activeMainLayers.has(layerId)) {
    console.log('Layer is not active, cannot change style:', layerId)
    return
  }

  styleTarget = { layerId, filterId }
  dom.styleModal.showModal()
}

// --- RENDERING UI ---
/** @returns {Object[]} the layer definitions, top-most layer of the map first */
function layersTopFirst () {
  const order = engine.getLayerOrder()
  const rank = (layer) => order.indexOf(layer.id)
  return [...layersState].sort((a, b) => rank(b) - rank(a))
}

function renderLayersList () {
  dom.layersList.innerHTML = ''

  layersTopFirst().forEach(layer => {
    const li = document.createElement('li')
    li.className = 'layer-item'

    // Main Row
    const mainDiv = document.createElement('div')
    mainDiv.className = 'layer-main'

    const hasChildren = layer.filters && layer.filters.length > 0

    // Caret
    const caret = document.createElement('button')
    caret.className = 'caret-btn'
    caret.innerHTML = hasChildren ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>' : '<div style="width:20px"></div>'

    // Switch
    const switchLabel = document.createElement('label')
    switchLabel.className = 'switch'
    switchLabel.innerHTML = `<input type="checkbox" id="cb-${layer.id}" ${activeMainLayers.has(layer.id) ? 'checked' : ''}><span class="slider"></span>`
    switchLabel.querySelector('input').addEventListener('change', () => toggleLayer(layer.id))

    // Name
    const nameSpan = document.createElement('span')
    nameSpan.className = 'layer-name'
    nameSpan.textContent = layer.name

    // Menu
    const menuContainer = document.createElement('div')
    menuContainer.className = 'menu-container'
    menuContainer.innerHTML = `
      <button class="menu-btn"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="12" cy="19" r="1"/></svg></button>
      <div class="dropdown-menu">
        <button class="dropdown-item" data-action="style">Appliquer un style</button>
        <button class="dropdown-item" data-action="center">Centrer la vue</button>
        <button class="dropdown-item" data-action="up">Monter d'un cran</button>
        <button class="dropdown-item" data-action="down">Descendre d'un cran</button>
      </div>
    `

    menuContainer.querySelector('.menu-btn').addEventListener('click', (e) => {
      e.stopPropagation()
      document.querySelectorAll('.dropdown-menu.show').forEach(m => {
        if (m !== menuContainer.querySelector('.dropdown-menu')) m.classList.remove('show')
      })
      menuContainer.querySelector('.dropdown-menu').classList.toggle('show')
    })

    menuContainer.querySelectorAll('.dropdown-item').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const action = e.target.dataset.action
        if (action === 'center') centerOnLayer(layer.id)
        if (action === 'style') changeLayerStyle(layer.id)
        if (action === 'up') moveLayerStep(layer.id, 1)
        if (action === 'down') moveLayerStep(layer.id, -1)
        menuContainer.querySelector('.dropdown-menu').classList.remove('show')
      })
    })

    mainDiv.appendChild(caret)
    mainDiv.appendChild(switchLabel)
    mainDiv.appendChild(nameSpan)
    mainDiv.appendChild(menuContainer)
    li.appendChild(mainDiv)

    // Children Filters
    if (hasChildren) {
      const childrenDiv = document.createElement('div')
      childrenDiv.className = 'layer-children'

      caret.addEventListener('click', () => {
        caret.classList.toggle('expanded')
        childrenDiv.classList.toggle('expanded')
      })

      layer.filters.forEach(filter => {
        const childDiv = document.createElement('div')
        childDiv.className = 'child-item'

        const cSwitch = document.createElement('label')
        cSwitch.className = 'switch'
        cSwitch.innerHTML = `<input type="checkbox" id="cb-f-${filter.id}" ${activeFilters.has(filter.id) ? 'checked' : ''}><span class="slider"></span>`
        cSwitch.querySelector('input').addEventListener('change', () => toggleSubFilter(layer.id, filter.id, layer))

        const cName = document.createElement('span')
        cName.className = 'layer-name'
        cName.textContent = filter.name

        // Menu for sub-filter
        const fMenuContainer = document.createElement('div')
        fMenuContainer.className = 'menu-container'
        fMenuContainer.style.marginLeft = 'auto'
        fMenuContainer.innerHTML = `
          <button class="menu-btn"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="12" cy="19" r="1"/></svg></button>
          <div class="dropdown-menu">
            <button class="dropdown-item" data-action="style">Appliquer un style</button>
          </div>
        `
        fMenuContainer.querySelector('.menu-btn').addEventListener('click', (e) => {
          e.stopPropagation()
          document.querySelectorAll('.dropdown-menu.show').forEach(m => {
            if (m !== fMenuContainer.querySelector('.dropdown-menu')) m.classList.remove('show')
          })
          fMenuContainer.querySelector('.dropdown-menu').classList.toggle('show')
        })
        fMenuContainer.querySelectorAll('.dropdown-item').forEach(btn => {
          btn.addEventListener('click', (e) => {
            const action = e.target.dataset.action
            if (action === 'style') changeLayerStyle(layer.id, filter.id)
            fMenuContainer.querySelector('.dropdown-menu').classList.remove('show')
          })
        })

        childDiv.appendChild(cSwitch)
        childDiv.appendChild(cName)
        childDiv.appendChild(fMenuContainer)
        childrenDiv.appendChild(childDiv)
      })

      li.appendChild(childrenDiv)
    }

    dom.layersList.appendChild(li)
  })
}

// Start
init()
