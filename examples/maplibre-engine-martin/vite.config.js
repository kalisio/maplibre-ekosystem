import { defineConfig } from 'vite'

export default defineConfig({
  root: import.meta.dirname,
  optimizeDeps: {
    // MapLibre GL JS v6 loads its worker from a file next to its own module:
    // pre-bundled, that file doesn't exist (see the maplibre-engine example)
    exclude: ['maplibre-gl']
  },
  server: {
    port: 8081
  }
})
