import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import { alphaTab } from '@coderline/alphatab-vite'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    // The Score tab: bundles alphaTab's synth worker and audio worklet (they import its core by URL) and copies its
    // music font and sound font into public/ (git-ignored), served as font/ and soundfont/.
    alphaTab(),
  ],
  build: {
    // alphaTab's core is one large chunk, only loaded when a score is opened (dynamic import).
    chunkSizeWarningLimit: 1500,
  },
})
