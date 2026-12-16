import { defineConfig } from 'vite';

// CrazyGames requires relative asset paths inside the uploaded bundle.
export default defineConfig({
  base: './',
  build: { chunkSizeWarningLimit: 900 },
});
