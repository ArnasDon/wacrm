// A server process to kill: the real webhook route and the real queue, over
// HTTP, without building the application. Started by recovery.db.test.ts.
//
//   node process.mjs <root>   → prints its port once it is listening
import path from 'node:path'
import { createServer } from 'vite'

const root = process.argv[2]
const vite = await createServer({
  root,
  configFile: false,
  envFile: false,
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
  resolve: {
    tsconfigPaths: true,
    alias: { 'next/server': path.join(root, 'src/lib/jobs/acceptance/next-server.ts') },
  },
})
const { serve } = await vite.ssrLoadModule('/src/lib/jobs/acceptance/server.ts')
console.log(`port:${await serve()}`)
