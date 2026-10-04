import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import { operatorAccess } from './dev/operator-access'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const uri = env.VITE_SPACETIMEDB_URI ?? 'ws://127.0.0.1:3100'
  const database = env.VITE_SPACETIMEDB_DATABASE ?? 'traycer-agent-sim'
  return {
    plugins: [react(), {
      name: 'traycer-local-operator',
      configureServer(server) {
        if (env.VITE_AUTO_GRANT !== 'false') server.middlewares.use(operatorAccess(uri, database))
      },
    }],
    server: { port: 5183, strictPort: true, proxy: { '/core-loop': {target:'http://127.0.0.1:8000',changeOrigin:true} } },
    test: { environment: 'node' },
  }
})
