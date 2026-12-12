import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Content-Security-Policy for production builds only (the dev server needs inline scripts for
 * React fast-refresh). Everything is served from our own origin — MediaPipe, the ONNX runtime,
 * the model and the fonts are self-hosted — so no third-party origin is allowed.
 * 'wasm-unsafe-eval' is required by the WebAssembly runtimes; inline styles come from React
 * style props.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "media-src 'self' blob:",
].join('; ')

function cspPlugin(): Plugin {
  return {
    name: 'airscribe-csp',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
    ],
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), cspPlugin()],
})
