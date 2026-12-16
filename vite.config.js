import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  // 相對路徑：同一份建置可放在 GitHub Pages 子路徑或任何靜態主機
  base: './',
  build: {
    target: ['safari15', 'es2020'],
    chunkSizeWarningLimit: 3000,
  },
  worker: { format: 'es' },
  plugins: [
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icons/*.png', 'icons/icon.svg'],
      manifest: {
        name: 'Teaching Studio',
        short_name: 'Teaching Studio',
        description: '給老師用的電子白板：PDF 教材、Apple Pencil 書寫、課堂工具',
        lang: 'zh-Hant',
        display: 'standalone',
        orientation: 'any',
        start_url: './',
        scope: './',
        background_color: '#dcdad5',
        theme_color: '#dcdad5',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // 離線上課也能開 PDF：PDF.js worker、字型對照表、wasm、介面字體全部預先快取
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,wasm,bcmap,pfb,ttf,icc,woff2}'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
});
