import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Relative base so the build works from GitHub Pages sub-paths and from a local file server.
export default defineConfig({
  base: './',
  plugins: [react()],
});
