import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import fs from 'fs'

// Load local HTTPS certs only if they exist (local dev only, not on Netlify CI)
function getLocalHttps() {
  try {
    return {
      key: fs.readFileSync('./192.168.2.109+2-key.pem'),
      cert: fs.readFileSync('./192.168.2.109+2.pem'),
    };
  } catch {
    return undefined; // cert files don't exist on CI/production — skip HTTPS
  }
}

const localHttps = getLocalHttps();

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: '同声传译 — AI Simultaneous Interpreter',
        short_name: '同声传译',
        description: 'Real-time AI-powered simultaneous speech translation across 20+ languages',
        theme_color: '#020617',
        background_color: '#010b18',
        display: 'standalone',
        orientation: 'portrait',
        scope: '/',
        start_url: '/',
        icons: [
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        categories: ['productivity', 'utilities', 'education'],
        lang: 'zh-CN',
        dir: 'ltr',
      },
      workbox: {
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'gstatic-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
      },
    }),
  ],
  server: {
    // HTTPS only active locally when mkcert certs exist; skipped on Netlify build servers
    ...(localHttps ? { https: localHttps } : {}),
    host: '0.0.0.0',
    // Dev-only proxy: /ws → local backend port 3001
    proxy: {
      '/ws': {
        target: 'ws://localhost:3001',
        ws: true,
      },
    },
  },
})
