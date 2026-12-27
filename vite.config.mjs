import path from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const api = `http://localhost:${process.env.PORT || 3001}`

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  server: { port: 5180, proxy: { '/api': api } },
  build: {
    rollupOptions: {
      output: { manualChunks: id => /node_modules\/(react|react-dom|react-router|react-router-dom|scheduler|@tanstack\/(react-query|query-core))\//.test(id) ? 'react' : undefined },
    },
  },
})
