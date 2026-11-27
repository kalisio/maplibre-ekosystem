import 'maplibre-gl/dist/maplibre-gl.css'
import { MapEngine, HttpClient, auth } from '@kalisio/maplibre-engine'
import { createMartinLayers } from './layers.js'
import './style.css'

// The Martin server and its JWT come from the environment variables
// VITE_MARTIN_URL and VITE_MARTIN_TOKEN, defined when the dev server starts (see README.md).
const martinUrl = import.meta.env.VITE_MARTIN_URL
const token = import.meta.env.VITE_MARTIN_TOKEN

/** @returns {string | null} the origin of the Martin server, `null` if its url is missing or invalid */
function originOf (url) {
  try {
    return url ? new URL(url).origin : null
  } catch {
    return null
  }
}
const martinOrigin = originOf(martinUrl)
const martinLayers = martinOrigin ? createMartinLayers(martinUrl) : []

// Martin expects the JWT as a `jwt` query parameter: the connection adds it to
// every request to its origin (TileJSON and tiles), and only there.
const martin = new HttpClient({
  origins: martinOrigin ? [martinOrigin] : [],
  auth: auth.apiKey({ key: () => import.meta.env.VITE_MARTIN_TOKEN, query: 'jwt' })
})

const dom = {
  map: document.getElementById('map'),
  layers: document.getElementById('layers'),
  zoom: document.getElementById('zoom'),
  status: document.getElementById('status')
}

const showStatus = (message) => {
  dom.status.textContent = message
  dom.status.hidden = false
}

const engine = new MapEngine(dom.map, {
  style: {
    version: 8,
    sources: {
      osm: {
        type: 'raster',
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        attribution: '© OpenStreetMap contributors'
      }
    },
    layers: [{ id: 'osm', type: 'raster', source: 'osm' }]
  },
  center: [2.5, 46.6],
  zoom: 5,
  scaleControl: true,
  connections: { martin }
})

if (!martinOrigin) showStatus('VITE_MARTIN_URL n\'est pas défini (ou invalide) : définissez-la au lancement du serveur de développement (voir le README).')
else if (!token) showStatus('VITE_MARTIN_TOKEN n\'est pas défini : définissez-la au lancement du serveur de développement (voir le README).')

engine.on('connection:unauthorized', ({ data: { status } }) => {
  showStatus(`Martin refuse l'accès (${status}) : vérifiez VITE_MARTIN_TOKEN.`)
})
engine.on('layer:error', ({ data }) => {
  console.error('[Martin example] Layer error:', data)
  showStatus(`Erreur sur la couche "${data?.layerId ?? '?'}" (voir la console).`)
})

// ── Layer panel ──────────────────────────────────────────────────────────────

const items = new Map()

function renderPanel () {
  for (const layer of martinLayers) {
    const { minzoom, maxzoom } = layer.source
    const item = document.createElement('li')
    item.className = 'layer'
    item.innerHTML = `
      <input type="checkbox" ${layer.visible ? 'checked' : ''} aria-label="${layer.name}">
      <span class="swatch"></span>
      <span class="layer-text">
        <span class="layer-name"></span>
        <span class="layer-meta"></span>
      </span>`
    const swatch = item.querySelector('.swatch')
    swatch.style.borderColor = layer.metadata.color
    swatch.style.background = `${layer.metadata.color}55`
    item.querySelector('.layer-name').textContent = layer.name
    item.querySelector('.layer-meta').textContent = `${layer.metadata.storage} · zoom ${minzoom}–${maxzoom}`
    const checkbox = item.querySelector('input')
    checkbox.addEventListener('change', () => engine.setLayerVisibility(layer.id, checkbox.checked))
    item.addEventListener('click', (event) => {
      if (event.target === checkbox) return
      checkbox.checked = !checkbox.checked
      checkbox.dispatchEvent(new Event('change'))
    })
    items.set(layer.id, { item, minzoom, maxzoom })
    dom.layers.appendChild(item)
    if (layer.metadata.classified) {
      added.get(layer.id)
        .then(() => renderClasses(layer.id, item.querySelector('.layer-text')))
        .catch(() => {}) // already reported
    }
  }
}

/**
 * Lists the classes a layer style draws, from the legend the engine derives
 * from the style (a `step` on a property: one item per interval).
 * @param {string} layerId
 * @param {HTMLElement} container
 */
async function renderClasses (layerId, container) {
  const legend = await engine.getLayerLegend(layerId)
  const items = (legend?.sections ?? []).flatMap(section => Object.values(section.content ?? {}).flat())
  if (items.length === 0) return
  const list = document.createElement('ul')
  list.className = 'classes'
  for (const { svg, label } of items) {
    const entry = document.createElement('li')
    entry.innerHTML = svg ?? ''
    entry.append(label ?? '')
    list.appendChild(entry)
  }
  container.appendChild(list)
}

/** Shows the zoom, and which layers have no tiles at this zoom */
function updateZoom (zoom) {
  dom.zoom.textContent = zoom.toFixed(1)
  for (const { item, minzoom } of items.values()) {
    // MapLibre overzooms the tiles above maxzoom: only minzoom hides a layer
    item.classList.toggle('out-of-range', zoom < minzoom)
    item.title = zoom < minzoom ? `Visible à partir du zoom ${minzoom}` : ''
  }
}

// Layers being added, by id: their legend is read once they are
const added = new Map(martinLayers.map(layer => [layer.id, engine.addLayer(layer).catch(error => {
  console.error(`[Martin example] Cannot add layer "${layer.id}":`, error)
  throw error
})]))

renderPanel()
updateZoom(5)
engine.on('map:moveend', ({ data: { zoom } }) => updateZoom(zoom))
