#!/usr/bin/env node
/**
 * Phase 2 asset migration (DESIGN.md §5, §10 Phase 2):
 * move Storage binaries from the v0 layout into the space-scoped layout and
 * rewrite every reference to them.
 *
 *  v0:      assets/{assetId}/{fileName}
 *  Phase 2: spaces/{spaceId}/assets/{assetId}/{fileName}
 *
 * For the space identified by --space-uid (default: yuji):
 *  1. Read every asset metadata doc under spaces/{spaceId}/assets/*.
 *  2. For each asset whose Storage object still lives at the v0 path,
 *     copy the binary to spaces/{spaceId}/assets/{assetId}/{fileName}
 *     (server-side copy; the old object is kept unless --delete-old).
 *  3. Update the asset doc: src -> new download URL, path -> new object path.
 *  4. Walk EVERY content document under the space's apps/contents/items and
 *     rewrite embedded ImageAsset objects (matched by _id) to the new src.
 *     The walk is recursive over maps/arrays, so image / imageList / any
 *     nested shape is covered without needing the model definitions.
 *
 * Idempotent: re-running skips already-copied binaries (destination exists),
 * rewrites are keyed by asset _id and produce the same URL, and docs whose
 * src already points at the new path are left untouched.
 *
 * --delete-old (opt-in) deletes the v0 Storage object only after the new
 * object is verified to exist.
 *
 * Target selection is the same as import-firebase.mjs / seed-space.mjs:
 *  - Emulator: FIRESTORE_EMULATOR_HOST + FIREBASE_STORAGE_EMULATOR_HOST.
 *  - Production: GOOGLE_APPLICATION_CREDENTIALS or gcloud ADC.
 *
 * Usage:
 *   node migrate-assets.mjs [--space-uid yuji] [--delete-old] [--dry-run]
 */

import { parseArgs } from 'node:util'
import admin from 'firebase-admin'
import { withRetry } from './lib/http.mjs'
import { defaultProjectId } from './lib/paths.mjs'

const FIRESTORE_BATCH_CHUNK = 400

// ---------------------------------------------------------------------------
// CLI / init
// ---------------------------------------------------------------------------

function parseCli() {
  const { values } = parseArgs({
    options: {
      'space-uid': { type: 'string', default: 'yuji' },
      'delete-old': { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' }
    }
  })
  if (values.help) {
    console.log('Usage: node migrate-assets.mjs [--space-uid yuji] [--delete-old] [--dry-run]')
    process.exit(0)
  }
  return values
}

function initFirebase() {
  const projectId = process.env.FIREBASE_PROJECT_ID || defaultProjectId()
  if (!projectId) throw new Error('Set FIREBASE_PROJECT_ID or configure .firebaserc (firebase use <project>)')
  const bucketName = process.env.FIREBASE_STORAGE_BUCKET || `${projectId}.appspot.com`
  const usingEmulator = Boolean(
    process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_STORAGE_EMULATOR_HOST
  )

  const options = { projectId, storageBucket: bucketName }
  if (!usingEmulator) {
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

/** Build the public download URL for a Storage object, emulator or prod. */
function buildPublicUrl({ usingEmulator, bucketName, storagePath }) {
  const encodedPath = encodeURIComponent(storagePath)
  if (usingEmulator) {
    const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199'
    return `http://${host}/v0/b/${bucketName}/o/${encodedPath}?alt=media`
  }
  return `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/${encodedPath}?alt=media`
}

/** Extract the object path from a Firebase Storage download URL (/o/{enc}?...). */
function storagePathFromSrc(src) {
  const m = /\/o\/([^?]+)/.exec(String(src ?? ''))
  if (!m) return ''
  try {
    return decodeURIComponent(m[1])
  } catch {
    return ''
  }
}

// ---------------------------------------------------------------------------
// Asset copy + metadata update
// ---------------------------------------------------------------------------

/**
 * Plan the migration for one asset doc. Returns null when the asset does not
 * reference a v0 path (already migrated or externally hosted).
 */
function planAsset(assetDoc, { spaceId, usingEmulator, bucketName }) {
  const data = assetDoc.data()
  const assetId = assetDoc.id
  const currentPath = data.path || storagePathFromSrc(data.src)

  const newPrefix = `spaces/${spaceId}/assets/${assetId}/`
  if (currentPath.startsWith(newPrefix)) {
    // Already migrated. Content rewrite may still be pending -> return the
    // mapping so item rewriting stays idempotent.
    return {
      assetId,
      oldPath: `assets/${assetId}/${currentPath.slice(newPrefix.length)}`,
      newPath: currentPath,
      newSrc: buildPublicUrl({ usingEmulator, bucketName, storagePath: currentPath }),
      alreadyMigrated: true
    }
  }

  if (!currentPath.startsWith('assets/')) {
    return null // unknown layout -- leave untouched
  }

  const fileName = currentPath.slice(`assets/${assetId}/`.length)
  if (!currentPath.startsWith(`assets/${assetId}/`) || fileName === '') {
    console.warn(`  [warn] asset ${assetId}: unexpected v0 path "${currentPath}" -- skipped`)
    return null
  }

  const newPath = `${newPrefix}${fileName}`
  return {
    assetId,
    oldPath: currentPath,
    newPath,
    newSrc: buildPublicUrl({ usingEmulator, bucketName, storagePath: newPath }),
    alreadyMigrated: false
  }
}

async function copyBinary(ctx, plan, stats) {
  const src = ctx.bucket.file(plan.oldPath)
  const dest = ctx.bucket.file(plan.newPath)

  const [destExists] = await dest.exists()
  if (destExists) {
    stats.skippedExisting++
    return true
  }
  const [srcExists] = await src.exists()
  if (!srcExists) {
    console.warn(`  [warn] asset ${plan.assetId}: v0 object missing (${plan.oldPath}) -- metadata/content rewrite skipped`)
    stats.missingSource++
    return false
  }
  await withRetry(() => src.copy(dest), { label: `copy ${plan.oldPath}` })
  stats.copied++
  return true
}

// ---------------------------------------------------------------------------
// Content rewrite (recursive walk; ImageAsset matched by _id)
// ---------------------------------------------------------------------------

const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Recursively rewrite ImageAsset-shaped objects ({ _id, src, fileName })
 * whose _id is in `srcByAssetId` and whose src differs. Returns true if the
 * value was changed (mutates in place).
 */
function rewriteValue(value, srcByAssetId) {
  let changed = false
  if (Array.isArray(value)) {
    for (const item of value) {
      if (rewriteValue(item, srcByAssetId)) changed = true
    }
    return changed
  }
  if (!isPlainObject(value)) return false

  const looksLikeAsset =
    typeof value._id === 'string' &&
    typeof value.src === 'string' &&
    typeof value.fileName === 'string'
  if (looksLikeAsset && srcByAssetId.has(value._id) && value.src !== srcByAssetId.get(value._id)) {
    value.src = srcByAssetId.get(value._id)
    changed = true
  }
  for (const key of Object.keys(value)) {
    if (key === 'src') continue
    if (rewriteValue(value[key], srcByAssetId)) changed = true
  }
  return changed
}

async function rewriteContents(ctx, spaceId, srcByAssetId, { dryRun }) {
  const stats = { scanned: 0, rewritten: 0 }
  const appsSnap = await ctx.db.collection('spaces').doc(spaceId).collection('apps').get()

  for (const appDoc of appsSnap.docs) {
    // contents/{modelUid} は「フィールドを持たない仮想親ドキュメント」だが、
    // Admin SDK の listDocuments() は missing document も列挙する。
    // 念のため models コレクションの uid でも補完する。
    const modelUids = new Set(
      (await appDoc.ref.collection('contents').listDocuments()).map((ref) => ref.id)
    )
    const modelsSnap = await appDoc.ref.collection('models').get()
    for (const m of modelsSnap.docs) {
      const uid = m.data().uid
      if (typeof uid === 'string' && uid !== '') modelUids.add(uid)
    }

    for (const modelUid of modelUids) {
      const itemsSnap = await appDoc.ref
        .collection('contents').doc(modelUid).collection('items').get()
      const writes = []
      for (const itemDoc of itemsSnap.docs) {
        stats.scanned++
        const data = itemDoc.data()
        if (rewriteValue(data, srcByAssetId)) {
          writes.push({ ref: itemDoc.ref, data })
        }
      }
      for (let i = 0; i < writes.length; i += FIRESTORE_BATCH_CHUNK) {
        const chunk = writes.slice(i, i + FIRESTORE_BATCH_CHUNK)
        if (!dryRun) {
          const batch = ctx.db.batch()
          for (const w of chunk) batch.set(w.ref, w.data)
          await withRetry(() => batch.commit(), { label: `rewrite ${modelUid} (${chunk.length} docs)` })
        }
        stats.rewritten += chunk.length
      }
      if (writes.length > 0) {
        console.log(`  [${appDoc.id}/${modelUid}] rewrote src in ${writes.length}/${itemsSnap.size} docs${dryRun ? ' (dry-run)' : ''}`)
      }
    }
  }
  return stats
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const cli = parseCli()
  const ctx = initFirebase()
  const dryRun = cli['dry-run']

  console.log('=== v0 assets/ -> spaces/{spaceId}/assets/ Storage migration ===')
  console.log(`Project: ${ctx.projectId}`)
  console.log(`Bucket: ${ctx.bucketName}`)
  console.log(`Target: ${ctx.usingEmulator ? 'EMULATOR' : 'PRODUCTION'}${dryRun ? ' (dry-run)' : ''}`)

  // Resolve the space.
  const reservation = await ctx.db.collection('spaceUids').doc(cli['space-uid']).get()
  if (!reservation.exists) {
    throw new Error(`spaceUids/${cli['space-uid']} not found -- run seed-space.mjs first`)
  }
  const spaceId = reservation.data().spaceId
  console.log(`Space: ${cli['space-uid']} -> spaces/${spaceId}`)

  // 1+2+3. Copy binaries and update asset metadata docs.
  const assetsSnap = await ctx.db.collection('spaces').doc(spaceId).collection('assets').get()
  console.log(`\n=== Migrating ${assetsSnap.size} asset docs ===`)

  const stats = { copied: 0, skippedExisting: 0, missingSource: 0, metaUpdated: 0, untouched: 0 }
  const srcByAssetId = new Map()
  const migratedPlans = []

  for (const assetDoc of assetsSnap.docs) {
    const plan = planAsset(assetDoc, {
      spaceId,
      usingEmulator: ctx.usingEmulator,
      bucketName: ctx.bucketName
    })
    if (!plan) {
      stats.untouched++
      continue
    }

    const binaryOk = dryRun ? true : await copyBinary(ctx, plan, stats)
    if (!binaryOk) continue

    srcByAssetId.set(plan.assetId, plan.newSrc)
    migratedPlans.push(plan)

    const data = assetDoc.data()
    if (data.src !== plan.newSrc || data.path !== plan.newPath) {
      if (!dryRun) {
        await assetDoc.ref.set({ src: plan.newSrc, path: plan.newPath }, { merge: true })
      }
      stats.metaUpdated++
    }
  }
  console.log(`  binaries copied: ${stats.copied}, already at new path: ${stats.skippedExisting}, source missing: ${stats.missingSource}`)
  console.log(`  metadata docs updated: ${stats.metaUpdated}, untouched (non-v0): ${stats.untouched}`)

  // 4. Rewrite embedded ImageAsset src in all contents of the space.
  console.log(`\n=== Rewriting content references (${srcByAssetId.size} assets) ===`)
  const rewriteStats = await rewriteContents(ctx, spaceId, srcByAssetId, { dryRun })
  console.log(`  scanned ${rewriteStats.scanned} content docs, rewrote ${rewriteStats.rewritten}`)

  // Optional deletion of the old binaries (only after verified copy).
  if (cli['delete-old'] && !dryRun) {
    console.log('\n=== Deleting v0 Storage objects (--delete-old) ===')
    let deleted = 0
    for (const plan of migratedPlans) {
      const [newExists] = await ctx.bucket.file(plan.newPath).exists()
      if (!newExists) {
        console.warn(`  [warn] ${plan.newPath} missing -- keeping ${plan.oldPath}`)
        continue
      }
      const oldFile = ctx.bucket.file(plan.oldPath)
      const [oldExists] = await oldFile.exists()
      if (oldExists) {
        await withRetry(() => oldFile.delete(), { label: `delete ${plan.oldPath}` })
        deleted++
      }
    }
    console.log(`  deleted ${deleted} old objects`)
  } else if (cli['delete-old'] && dryRun) {
    console.log('\n--delete-old ignored in dry-run.')
  } else {
    console.log('\nOld v0 Storage objects kept (re-run with --delete-old after verifying).')
  }

  console.log('\n=== Migration summary ===')
  console.log(`Assets: ${assetsSnap.size} docs (copied ${stats.copied}, already migrated ${stats.skippedExisting}, missing ${stats.missingSource})`)
  console.log(`Contents: rewrote ${rewriteStats.rewritten}/${rewriteStats.scanned} docs`)
  if (stats.missingSource > 0) process.exitCode = 1
}

main().catch((err) => {
  console.error('\nMigration failed:', err)
  process.exitCode = 1
})
