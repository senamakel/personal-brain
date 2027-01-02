import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // Its own cache per API port, so `pnpm demo` can run next to `pnpm dev`.
  cacheDir: `node_modules/.vite-${process.env.PORT ?? 4000}`,
  // Explicit so tests in worktrees/ copies aren't picked up too.
  test: { include: ['{server,src}/**/*.test.{ts,tsx}'] },
  server: {
    host: process.env.BRAIN_HOST ?? '127.0.0.1',
    port: 5555,
    proxy: Object.fromEntries(['/graphql', '/chat'].map((path) => [path, process.env.API_URL ?? `http://127.0.0.1:${process.env.PORT ?? 4000}`])),
  },
})
