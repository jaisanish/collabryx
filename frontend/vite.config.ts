import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],

  /**
   * Dev-only proxy.
   *
   * The app talks to the API via the relative path '/api' and opens its socket against
   * window.location.origin, which is correct in production because Nginx proxies both to
   * the backend on :3000. In development there is no Nginx, so without this block those
   * relative paths resolved to the Vite dev server itself and every API call and socket
   * connection failed — `npm run dev` could not get past the login screen.
   *
   * Keeping the paths relative and proxying them here means there is no environment
   * switch in the application code: one code path, two deployment shapes.
   */
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true
      },
      '/socket.io': {
        target: 'http://localhost:5000',
        ws: true,           // Socket.IO needs the HTTP->WebSocket upgrade forwarded
        changeOrigin: true
      }
    }
  }
})
