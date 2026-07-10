import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node20',
  platform: 'node',
  dts: false,
  clean: true,
  sourcemap: true,
  splitting: false,
  // `firebase deploy` uploads this directory and runs `npm install` from its
  // package.json in the cloud — workspace symlinks are not resolvable there.
  // So every workspace dependency is bundled into dist/, and only real,
  // published npm packages remain in "dependencies":
  //   firebase-functions / firebase-admin / @modelcontextprotocol/sdk / zod
  noExternal: ['@bridgeuidev/cms-mcp', '@bridgeuidev/cms-client', '@portfolio-cms/schema']
})
