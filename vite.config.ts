import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: 'es2022',
    minify: true,
    sourcemap: false,
    cssMinify: true,
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
