import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type ProxyOptions } from 'vite';

const API = 'http://localhost:4100';
/**
 * The API only accepts changes sent from WEB_ORIGIN. While developing, the app may also be open through ngrok or the
 * local network. If a request comes from the very address the page was served on, it is passed on as the usual one.
 * Anything sent from another website keeps its own origin, and the API still refuses it.
 */
const api: ProxyOptions = {
  target: API,
  configure: (proxy) => proxy.on('proxyReq', (out, req) => {
    const { origin, host } = req.headers;
    if (origin && host && URL.canParse(origin) && new URL(origin).host === host) out.setHeader('origin', 'http://localhost:5173');
  }),
};
const proxy = { '/api': api };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true, // Also on the local network
    port: 5173, strictPort: true, proxy,
    allowedHosts: ['audience-directed-aside.ngrok-free.dev', '.ngrok-free.dev', '.ngrok-free.app'],
  },
  preview: { port: 5173, strictPort: true, proxy: { '/api': API } },
});
