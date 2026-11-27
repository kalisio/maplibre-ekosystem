import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  root: resolve(__dirname),
  optimizeDeps: {
    // MapLibre GL JS v6 loads its worker from a file next to its own module:
    // pre-bundled, that file doesn't exist (see the maplibre-engine example)
    exclude: ['maplibre-gl']
  },
  server: {
    port: 8081
  }
})
