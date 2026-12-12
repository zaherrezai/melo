import { defineConfig } from 'vite';

// Relative base so the build works from any folder or GitHub Pages sub-path.
export default defineConfig({
  base: './',
  build: {
    chunkSizeWarningLimit: 2000,
  },
});
