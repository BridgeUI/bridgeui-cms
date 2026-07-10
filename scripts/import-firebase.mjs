#!/usr/bin/env node
/**
 * Import the intermediate export produced by export-newt.mjs into Firebase
 * (Firestore + Storage).
 *
 * For every unique image asset referenced anywhere in scripts/export/*.json:
 *  - upload the local file (scripts/export/assets/{assetId}/{fileName}) to
 *    Storage at assets/{assetId}/{fileName},
 *  - rewrite its `src` to the resulting Firebase Storage download URL.
 *
 * For every model item:
 *  - setDoc contents/{modelUid}/items/{_id} with the rewritten item
 *    (idempotent -- safe to re-run).
 *
 * Target is selected purely by environment variables (see README.md):
 *  - Emulator: set FIRESTORE_EMULATOR_HOST / FIREBASE_STORAGE_EMULATOR_HOST
 *    (firebase-admin then talks to the emulators, no credentials needed).
 *  - Production: GOOGLE_APPLICATION_CREDENTIALS (service account) or
 *    `gcloud auth application-default login` (ADC).
 *
 * The model list (and the field defs needed to find image/imageList values)
 * comes from the export's manifest.json when present; older manifests without
 * field defs fall back to the yuji seed models in @portfolio-cms/schema.
 *
 * NOTE: this writes to the v0 layout (contents/{modelUid}/items). For the new
 * spaces/{spaceId}/apps/{appId}/... layout (DESIGN.md §5), run this first and
 * then seed-space.mjs (two-stage flow, see README.md).
 *
 * Usage: npm run import:firebase -w scripts [-- --export-dir <dir>]
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import admin from 'firebase-admin'
import { yujiProfileSeedModels, findModel } from '@portfolio-cms/schema'
import { withRetry, runWithConcurrency } from './lib/http.mjs'
import { makePaths, DEFAULT_EXPORT_DIR, defaultProjectId } from './lib/paths.mjs'
import { collectAssets } from './lib/assets.mjs'

const { values: cliValues } = parseArgs({
  options: {
    'export-dir': { type: 'string' },
    help: { type: 'boolean', short: 'h' }
  }
})
if (cliValues.help) {
  console.log(`Usage: node import-firebase.mjs [--export-dir <dir>]\nDefault export dir: ${DEFAULT_EXPORT_DIR}`)
  process.exit(0)
}
const paths = makePaths(cliValues['export-dir'] || DEFAULT_EXPORT_DIR)

const UPLOAD_CONCURRENCY = 5
const FIRESTORE_BATCH_CHUNK = 400

const EXT_CONTENT_TYPE = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.pdf': 'application/pdf'
}

// ---------------------------------------------------------------------------
// Firebase init
// ---------------------------------------------------------------------------

function initFirebase() {
  const projectId = process.env.FIREBASE_PROJECT_ID || defaultProjectId()
  if (!projectId) throw new Error('Set FIREBASE_PROJECT_ID or configure .firebaserc (firebase use <project>)')
  const bucketName = process.env.FIREBASE_STORAGE_BUCKET || `${projectId}.appspot.com`
  const usingEmulator = Boolean(
    process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_STORAGE_EMULATOR_HOST
  )

  const options = { projectId, storageBucket: bucketName }
  if (!usingEmulator) {
    // Production: rely on GOOGLE_APPLICATION_CREDENTIALS or `gcloud auth
    // application-default login`. Emulators don't need/accept credentials.
    options.credential = admin.credential.applicationDefault()
  }

  admin.initializeApp(options)

  return {
    projectId,
    bucketName,
    usingEmulator,
    db: admin.firestore(),
    bucket: admin.storage().bucket()
  }
}

function guessContentType(fileName, fileType) {
  if (fileType && fileType !== 'application/octet-stream') return fileType
  const ext = path.extname(fileName).toLowerCase()
  return EXT_CONTENT_TYPE[ext] || 'application/octet-stream'
}

/** Build the public download URL for a Storage object, emulator or prod. */
function buildPublicUrl({ usingEmulator, bucketName, storagePath }) {
  const encodedPath = encodeURIComponent(storagePath)
  if (usingEmulator) {
    const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199'
    return `http://${host}/v0/b/${bucketName}/o/${encodedPath}?alt=media`
  }
  return `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/${encodedPath}?alt=media`
}

async function fileExists(p) {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Load intermediate export
// ---------------------------------------------------------------------------

async function loadExport() {
  let manifest
  try {
    manifest = JSON.parse(await fs.readFile(paths.MANIFEST_PATH, 'utf8'))
  } catch (err) {
    throw new Error(
      `Could not read ${paths.MANIFEST_PATH}. Run "npm run export:newt -w scripts" first. (${err.message})`
    )
  }

  // Model list comes from the manifest. Field defs (needed to locate
  // image/imageList values) are taken from the manifest when the export wrote
  // them; older manifests fall back to the yuji seed models.
  const models = Object.entries(manifest.models ?? {}).map(([uid, info]) => {
    const fields = info.fields ?? findModel(yujiProfileSeedModels, uid)?.fields
    if (!fields) {
      console.warn(`  [warn] no field defs for model "${uid}" (old manifest, unknown model); image fields will not be uploaded/rewritten`)
    }
    return { uid, fields: fields ?? [] }
  })
  if (models.length === 0) throw new Error(`${paths.MANIFEST_PATH} lists no models`)

  const itemsByModel = {}
  for (const model of models) {
    const file = paths.modelJsonPath(model.uid)
    try {
      itemsByModel[model.uid] = JSON.parse(await fs.readFile(file, 'utf8'))
    } catch (err) {
      throw new Error(`Could not read ${file}: ${err.message}`)
    }
  }

  return { manifest, models, itemsByModel }
}

// ---------------------------------------------------------------------------
// Asset upload
// ---------------------------------------------------------------------------

async function uploadAssets(ctx, assetsById) {
  const stats = { uploaded: 0, missingLocal: 0, failed: 0 }
  const urlByAssetId = new Map()

  await runWithConcurrency([...assetsById.values()], UPLOAD_CONCURRENCY, async (asset) => {
    const localPath = paths.assetPath(asset._id, asset.fileName)
    if (!(await fileExists(localPath))) {
      console.warn(`  [warn] local file missing for asset ${asset._id} (${asset.fileName}); item(s) will keep their old src`)
      stats.missingLocal++
      return
    }

    const storagePath = `assets/${asset._id}/${asset.fileName}`
    const contentType = guessContentType(asset.fileName, asset.fileType)

    try {
      await withRetry(
        () => ctx.bucket.upload(localPath, { destination: storagePath, metadata: { contentType } }),
        { label: `upload ${storagePath}` }
      )
      urlByAssetId.set(
        asset._id,
        buildPublicUrl({ usingEmulator: ctx.usingEmulator, bucketName: ctx.bucketName, storagePath })
      )
      stats.uploaded++
    } catch (err) {
      console.error(`  [error] failed to upload asset ${asset._id} (${asset.fileName}): ${err.message}`)
      stats.failed++
    }
  })

  return { urlByAssetId, stats }
}

// ---------------------------------------------------------------------------
// Firestore write
// ---------------------------------------------------------------------------

/** Return a copy of `item` with image/imageList src fields rewritten to their new Storage URL. */
function rewriteItemAssets(model, item, urlByAssetId) {
  const out = { ...item }
  for (const field of model.fields) {
    if (field.type === 'image') {
      const asset = out[field.uid]
      if (asset) {
        const newSrc = urlByAssetId.get(asset._id)
        out[field.uid] = newSrc ? { ...asset, src: newSrc } : asset
      }
    } else if (field.type === 'imageList') {
      const list = out[field.uid]
      if (Array.isArray(list)) {
        out[field.uid] = list.map((asset) => {
          const newSrc = urlByAssetId.get(asset._id)
          return newSrc ? { ...asset, src: newSrc } : asset
        })
      }
    }
  }
  return out
}

async function writeModelToFirestore(db, model, items) {
  const collectionRef = db.collection('contents').doc(model.uid).collection('items')

  for (let i = 0; i < items.length; i += FIRESTORE_BATCH_CHUNK) {
    const chunk = items.slice(i, i + FIRESTORE_BATCH_CHUNK)
    const batch = db.batch()
    for (const item of chunk) {
      batch.set(collectionRef.doc(item._id), item)
    }
    await withRetry(() => batch.commit(), { label: `${model.uid} batch commit (${chunk.length} docs)` })
  }

  return items.length
}

async function verifyModel(db, model, expectedCount) {
  const collectionRef = db.collection('contents').doc(model.uid).collection('items')
  const snapshot = await collectionRef.count().get()
  const actualCount = snapshot.data().count
  return { expectedCount, actualCount, ok: actualCount === expectedCount }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const ctx = initFirebase()

  console.log('=== Firebase import ===')
  console.log(`Project: ${ctx.projectId}`)
  console.log(`Bucket: ${ctx.bucketName}`)
  console.log(`Target: ${ctx.usingEmulator ? 'EMULATOR' : 'PRODUCTION'}`)
  if (!ctx.usingEmulator) {
    console.log('No FIRESTORE_EMULATOR_HOST / FIREBASE_STORAGE_EMULATOR_HOST detected -- writing to the real project.')
  }

  const { manifest, models, itemsByModel } = await loadExport()
  console.log(`\nLoaded export from ${manifest.exportedAt} (${paths.EXPORT_DIR})`)
  console.log(`Models: ${models.map((m) => m.uid).join(', ')}`)

  const assetsById = new Map()
  for (const model of models) {
    collectAssets(model, itemsByModel[model.uid], assetsById)
  }

  console.log(`\n=== Uploading ${assetsById.size} unique image assets (concurrency=${UPLOAD_CONCURRENCY}) ===`)
  const { urlByAssetId, stats: uploadStats } = await uploadAssets(ctx, assetsById)
  console.log(`  uploaded: ${uploadStats.uploaded}`)
  console.log(`  missing locally (kept old src): ${uploadStats.missingLocal}`)
  console.log(`  failed: ${uploadStats.failed}`)

  console.log(`\n=== Writing Firestore documents ===`)
  const writeCounts = {}
  for (const model of models) {
    const rewritten = itemsByModel[model.uid].map((item) => rewriteItemAssets(model, item, urlByAssetId))
    writeCounts[model.uid] = await writeModelToFirestore(ctx.db, model, rewritten)
    console.log(`[${model.uid}] wrote ${writeCounts[model.uid]} docs`)
  }

  console.log(`\n=== Verifying ===`)
  const verification = {}
  let allOk = true
  for (const model of models) {
    const result = await verifyModel(ctx.db, model, itemsByModel[model.uid].length)
    verification[model.uid] = result
    if (!result.ok) allOk = false
  }
  console.table(verification)

  console.log('\n=== Import summary ===')
  console.log(`Assets uploaded: ${uploadStats.uploaded}/${assetsById.size} (missing local: ${uploadStats.missingLocal}, failed: ${uploadStats.failed})`)
  console.log(`Firestore docs written: ${Object.values(writeCounts).reduce((a, b) => a + b, 0)}`)
  console.log(allOk ? 'All model counts verified OK.' : 'MISMATCH: some model counts do not match the export -- see table above.')

  if (!allOk || uploadStats.failed > 0) {
    process.exitCode = 1
  }
}

main().catch((err) => {
  console.error('\nImport failed:', err)
  process.exitCode = 1
})
