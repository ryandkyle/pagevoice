import { defineConfig } from 'vite';

// Cross-origin isolation lets onnxruntime use multiple threads (faster speech synthesis).
// "credentialless" keeps CDN/Hugging Face downloads working without CORP headers.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

export default defineConfig({
  base: './', // works at a domain root or a sub-path like username.github.io/pagevoice/
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@mintplex-labs/piper-tts-web', 'onnxruntime-web'] },
  server: { headers: isolation },
  preview: { headers: isolation },
});
