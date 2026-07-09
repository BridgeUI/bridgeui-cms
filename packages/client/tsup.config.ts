import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  target: 'es2020',
  platform: 'neutral',
  dts: true,
  clean: true,
  sourcemap: true,
  splitting: false,
  // Bundle @portfolio-cms/schema into the output so this package can be
  // installed standalone (e.g. `file:` install from Portfolio-v2) without
  // requiring the monorepo's workspace resolution at consumer install time.
  noExternal: ['@portfolio-cms/schema']
})
