import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { viteStaticCopy } from 'vite-plugin-static-copy'
export default defineConfig({
  plugins: [react(), nodePolyfills({ include: ['buffer','crypto','stream','util','process','path','events','os'] }), viteStaticCopy({ targets: [{ src: 'node_modules/libarchive.js/dist/worker-bundle.js', dest: 'vendor/libarchive' }, { src: 'node_modules/libarchive.js/dist/*.wasm', dest: 'vendor/libarchive' }] })],
  define: { global: 'globalThis' },
  server: { headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } },
  preview: { headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } }
})