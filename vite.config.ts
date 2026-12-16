import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  return {
    // Offline video tooling has its own React installation, not a Web entry point.
    optimizeDeps: { entries: ['index.html'] },
    plugins: [
      react(), 
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        strategies: 'injectManifest',
        srcDir: 'public',
        filename: 'push-sw.js',
        includeAssets: [
          'favicon.ico',
          'favicon-16x16.png',
          'favicon-32x32.png',
          'apple-touch-icon.png',
          'icon-192.png',
          'icon-512.png',
          'mask-icon.svg',
          'logo.png',
          'dinar-preview.png',
          'og-image.png'
        ],
        manifest: {
          name: 'مؤشر الدينار | أسعار العملات في ليبيا',
          short_name: 'مؤشر الدينار',
          description: 'متابعة أسعار العملات والذهب في ليبيا لحظة بلحظة من السوق الموازي والمصرف المركزي',
          theme_color: '#0b3d2e',
          background_color: '#0b3d2e',
          display: 'standalone',
          display_override: ['window-controls-overlay', 'standalone', 'minimal-ui'],
          // Let installed desktop/tablet windows rotate naturally.
          orientation: 'any',
          dir: 'rtl',
          lang: 'ar',
          start_url: '/',
          scope: '/',
          id: '/',
          categories: ['finance', 'business', 'utilities'],
          icons: [
            ...[72, 96, 128, 144, 152, 167, 180, 192, 384, 512].map(size => ({
              src: `/icons/icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any',
            })),
            { src: '/icons/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
            { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
          ],
          shortcuts: [
            { name: 'سعر الدولار', short_name: 'الدولار', url: '/?tab=main', icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
            { name: 'أسعار الذهب', short_name: 'الذهب', url: '/?tab=gold', icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
            { name: 'محول العملات', short_name: 'المحول', url: '/?tab=converter', icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] }
          ]
        },
        injectManifest: {
          // Precache only what first paint and offline basics need; heavy
          // lazy chunks (charts, PDF, tour) and social preview images are
          // fetched on demand and runtime-cached by the service worker.
          globPatterns: ['index.html', 'assets/index-*.{js,css}', '*.{ico,png,svg,css,js}'],
          globIgnores: ['dinar-preview.png', 'og-image.png', 'telegram-banner.png', 'telegram.html', 'telegram-redirect.js', 'push-sw.js', 'registerSW.js'],
        },
        devOptions: {
          enabled: true,
          type: 'module',
          navigateFallback: 'index.html',
        }
      })
    ],
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      allowedHosts: true,
      hmr: process.env.DISABLE_HMR !== 'true',
      // Vite-only previews read public data from the configured Web server.
      proxy: env.APP_URL ? {
        '^/api/(rates|history|config|status|stats/active|public/rates)(?:\\?|$)': {
          target: env.APP_URL,
          changeOrigin: true,
        },
        '/socket.io': {
          target: env.APP_URL,
          changeOrigin: true,
          ws: true,
        },
      } : undefined,
    },
    build: {
      target: 'es2020',
      chunkSizeWarningLimit: 1600,
    },
  };
});
