import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  // GitHub Pages project sites are served from /trackside/.
  const base = mode === 'pages' ? '/trackside/' : '/';

  return {
    base,
    plugins: [
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'],
        manifest: {
          name: 'TrackSide — trips, fuel & mileage',
          short_name: 'TrackSide',
          description: 'Private offline logbook for trips, fuel bills and mileage.',
          theme_color: '#0c1017',
          background_color: '#0c1017',
          display: 'standalone',
          orientation: 'any',
          start_url: base,
          scope: base,
          shortcuts: [
            {
              name: 'Start a drive',
              short_name: 'Drive',
              url: `${base}#/drive`,
              icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }]
            },
            {
              name: 'Log a fill-up',
              short_name: 'Fuel',
              url: `${base}#/addfill`,
              icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }]
            }
          ],
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
          ]
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
          navigateFallback: 'index.html',
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/[abc]\.tile\.openstreetmap\.org\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'osm-tiles',
                expiration: {
                  maxEntries: 600,
                  maxAgeSeconds: 60 * 60 * 24 * 30
                },
                cacheableResponse: { statuses: [0, 200] }
              }
            }
          ],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024
        }
      })
    ]
  };
});
