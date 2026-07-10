#!/usr/bin/env node
/**
 * One-off Phase 1 migration + seed (DESIGN.md §5, §9, §11):
 * move the v0 single-tenant layout into the new multi-tenant layout.
 *
 *  1. Reserve the global space uid:            spaceUids/{spaceUid} = { spaceId }
 *  2. Create the space document:               spaces/{spaceId} (auto id)
 *  3. Add the owner member:                    spaces/{spaceId}/members/{ownerUid}
 *  4. Create the app:                          spaces/{spaceId}/apps/{appId} (auto id)
 *  5. Seed the 12 model definitions from       spaces/{spaceId}/apps/{appId}/models/*
 *     @portfolio-cms/schema (yujiProfileSeedModels), validated with validateModelDef
 *  6. Copy v0 content contents/{modelUid}/items/{id}
 *       -> spaces/{spaceId}/apps/{appId}/contents/{modelUid}/items/{id}
 *     Document ids and field shapes are preserved EXACTLY (the content storage
 *     format is invariant across phases -- DESIGN.md §11).
 *  7. Write asset metadata docs                spaces/{spaceId}/assets/{assetId}
 *     for every unique ImageAsset found in the content. `src` is kept as-is;
 *     the Storage binaries stay at assets/{assetId}/{fileName} until Phase 2.
 *
 * Idempotent: every write is a merge/overwrite keyed by uid or document id, so
 * re-running produces the same result (no duplicates, no destruction).
 *
 * The old v0 paths are NOT deleted by default (DESIGN.md §11: delete manually
 * after verifying the migration). Pass --delete-old to opt in.
 *
 * Target selection is the same as import-firebase.mjs:
 *  - Emulator: set FIRESTORE_EMULATOR_HOST (and FIREBASE_AUTH_EMULATOR_HOST if
 *    you use --owner-email); no credentials needed.
 *  - Production: GOOGLE_APPLICATION_CREDENTIALS or gcloud ADC.
 *
 * Usage:
 *   node seed-space.mjs --owner-uid <firebaseAuthUid>
 *   node seed-space.mjs --owner-email <email>     # uid looked up via Firebase Auth
 *
 * Flags:
 *   --owner-uid <uid>      owner's Firebase Auth uid (this or --owner-email is required)
 *   --owner-email <email>  owner's email; with --owner-uid it is only stored on the
 *                          member doc, without it the uid is resolved via Firebase Auth
 *   --space-uid <uid>      default: yuji
 *   --space-name <name>    default: same as --space-uid
 *   --app-uid <uid>        default: profile
 *   --app-name <name>      default: Profile
 *   --app-icon <icon>      default: 🪪
 *   --models-from-manifest seed model defs from the export manifest.json
 *                          (generic Newt migration) instead of the built-in
 *                          portfolio sample template
 *   --export-dir <dir>     export dir for --models-from-manifest
 *                          (default: scripts/export/)
 *   --delete-old           delete the v0 contents/{modelUid}/items docs after a
 *                          verified copy (default: keep them)
 * Env:
 *   FIREBASE_PROJECT_ID (default: the .firebaserc default project),
 *   FIRESTORE_EMULATOR_HOST, FIREBASE_AUTH_EMULATOR_HOST,
 *   GOOGLE_APPLICATION_CREDENTIALS
 */

import fs from 'node:fs/promises'
import { parseArgs } from 'node:util'
import admin from 'firebase-admin'
import { yujiProfileSeedModels, validateModelDef } from '@portfolio-cms/schema'
import { withRetry } from './lib/http.mjs'
import { collectAssets } from './lib/assets.mjs'
import { makePaths, DEFAULT_EXPORT_DIR, defaultProjectId } from './lib/paths.mjs'

/**
 * Build ModelDef seeds from an export's manifest.json (generic Newt
 * migration). Requires a manifest written by a current export-newt.mjs,
 * which records per-model field defs. titleField falls back to the first
 * text field (or the first field) and defaultOrder to [] -- both can be
 * refined later in the admin model builder.
 */
async function modelsFromManifest(exportDir) {
  const paths = makePaths(exportDir || DEFAULT_EXPORT_DIR)
  let manifest
  try {
    manifest = JSON.parse(await fs.readFile(paths.MANIFEST_PATH, 'utf8'))
  } catch (err) {
    throw new Error(`Could not read ${paths.MANIFEST_PATH}: ${err.message}`)
  }
  const entries = Object.entries(manifest.models ?? {})
  if (entries.length === 0) {
    throw new Error(`${paths.MANIFEST_PATH} lists no models`)
  }
  return entries.map(([uid, info]) => {
    if (!Array.isArray(info.fields) || info.fields.length === 0) {
      throw new Error(
        `manifest has no field defs for model "${uid}". ` +
          'Re-run "npm run export:newt -w scripts" (current versions record field defs in the manifest).'
      )
    }
    const titleField = (info.fields.find((f) => f.type === 'text') ?? info.fields[0]).uid
    return {
      uid,
      label: typeof info.label === 'string' && info.label !== '' ? info.label : uid,
      titleField,
      defaultOrder: [],
      fields: info.fields,
      schemaVersion: 1
    }
  })
}

const FIRESTORE_BATCH_CHUNK = 400

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseCli() {
  const { values } = parseArgs({
    options: {
      'owner-uid': { type: 'string' },
      'owner-email': { type: 'string' },
      'space-uid': { type: 'string', default: 'yuji' },
      'space-name': { type: 'string' },
      'app-uid': { type: 'string', default: 'profile' },
      'app-name': { type: 'string', default: 'Profile' },
      'app-icon': { type: 'string', default: '🪪' },
      'models-from-manifest': { type: 'boolean', default: false },
      'export-dir': { type: 'string' },
      'delete-old': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' }
    }
  })

  if (values.help) {
    console.log(`Usage: node seed-space.mjs (--owner-uid <uid> | --owner-email <email>)
                     [--space-uid yuji] [--space-name <name>]
                     [--app-uid profile] [--app-name <name>] [--app-icon <icon>]
                     [--models-from-manifest [--export-dir <dir>]]
                     [--delete-old]

--models-from-manifest: seed the model definitions from the export's
manifest.json (field defs written by export-newt.mjs) instead of the
built-in portfolio sample template. Use this when migrating an arbitrary
Newt space. titleField defaults to the first text field and defaultOrder
to [] -- refine them later in the admin model builder.`)
    process.exit(0)
  }

  if (!values['owner-uid'] && !values['owner-email']) {
    throw new Error('Pass --owner-uid <firebaseAuthUid> (or --owner-email <email> to resolve it via Firebase Auth).')
  }

  return values
}

// ---------------------------------------------------------------------------
// Firebase init (same conventions as import-firebase.mjs)
// ---------------------------------------------------------------------------

function initFirebase() {
  const projectId = process.env.FIREBASE_PROJECT_ID || defaultProjectId()
  if (!projectId) throw new Error('Set FIREBASE_PROJECT_ID or configure .firebaserc (firebase use <project>)')
  const usingEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST)

  const options = { projectId }
  if (!usingEmulator) {
    // Production: rely on GOOGLE_APPLICATION_CREDENTIALS or `gcloud auth
    // application-default login`. Emulators don't need/accept credentials.
    options.credential = admin.credential.applicationDefault()
  }

  admin.initializeApp(options)

  return { projectId, usingEmulator, db: admin.firestore() }
}

async function resolveOwner(cli) {
  if (cli['owner-uid']) {
    return { uid: cli['owner-uid'], email: cli['owner-email'] ?? null }
  }
  // --owner-email only: look the uid up in Firebase Auth.
  // (Against the emulator this requires FIREBASE_AUTH_EMULATOR_HOST.)
  const email = cli['owner-email']
  try {
    const user = await admin.auth().getUserByEmail(email)
    return { uid: user.uid, email }
  } catch (err) {
    throw new Error(`Could not resolve Firebase Auth user for ${email}: ${err.message}`)
  }
}

// ---------------------------------------------------------------------------
// Space / app / model upserts (all idempotent)
// ---------------------------------------------------------------------------

/**
 * Reserve spaceUids/{spaceUid} and create spaces/{spaceId} in one transaction.
 * If the reservation already exists, the existing spaceId is reused and the
 * space doc is merge-updated (never recreated with a new id).
 */
async function ensureSpace(db, { spaceUid, spaceName }) {
  const reservationRef = db.collection('spaceUids').doc(spaceUid)

  return db.runTransaction(async (tx) => {
    const reservation = await tx.get(reservationRef)

    if (reservation.exists) {
      const spaceId = reservation.data().spaceId
      tx.set(db.collection('spaces').doc(spaceId), { uid: spaceUid, name: spaceName }, { merge: true })
      return { spaceId, created: false }
    }

    const spaceRef = db.collection('spaces').doc() // auto id
    tx.set(reservationRef, { spaceId: spaceRef.id })
    tx.set(spaceRef, { uid: spaceUid, name: spaceName, createdAt: new Date().toISOString() })
    return { spaceId: spaceRef.id, created: true }
  })
}

/**
 * Find the doc in `collectionRef` whose `uid` field equals `uid`, or create it
 * with an auto id. `data` is merge-written either way. Returns { id, created }.
 */
async function ensureDocByUid(collectionRef, uid, data) {
  const existing = await collectionRef.where('uid', '==', uid).limit(1).get()
  if (!existing.empty) {
    const ref = existing.docs[0].ref
    await ref.set(data, { merge: true })
    return { id: ref.id, created: false }
  }
  const ref = collectionRef.doc() // auto id
  await ref.set(data)
  return { id: ref.id, created: true }
}

// ---------------------------------------------------------------------------
// Content copy
// ---------------------------------------------------------------------------

async function batchedSet(db, writes) {
  for (let i = 0; i < writes.length; i += FIRESTORE_BATCH_CHUNK) {
    const chunk = writes.slice(i, i + FIRESTORE_BATCH_CHUNK)
    const batch = db.batch()
    for (const { ref, data, merge } of chunk) batch.set(ref, data, { merge: Boolean(merge) })
    await withRetry(() => batch.commit(), { label: `batch commit (${chunk.length} docs)` })
  }
}

async function batchedDelete(db, refs) {
  for (let i = 0; i < refs.length; i += FIRESTORE_BATCH_CHUNK) {
    const chunk = refs.slice(i, i + FIRESTORE_BATCH_CHUNK)
    const batch = db.batch()
    for (const ref of chunk) batch.delete(ref)
    await withRetry(() => batch.commit(), { label: `batch delete (${chunk.length} docs)` })
  }
}

/**
 * Copy contents/{modelUid}/items/* to the new layout, byte-for-byte
 * (same document ids, same field shapes). Returns per-model counts and the
 * old document refs (for optional --delete-old).
 */
async function copyModelContents(db, { spaceId, appId }, model, assetsById) {
  const oldCol = db.collection('contents').doc(model.uid).collection('items')
  const newCol = db
    .collection('spaces').doc(spaceId)
    .collection('apps').doc(appId)
    .collection('contents').doc(model.uid)
    .collection('items')

  const snapshot = await oldCol.get()
  const items = snapshot.docs.map((doc) => doc.data())

  // Collect unique ImageAssets for the spaces/{spaceId}/assets/* metadata docs.
  collectAssets(model, items, assetsById)

  await batchedSet(
    db,
    snapshot.docs.map((doc) => ({ ref: newCol.doc(doc.id), data: doc.data() }))
  )

  const verified = (await newCol.count().get()).data().count
  return {
    oldCount: snapshot.size,
    newCount: verified,
    oldRefs: snapshot.docs.map((doc) => doc.ref)
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const cli = parseCli()
  const ctx = initFirebase()

  console.log('=== v0 -> spaces/{spaceId}/apps/{appId} migration (seed-space) ===')
  console.log(`Project: ${ctx.projectId}`)
  console.log(`Target: ${ctx.usingEmulator ? 'EMULATOR' : 'PRODUCTION'}`)
  if (!ctx.usingEmulator) {
    console.log('No FIRESTORE_EMULATOR_HOST detected -- writing to the real project.')
  }

  const owner = await resolveOwner(cli)
  console.log(`Owner: uid=${owner.uid}${owner.email ? ` email=${owner.email}` : ''}`)

  // Validate all seed models up front -- refuse to write anything invalid.
  const seedModels = cli['models-from-manifest']
    ? await modelsFromManifest(cli['export-dir'])
    : yujiProfileSeedModels
  const models = seedModels.map((model) => {
    const result = validateModelDef(model)
    if (!result.ok) {
      throw new Error(`Seed model "${model.uid}" failed validation:\n  - ${result.errors.join('\n  - ')}`)
    }
    return result.value
  })

  // 1+2. Space uid reservation + space doc (transactional, reuses existing id).
  const { spaceId, created: spaceCreated } = await ensureSpace(ctx.db, {
    spaceUid: cli['space-uid'],
    spaceName: cli['space-name'] || cli['space-uid']
  })
  console.log(`\nspaceUids/${cli['space-uid']} -> spaces/${spaceId} (${spaceCreated ? 'created' : 'already existed, reused'})`)

  // 3. Owner member.
  // `uid` is duplicated into the doc body: the admin discovers a user's
  // spaces via collectionGroup('members').where('uid', '==', ...).
  const memberData = { role: 'owner', uid: owner.uid, invitedBy: null }
  if (owner.email) memberData.email = owner.email
  await ctx.db.collection('spaces').doc(spaceId).collection('members').doc(owner.uid).set(memberData, { merge: true })
  console.log(`members/${owner.uid} (role: owner)`)

  // 4. App.
  const appsCol = ctx.db.collection('spaces').doc(spaceId).collection('apps')
  const { id: appId, created: appCreated } = await ensureDocByUid(appsCol, cli['app-uid'], {
    uid: cli['app-uid'],
    name: cli['app-name'],
    icon: cli['app-icon']
  })
  console.log(`apps/${appId} (uid: ${cli['app-uid']}, ${appCreated ? 'created' : 'already existed, reused'})`)

  // 5. Model definitions.
  const modelsCol = appsCol.doc(appId).collection('models')
  let modelsCreated = 0
  for (const model of models) {
    const { created } = await ensureDocByUid(modelsCol, model.uid, {
      uid: model.uid,
      label: model.label,
      titleField: model.titleField,
      defaultOrder: model.defaultOrder,
      // JSON round-trip strips any undefined optional props (Firestore rejects undefined).
      fields: JSON.parse(JSON.stringify(model.fields)),
      schemaVersion: model.schemaVersion ?? 1
    })
    if (created) modelsCreated++
  }
  console.log(`models/*: ${models.length} seeded (${modelsCreated} new, ${models.length - modelsCreated} updated in place)`)

  // 6. Copy content, model by model.
  console.log('\n=== Copying v0 contents -> new layout ===')
  const assetsById = new Map()
  const copyResults = {}
  const oldRefsByModel = {}
  let allOk = true
  for (const model of models) {
    const { oldCount, newCount, oldRefs } = await copyModelContents(ctx.db, { spaceId, appId }, model, assetsById)
    copyResults[model.uid] = { v0Items: oldCount, copied: newCount, ok: newCount >= oldCount }
    oldRefsByModel[model.uid] = oldRefs
    if (newCount < oldCount) allOk = false
    console.log(`[${model.uid}] ${oldCount} items -> ${newCount} docs under the new path`)
  }

  // 7. Asset metadata docs (src untouched; Storage binaries move in Phase 2).
  console.log(`\n=== Writing ${assetsById.size} asset metadata docs (spaces/${spaceId}/assets/*) ===`)
  const assetsCol = ctx.db.collection('spaces').doc(spaceId).collection('assets')
  await batchedSet(
    ctx.db,
    [...assetsById.values()].map((asset) => ({ ref: assetsCol.doc(asset._id), data: asset, merge: true }))
  )

  // Optional opt-in deletion of the v0 paths (DESIGN.md §11 default: keep).
  if (cli['delete-old']) {
    if (!allOk) {
      throw new Error('Refusing --delete-old: at least one model has fewer docs in the new path than in v0.')
    }
    console.log('\n=== Deleting v0 contents/{modelUid}/items docs (--delete-old) ===')
    for (const model of models) {
      await batchedDelete(ctx.db, oldRefsByModel[model.uid])
      console.log(`[${model.uid}] deleted ${oldRefsByModel[model.uid].length} old docs`)
    }
  } else {
    console.log('\nOld v0 paths kept (delete manually after verifying, or re-run with --delete-old).')
  }

  console.log('\n=== Migration summary ===')
  console.table(copyResults)
  console.log(`Space:  spaces/${spaceId} (uid: ${cli['space-uid']})`)
  console.log(`App:    spaces/${spaceId}/apps/${appId} (uid: ${cli['app-uid']})`)
  console.log(`Models: ${models.length}`)
  console.log(`Assets: ${assetsById.size} metadata docs`)
  console.log(allOk ? 'All model counts verified OK.' : 'MISMATCH: some models copied fewer docs than v0 had -- see table above.')

  if (!allOk) process.exitCode = 1
}

main().catch((err) => {
  console.error('\nMigration failed:', err)
  process.exitCode = 1
})
