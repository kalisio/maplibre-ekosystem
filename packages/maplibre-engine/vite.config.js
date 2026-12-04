import { defineConfig, mergeConfig } from 'vite'
import { baseConfig } from '../../vite.base-config.js'

export default mergeConfig(baseConfig, defineConfig({
  root: import.meta.dirname,
  build: {
    lib: {
      // One entry per sub-path export: the optional plugins are separate
      // files, so the main entry never imports three / deck.gl / loaders.gl
      entry: {
        index: 'src/index.js',
        three: 'src/renderers/three/index.js',
        deckgl: 'src/renderers/deckgl/index.js',
        kml: 'src/data/kml/index.js'
      }
    }
  }
}))
