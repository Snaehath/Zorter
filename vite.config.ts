import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // Root-relative on purpose. An absolute path built from import.meta.url can
    // spell the Windows drive letter differently from Vite's root (D:\ vs d:\),
    // so one file got bundled twice (two Reacts, two Tooltip contexts).
    alias: { '@': '/src' },
  },
  // Desktop app: chunks load from local disk, and the Storage screen's chart
  // chunk (Recharts) is already split out and loaded on demand.
  build: { chunkSizeWarningLimit: 800 },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
  },
})
