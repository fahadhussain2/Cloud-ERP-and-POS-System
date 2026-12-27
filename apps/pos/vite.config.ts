/// <reference types="vitest/config" />
import { sentryVitePlugin } from '@sentry/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// With a Sentry token (CI only), source maps are uploaded to Sentry's erp-web project and deleted from dist (D-086).
const sentryToken = process.env['SENTRY_AUTH_TOKEN'];
// The API on the same origin, as behind the edge proxy (D-065); locally and in E2E it runs on its own port.
// The Host header is kept, as Caddy keeps it: the API checks Origin against it (CSRF defence).
const api = { '/api': { target: process.env['API_URL'] ?? 'http://127.0.0.1:3000', changeOrigin: false } };

export default defineConfig({
  plugins: [
    react(),
    // Styles: Tailwind on the prototype's tokens (D-066, @erp/ui/theme.css).
    tailwindcss(),
    // The app shell works offline (POS spec §8). 'prompt': a new version waits until nobody is unlocked (pwa/update.ts).
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        // Shown by Chrome when installing; the app's own text comes from translation keys.
        name: 'POS',
        short_name: 'POS',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#eceff2',
        theme_color: '#c24e1a',
        icons: [
          { src: '/icons/pos-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/pos-512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
      workbox: {
        // The bundled fonts (woff2) and the lock screen's pictures (webp, W2-67) too, so the counter looks the same
        // offline (W1-03).
        globPatterns: ['**/*.{js,css,html,wasm,png,woff2,webp}'],
        // SQLite's .wasm is about 870 kB.
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
    ...(sentryToken
      ? [
          sentryVitePlugin({
            org: process.env['SENTRY_ORG'] ?? '',
            project: 'erp-web',
            authToken: sentryToken,
            release: { name: process.env['VITE_ERP_VERSION'] ?? 'dev' },
            sourcemaps: { filesToDeleteAfterUpload: ['dist/**/*.map'] },
            telemetry: false,
          }),
        ]
      : []),
  ],
  build: { sourcemap: sentryToken ? 'hidden' : false },
  // SQLite WASM loads its .wasm file relative to itself: pre-bundling would break that (D-089).
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  worker: { format: 'es' },
  server: { proxy: api },
  preview: { proxy: api },
  test: {
    environment: 'jsdom',
  },
});
