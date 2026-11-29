import { realpathSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { hyperspaceEngine } from './server/vitePlugin.ts'

// One canonical origin: browser storage is partitioned by origin (port included),
// so dev and preview both serve on localhost:5173 and refuse to fall back.
const PORT = 5173

export default defineConfig(({ mode }) => {
  // '' prefix: read ANTHROPIC_API_KEY too. It goes to the server plugin only; nothing
  // without the VITE_ prefix reaches the client bundle.
  const env = loadEnv(mode, process.cwd(), '')
  return {
    // Vitest starts a Vite server too: keep tests off the real data/world.sqlite.
    plugins: [react(), tailwindcss(), ...(process.env.VITEST ? [] : [hyperspaceEngine({ env, accounts: env.HYPERSPACE_ACCOUNTS === '1', dataDir: env.HYPERSPACE_DATA_DIR || undefined })])],
    // Retained files and desktop staging are data; their HTML/CSS must not reload
    // an open writing or reading session when an import or package is written.
    server: {
      host: 'localhost', port: PORT, strictPort: true, watch: { ignored: ['**/data/**'] },
      // A review checkout may share dependencies with its parent. Vitest serves the real PDF worker URL.
      ...(process.env.VITEST ? { fs: { allow: [process.cwd(), realpathSync('node_modules')] } } : {}),
    },
    preview: { host: 'localhost', port: PORT, strictPort: true },
    worker: { format: 'es' as const },
    build: { rollupOptions: { input: { main: 'index.html', helper: 'study-helper.html' } }, target: 'es2023', sourcemap: true, chunkSizeWarningLimit: 4096 },
    test: {
      environment: 'node',
      include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
      testTimeout: 60_000,
    },
  }
})
