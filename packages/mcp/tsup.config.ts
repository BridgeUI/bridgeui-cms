import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node18',
  platform: 'node',
  dts: false,
  clean: true,
  sourcemap: true,
  splitting: false,
  // The bin is executed directly (`npx @bridgeuidev/cms-mcp` / `cms-mcp`), so
  // it needs a shebang.
  banner: { js: '#!/usr/bin/env node' },
  // Bundle @portfolio-cms/schema into the output: it is an internal, unpublished
  // workspace package (validators live there), so it must not appear in this
  // package's runtime dependencies. Same convention as packages/client.
  // @bridgeuidev/cms-client and @modelcontextprotocol/sdk stay external (they
  // are real, published npm dependencies resolved from node_modules).
  noExternal: ['@portfolio-cms/schema']
})
