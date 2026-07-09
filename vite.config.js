import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Vercel (and local dev) serve from the domain root, so '/' is the right default.
// GitHub Pages project sites serve from a subpath instead (https://<user>.github.io/rgb-league/),
// so that workflow overrides this via the VITE_BASE_PATH env var at build time.
export default defineConfig(() => ({
  plugins: [react()],
  base: process.env.VITE_BASE_PATH || '/',
  server: {
    port: 5173,
    host: '0.0.0.0'
  }
}));
