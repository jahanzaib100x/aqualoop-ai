import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// All valid HTTP methods supported by Workbox Router (workbox-routing/utils/constants.js)
const ALL_WORKBOX_HTTP_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
] as const

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      // Use existing public/manifest.webmanifest linked in index.html as single source of truth
      manifest: false,
      workbox: {
        // Executed FIRST in sw.js before precacheAndRoute(), NavigationRoute, and runtimeCaching
        // so protected paths & headers bypass caching across ALL HTTP methods (including OPTIONS)
        importScripts: ['/sw-guard.js'],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        // Precache compiled static frontend assets only — never API, auth, or guard script
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest,woff2}'],
        globIgnores: ['**/api/**', '**/auth/**', 'sw-guard.js'],
        manifestTransforms: [
          (entries) => ({
            manifest: entries.filter(
              (entry) =>
                !entry.url.startsWith('api/') &&
                !entry.url.startsWith('/api/') &&
                !entry.url.includes('auth/v1'),
            ),
          }),
        ],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/auth\/v1\//],
        runtimeCaching: [
          // 1. Requests carrying Authorization headers -> NetworkOnly across ALL HTTP methods
          ...ALL_WORKBOX_HTTP_METHODS.map((method) => ({
            urlPattern: ({ request }: { request: Request }) =>
              request.headers.has('authorization'),
            handler: 'NetworkOnly' as const,
            method,
          })),
          // 2. Requests carrying X-Device-Secret headers -> NetworkOnly across ALL HTTP methods
          ...ALL_WORKBOX_HTTP_METHODS.map((method) => ({
            urlPattern: ({ request }: { request: Request }) =>
              request.headers.has('x-device-secret'),
            handler: 'NetworkOnly' as const,
            method,
          })),
          // 3. Backend API routes (/api/*) -> NetworkOnly across ALL HTTP methods
          ...ALL_WORKBOX_HTTP_METHODS.map((method) => ({
            urlPattern: ({ url }: { url: URL }) =>
              url.pathname.startsWith('/api/') || url.pathname === '/api',
            handler: 'NetworkOnly' as const,
            method,
          })),
          // 4. Supabase Auth routes (/auth/v1/*) -> NetworkOnly across ALL HTTP methods
          ...ALL_WORKBOX_HTTP_METHODS.map((method) => ({
            urlPattern: ({ url }: { url: URL }) =>
              url.pathname.startsWith('/auth/v1/') || url.pathname.includes('/auth/v1/'),
            handler: 'NetworkOnly' as const,
            method,
          })),
          // 5. Public static Google Fonts stylesheets (GET only, evaluated after all NetworkOnly rules)
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'StaleWhileRevalidate',
            method: 'GET',
            options: {
              cacheName: 'aqualoop-google-fonts-stylesheets',
            },
          },
          // 6. Public static Google Fonts binaries (GET only, evaluated after all NetworkOnly rules)
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            method: 'GET',
            options: {
              cacheName: 'aqualoop-google-fonts-webfonts',
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
    }),
  ],
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
})
