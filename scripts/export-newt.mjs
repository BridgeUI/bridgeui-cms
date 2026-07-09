#!/usr/bin/env node
/**
 * Export all content from a Newt CMS space (CDN API) into a Firebase-ready
 * intermediate format.
 *
 * Newt is shutting down (2026-10). This export doubles as the final
 * backup of all content + media before that happens, so:
 *  - it fetches BOTH depth=0 and depth=1 for every model (depth=1 is only
 *    used to resolve image/imageList fields into full asset objects),
 *  - it downloads every referenced image asset to disk,
 *  - it is idempotent: re-running overwrites JSON and skips assets that
 *    are already downloaded.
 *
 * Generalized (DESIGN.md §11): any space/app/token can be exported, not just
 * yuji/profile. The Newt CDN API has no "list models" endpoint, so the model
 * list must be supplied:
 *  - default (space=yuji, app=profile): the 12 seed models from
 *    @portfolio-cms/schema (field types come from the schema, as in v0)
 *  - --models a,b,c            model uids; field types are INFERRED per item
 *                              by comparing the depth=0 and depth=1 responses
 *  - --models-file <path>      JSON array of uid strings and/or ModelDef-like
 *                              objects ({ uid, fields: FieldDef[] }); entries
 *                              with `fields` use them, uid-only entries infer
 *
 * Output layout ({out} defaults to scripts/export/):
 *   {out}/{modelUid}.json               intermediate content items
 *   {out}/assets/{assetId}/{fileName}   downloaded binaries
 *   {out}/manifest.json                 summary + per-model field defs
 *                                       (import-firebase.mjs reads these)
 *
 * Usage:
 *   npm run export:newt -w scripts                      # yuji/profile, as before
 *   node export-newt.mjs --space acme --app blog \
 *     --token <cdnToken> --models article,author --out ./export-acme
 *
 * Flags (env fallback in parens):
 *   --space <spaceUid>     (NEWT_SPACE_UID, default: yuji)
 *   --app <appUid>         (NEWT_APP_UID, default: profile)
 *   --token <cdnToken>     (NEWT_CDN_TOKEN; a known read-only token is built
 *                           in for the yuji space only)
 *   --models <a,b,c>       comma-separated model uids
 *   --models-file <path>   JSON model list (see above)
 *   --out <dir>            output directory (default: scripts/export/)
 */

import fs from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { yujiProfileSeedModels } from '@portfolio-cms/schema'
import { fetchJson, fetchBuffer, runWithConcurrency } from './lib/http.mjs'
import { makePaths, DEFAULT_EXPORT_DIR } from './lib/paths.mjs'
import { sanitizeFileName, collectAssets } from './lib/assets.mjs'

// Read-only CDN token for the yuji space (v0 behavior). Never used for other spaces.
const YUJI_CDN_TOKEN = 'ATLioJLdyu1pVV8WU2ru24HD33rTyzLBpdcAd5_8jiA'
const PAGE_LIMIT = 100
const ASSET_DOWNLOAD_CONCURRENCY = 5

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseCli() {
  const { values } = parseArgs({
    options: {
      space: { type: 'string' },
      app: { type: 'string' },
      token: { type: 'string' },
      models: { type: 'string' },
      'models-file': { type: 'string' },
      out: { type: 'string' },
      help: { type: 'boolean', short: 'h' }
    }
  })

  if (values.help) {
    console.log(`Usage: node export-newt.mjs [--space <spaceUid>] [--app <appUid>] [--token <cdnToken>]
                           [--models <a,b,c> | --models-file <path>] [--out <dir>]

Defaults: --space yuji --app profile --out ${DEFAULT_EXPORT_DIR}
Without --models/--models-file, the yuji/profile seed models from
@portfolio-cms/schema are exported (v0 behavior). For any other space/app
a model list and a CDN token are required.`)
    process.exit(0)
  }

  const spaceUid = values.space || process.env.NEWT_SPACE_UID || 'yuji'
  const appUid = values.app || process.env.NEWT_APP_UID || 'profile'
  let token = values.token || process.env.NEWT_CDN_TOKEN
  if (!token) {
    if (spaceUid === 'yuji') token = YUJI_CDN_TOKEN
    else throw new Error(`No CDN token for space "${spaceUid}". Pass --token or set NEWT_CDN_TOKEN.`)
  }

  return {
    spaceUid,
    appUid,
    token,
    modelsArg: values.models,
    modelsFile: values['models-file'],
    outDir: values.out || DEFAULT_EXPORT_DIR
  }
}

/**
 * Resolve the model list to export. Each entry is { uid, fields? }.
 * Entries with `fields` are processed schema-driven (v0 behavior); entries
 * without infer field types from the depth=0/depth=1 responses.
 */
async function resolveModels({ spaceUid, appUid, modelsArg, modelsFile }) {
  if (modelsFile) {
    const raw = JSON.parse(await fs.readFile(modelsFile, 'utf8'))
    if (!Array.isArray(raw)) throw new Error(`${modelsFile} must contain a JSON array`)
    return raw.map((entry) => {
      if (typeof entry === 'string') return { uid: entry }
      if (entry && typeof entry.uid === 'string') return entry
      throw new Error(`${modelsFile}: each entry must be a model uid string or an object with "uid"`)
    })
  }
  if (modelsArg) {
    return modelsArg.split(',').map((s) => s.trim()).filter(Boolean).map((uid) => ({ uid }))
  }
  if (spaceUid === 'yuji' && appUid === 'profile') return yujiProfileSeedModels
  throw new Error(
    `The Newt CDN API cannot list models, so --models or --models-file is required for space "${spaceUid}" / app "${appUid}".`
  )
}

// ---------------------------------------------------------------------------
// Newt CDN fetching
// ---------------------------------------------------------------------------

/** Fetch every item of a model at a given depth, paginating until exhausted. */
async function fetchAllItems(ctx, modelUid, depth) {
  const items = []
  let skip = 0
  let total = Infinity

  while (skip < total) {
    const url = `${ctx.baseUrl}/${modelUid}?limit=${PAGE_LIMIT}&skip=${skip}&depth=${depth}`
    const data = await fetchJson(url, {
      headers: { Authorization: `Bearer ${ctx.token}` },
      label: `${modelUid} depth=${depth} skip=${skip}`
    })
    const pageItems = data.items ?? []
    items.push(...pageItems)
    total = typeof data.total === 'number' ? data.total : items.length
    if (pageItems.length === 0) break // safety net against infinite loop
    skip += pageItems.length
  }

  return items
}

// ---------------------------------------------------------------------------
// depth0 + depth1 merge -> intermediate item shape
// ---------------------------------------------------------------------------

/** Normalize a Newt (depth=1) asset object into our ImageAsset shape. */
function toImageAsset(raw) {
  if (!raw || typeof raw !== 'object') return null
  return {
    _id: raw._id,
    src: raw.src,
    fileName: sanitizeFileName(raw.fileName ?? raw._id),
    fileType: raw.fileType ?? 'application/octet-stream',
    width: raw.width ?? null,
    height: raw.height ?? null,
    altText: raw.altText ?? ''
  }
}

/** Extract a plain content-id string, whether the raw value is an id or a resolved object. */
const asRefId = (v) => (typeof v === 'string' ? v : (v && typeof v === 'object' ? v._id : null))

/** Does this depth=1 value look like a resolved Newt media asset? */
const isAssetLike = (v) =>
  Boolean(v && typeof v === 'object' && typeof v._id === 'string' && typeof v.src === 'string' && 'fileName' in v)

/**
 * Merge one depth=0 item with its depth=1 counterpart into the Firestore-ready
 * intermediate shape, driven by known field definitions: depth=0 is the base
 * (refList already holds plain id strings), image/imageList fields are swapped
 * for the depth=1 resolved asset object(s).
 */
function buildItemFromSchema(model, depth0Item, depth1ById) {
  const depth1Item = depth1ById.get(depth0Item._id)
  const out = { _id: depth0Item._id }

  for (const field of model.fields) {
    const raw0 = depth0Item[field.uid]

    switch (field.type) {
      case 'image': {
        const raw1 = depth1Item?.[field.uid]
        out[field.uid] = toImageAsset(raw1)
        break
      }
      case 'imageList': {
        const raw1 = depth1Item?.[field.uid]
        out[field.uid] = Array.isArray(raw1) ? raw1.map(toImageAsset).filter(Boolean) : []
        break
      }
      case 'refList': {
        out[field.uid] = Array.isArray(raw0) ? raw0.map(asRefId).filter(Boolean) : []
        break
      }
      case 'objectList': {
        out[field.uid] = Array.isArray(raw0) ? raw0 : []
        break
      }
      case 'boolean': {
        out[field.uid] = Boolean(raw0)
        break
      }
      default: {
        out[field.uid] = raw0 ?? null
      }
    }
  }

  out._sys = {
    createdAt: depth0Item._sys?.createdAt ?? null,
    updatedAt: depth0Item._sys?.updatedAt ?? null
  }

  return out
}

/**
 * Same merge for a model whose fields are unknown (uid-only entry): infer the
 * handling of each key by comparing the depth=0 and depth=1 values.
 *  - depth=1 value is a resolved asset (object with _id/src/fileName) -> image
 *  - depth=1 value is a non-empty array of resolved assets -> imageList
 *  - depth=0 is an array of id strings that depth=1 resolved to objects -> refList
 *  - everything else is copied from depth=0 as-is
 * Detected types are accumulated into `fieldTypeByUid` (across all items of the
 * model) so they can be recorded in the manifest for import-firebase.mjs.
 */
function buildItemInferred(depth0Item, depth1ById, fieldTypeByUid) {
  const depth1Item = depth1ById.get(depth0Item._id)
  const out = { _id: depth0Item._id }

  for (const [key, raw0] of Object.entries(depth0Item)) {
    if (key === '_id' || key === '_sys') continue
    const raw1 = depth1Item?.[key]

    if (isAssetLike(raw1)) {
      out[key] = toImageAsset(raw1)
      fieldTypeByUid.set(key, 'image')
    } else if (Array.isArray(raw1) && raw1.length > 0 && raw1.every(isAssetLike)) {
      out[key] = raw1.map(toImageAsset).filter(Boolean)
      fieldTypeByUid.set(key, 'imageList')
    } else if (
      Array.isArray(raw0) && raw0.length > 0 && raw0.every((v) => typeof v === 'string') &&
      Array.isArray(raw1) && raw1.some((v) => v && typeof v === 'object')
    ) {
      out[key] = raw0.map(asRefId).filter(Boolean)
      fieldTypeByUid.set(key, 'refList')
    } else {
      out[key] = raw0 ?? null
    }
  }

  out._sys = {
    createdAt: depth0Item._sys?.createdAt ?? null,
    updatedAt: depth0Item._sys?.updatedAt ?? null
  }

  return out
}

// ---------------------------------------------------------------------------
// Asset download
// ---------------------------------------------------------------------------

async function fileExists(p) {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

async function downloadAsset(paths, asset, stats) {
  const dest = paths.assetPath(asset._id, asset.fileName)

  if (await fileExists(dest)) {
    stats.skipped++
    return
  }

  if (!asset.src) {
    console.warn(`  [warn] asset ${asset._id} has no src, skipping download`)
    stats.failed++
    return
  }

  try {
    const buffer = await fetchBuffer(asset.src, { label: `asset ${asset._id} (${asset.fileName})` })
    await fs.mkdir(paths.assetDir(asset._id), { recursive: true })
    await fs.writeFile(dest, buffer)
    stats.downloaded++
  } catch (err) {
    console.error(`  [error] failed to download asset ${asset._id} (${asset.fileName}): ${err.message}`)
    stats.failed++
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function exportModel(ctx, model, assetsById) {
  process.stdout.write(`\n[${model.uid}] fetching depth=0...`)
  const depth0Items = await fetchAllItems(ctx, model.uid, 0)
  process.stdout.write(` ${depth0Items.length} items\n`)

  process.stdout.write(`[${model.uid}] fetching depth=1 (for image resolution)...`)
  const depth1Items = await fetchAllItems(ctx, model.uid, 1)
  process.stdout.write(` ${depth1Items.length} items\n`)

  const depth1ById = new Map(depth1Items.map((it) => [it._id, it]))

  let merged
  let fields
  if (Array.isArray(model.fields) && model.fields.length > 0) {
    merged = depth0Items.map((item) => buildItemFromSchema(model, item, depth1ById))
    fields = model.fields
  } else {
    const fieldTypeByUid = new Map()
    merged = depth0Items.map((item) => buildItemInferred(item, depth1ById, fieldTypeByUid))
    fields = [...fieldTypeByUid].map(([uid, type]) => ({ uid, label: uid, type }))
    if (fields.length > 0) {
      console.log(`[${model.uid}] inferred fields: ${fields.map((f) => `${f.uid}:${f.type}`).join(', ')}`)
    }
  }

  collectAssets({ ...model, fields }, merged, assetsById)

  await fs.writeFile(ctx.paths.modelJsonPath(model.uid), JSON.stringify(merged, null, 2) + '\n', 'utf8')
  console.log(`[${model.uid}] wrote ${ctx.paths.modelJsonPath(model.uid)} (${merged.length} items)`)

  return { count: merged.length, fields }
}

async function main() {
  const cli = parseCli()
  const models = await resolveModels(cli)
  const paths = makePaths(cli.outDir)
  const ctx = {
    baseUrl: `https://${cli.spaceUid}.cdn.newt.so/v1/${cli.appUid}`,
    token: cli.token,
    paths
  }

  console.log('=== Newt -> intermediate export ===')
  console.log(`CDN base: ${ctx.baseUrl}`)
  console.log(`Models: ${models.map((m) => m.uid).join(', ')}`)
  console.log(`Output dir: ${paths.EXPORT_DIR}`)

  await fs.mkdir(paths.ASSETS_DIR, { recursive: true })

  const assetsById = new Map()
  const modelResults = {}

  for (const model of models) {
    modelResults[model.uid] = await exportModel(ctx, model, assetsById)
  }

  console.log(`\n=== Downloading ${assetsById.size} unique image assets (concurrency=${ASSET_DOWNLOAD_CONCURRENCY}) ===`)
  const assetStats = { downloaded: 0, skipped: 0, failed: 0 }
  await runWithConcurrency([...assetsById.values()], ASSET_DOWNLOAD_CONCURRENCY, (asset) => downloadAsset(paths, asset, assetStats))

  const manifest = {
    exportedAt: new Date().toISOString(),
    source: 'newt-cdn',
    cdnBaseUrl: ctx.baseUrl,
    spaceUid: cli.spaceUid,
    appUid: cli.appUid,
    models: Object.fromEntries(
      models.map((m) => [m.uid, { count: modelResults[m.uid].count, fields: modelResults[m.uid].fields }])
    ),
    assets: {
      unique: assetsById.size,
      downloaded: assetStats.downloaded,
      skipped: assetStats.skipped,
      failed: assetStats.failed
    }
  }
  await fs.writeFile(paths.MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8')

  console.log('\n=== Export summary ===')
  console.table(
    Object.fromEntries(models.map((m) => [m.uid, { items: modelResults[m.uid].count }]))
  )
  console.log(`Unique image assets: ${assetsById.size}`)
  console.log(`  downloaded: ${assetStats.downloaded}`)
  console.log(`  skipped (already on disk): ${assetStats.skipped}`)
  console.log(`  failed: ${assetStats.failed}`)
  console.log(`\nManifest written to ${paths.MANIFEST_PATH}`)

  if (assetStats.failed > 0) {
    console.error(`\n${assetStats.failed} asset(s) failed to download. Re-run the script to retry (already-downloaded assets are skipped).`)
    process.exitCode = 1
  } else {
    console.log('\nDone. This export is your pre-shutdown Newt backup -- copy the output somewhere safe.')
  }
}

main().catch((err) => {
  console.error('\nExport failed:', err)
  process.exitCode = 1
})
