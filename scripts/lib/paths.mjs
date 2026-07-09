import path from 'node:path'
import { fileURLToPath } from 'node:url'

// scripts/lib/paths.mjs -> scripts/
const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const SCRIPTS_DIR = path.resolve(__dirname, '..')
export const EXPORT_DIR = path.join(SCRIPTS_DIR, 'export')
export const ASSETS_DIR = path.join(EXPORT_DIR, 'assets')
export const MANIFEST_PATH = path.join(EXPORT_DIR, 'manifest.json')

export const modelJsonPath = (modelUid) => path.join(EXPORT_DIR, `${modelUid}.json`)
export const assetDir = (assetId) => path.join(ASSETS_DIR, assetId)
export const assetPath = (assetId, fileName) => path.join(ASSETS_DIR, assetId, fileName)
