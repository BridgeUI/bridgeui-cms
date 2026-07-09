import path from 'node:path'
import { fileURLToPath } from 'node:url'

// scripts/lib/paths.mjs -> scripts/
const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const SCRIPTS_DIR = path.resolve(__dirname, '..')
export const DEFAULT_EXPORT_DIR = path.join(SCRIPTS_DIR, 'export')

/**
 * Build the set of export-layout paths rooted at `exportDir`
 * (defaults to scripts/export/). Both export-newt.mjs and
 * import-firebase.mjs accept an alternative directory via CLI flag,
 * so the layout is expressed as a factory instead of constants.
 */
export function makePaths(exportDir = DEFAULT_EXPORT_DIR) {
  const EXPORT_DIR = path.resolve(exportDir)
  const ASSETS_DIR = path.join(EXPORT_DIR, 'assets')
  return {
    EXPORT_DIR,
    ASSETS_DIR,
    MANIFEST_PATH: path.join(EXPORT_DIR, 'manifest.json'),
    modelJsonPath: (modelUid) => path.join(EXPORT_DIR, `${modelUid}.json`),
    assetDir: (assetId) => path.join(ASSETS_DIR, assetId),
    assetPath: (assetId, fileName) => path.join(ASSETS_DIR, assetId, fileName)
  }
}
