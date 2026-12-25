import { defineConfig } from 'vite'

export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  server: { open: true },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4500,
    rolldownOptions: {
      output: {
        // The renderer and the physics engine change far less often than the game: kept in their own
        // files, a returning player downloads only what changed.
        advancedChunks: {
          groups: [
            { name: 'physics', test: /@dimforge/ },
            { name: 'three', test: /node_modules\/three/ },
          ],
        },
      },
    },
  },
})
