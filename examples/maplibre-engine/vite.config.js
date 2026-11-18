import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  root: resolve(__dirname),
  optimizeDeps: {
    // MapLibre GL JS v6 loads its worker from a file next to its own module
    // (`new URL('./maplibre-gl-worker.mjs', import.meta.url)`). Pre-bundled
    // into node_modules/.vite/deps, that file doesn't exist (404): every
    // GeoJSON source (vector, KML, clusters...) silently never loads.
    exclude: ['maplibre-gl']
  },
  server: {
    port: 8080
  }
})
