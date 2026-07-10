import { defineConfig } from 'tsup'

export default defineConfig({
  // index.ts is the stdio bin; core.ts is the shared tool/store core consumed
  // by the remote (Cloud Functions) server via the "./core" subpath export.
  entry: ['src/index.ts', 'src/core.ts'],
  format: ['esm'],
  target: 'node18',
  platform: 'node',
  // Type declarations are only needed for the core subpath (functions/ builds
  // against it); the bin entry has no importable surface.
  dts: { entry: { core: 'src/core.ts' } },
  clean: true,
  sourcemap: true,
  splitting: false,
  // The bin is executed directly (`npx @bridgeuidev/cms-mcp` / `cms-mcp`), so
  // it needs a shebang. (The banner lands on core.js too, which is harmless.)
  banner: { js: '#!/usr/bin/env node' },
  // Bundle @portfolio-cms/schema into the output: it is an internal, unpublished
  // workspace package (validators live there), so it must not appear in this
  // package's runtime dependencies. Same convention as packages/client.
  // @bridgeuidev/cms-client and @modelcontextprotocol/sdk stay external (they
  // are real, published npm dependencies resolved from node_modules).
  noExternal: ['@portfolio-cms/schema']
})
