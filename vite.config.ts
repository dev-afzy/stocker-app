import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // Forward all /yf/* requests to the Express proxy server
      '/yf': {
        target: 'http://localhost:3001',
        changeOrigin: false,
      },
      '/groww': {
        target: 'http://localhost:3001',
        changeOrigin: false,
      },
      '/finnhub': {
        target: 'http://localhost:3001',
        changeOrigin: false,
      },
    },
  },
})
