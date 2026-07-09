#!/usr/bin/env node
/**
 * Export all content from Newt CMS (CDN API) into a Firebase-ready
 * intermediate format under scripts/export/.
 *
 * Newt is shutting down (2026-10). This export doubles as the final
 * backup of all content + media before that happens, so:
 *  - it fetches BOTH depth=0 and depth=1 for every model (depth=1 is only
 *    used to resolve image/imageList fields into full asset objects),
 *  - it downloads every referenced image asset to disk,
 *  - it is idempotent: re-running overwrites JSON and skips assets that
 *    are already downloaded.
 *
 * Output layout:
 *   scripts/export/{modelUid}.json        intermediate content items
 *   scripts/export/assets/{assetId}/{fileName}   downloaded binaries
 *   scripts/export/manifest.json          summary of the export run
 *
 * Usage: npm run export:newt -w scripts
 * Env:   NEWT_CDN_TOKEN (falls back to the known read-only CDN token)
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { models } from '@portfolio-cms/schema'
import { fetchJson, fetchBuffer, runWithConcurrency } from './lib/http.mjs'
import { EXPORT_DIR, ASSETS_DIR, MANIFEST_PATH, modelJsonPath, assetDir, assetPath } from './lib/paths.mjs'
import { sanitizeFileName, collectAssets } from './lib/assets.mjs'

const NEWT_CDN_TOKEN = process.env.NEWT_CDN_TOKEN || 'ATLioJLdyu1pVV8WU2ru24HD33rTyzLBpdcAd5_8jiA'
const NEWT_BASE_URL = 'https://yuji.cdn.newt.so/v1/profile'
const PAGE_LIMIT = 100
const ASSET_DOWNLOAD_CONCURRENCY = 5

// ---------------------------------------------------------------------------
// Newt CDN fetching
// ---------------------------------------------------------------------------

/** Fetch every item of a model at a given depth, paginating until exhausted. */
async function fetchAllItems(modelUid, depth) {
  const items = []
  let skip = 0
  let total = Infinity

  while (skip < total) {
    const url = `${NEWT_BASE_URL}/${modelUid}?limit=${PAGE_LIMIT}&skip=${skip}&depth=${depth}`
    const data = await fetchJson(url, {
      headers: { Authorization: `Bearer ${NEWT_CDN_TOKEN}` },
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

/**
 * Merge one depth=0 item with its depth=1 counterpart into the Firestore-ready
 * intermediate shape: depth=0 is the base (refList already holds plain id
 * strings), image/imageList fields are swapped for the depth=1 resolved
 * asset object(s).
 */
function buildItem(model, depth0Item, depth1ById) {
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

async function downloadAsset(asset, stats) {
  const dest = assetPath(asset._id, asset.fileName)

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
    await fs.mkdir(assetDir(asset._id), { recursive: true })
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

async function exportModel(model, assetsById) {
  process.stdout.write(`\n[${model.uid}] fetching depth=0...`)
  const depth0Items = await fetchAllItems(model.uid, 0)
  process.stdout.write(` ${depth0Items.length} items\n`)

  process.stdout.write(`[${model.uid}] fetching depth=1 (for image resolution)...`)
  const depth1Items = await fetchAllItems(model.uid, 1)
  process.stdout.write(` ${depth1Items.length} items\n`)

  const depth1ById = new Map(depth1Items.map((it) => [it._id, it]))
  const merged = depth0Items.map((item) => buildItem(model, item, depth1ById))

  collectAssets(model, merged, assetsById)

  await fs.writeFile(modelJsonPath(model.uid), JSON.stringify(merged, null, 2) + '\n', 'utf8')
  console.log(`[${model.uid}] wrote ${modelJsonPath(model.uid)} (${merged.length} items)`)

  return merged.length
}

async function main() {
  console.log('=== Newt -> intermediate export ===')
  console.log(`CDN base: ${NEWT_BASE_URL}`)
  console.log(`Output dir: ${EXPORT_DIR}`)

  await fs.mkdir(ASSETS_DIR, { recursive: true })

  const assetsById = new Map()
  const modelCounts = {}

  for (const model of models) {
    modelCounts[model.uid] = await exportModel(model, assetsById)
  }

  console.log(`\n=== Downloading ${assetsById.size} unique image assets (concurrency=${ASSET_DOWNLOAD_CONCURRENCY}) ===`)
  const assetStats = { downloaded: 0, skipped: 0, failed: 0 }
  await runWithConcurrency([...assetsById.values()], ASSET_DOWNLOAD_CONCURRENCY, (asset) => downloadAsset(asset, assetStats))

  const manifest = {
    exportedAt: new Date().toISOString(),
    source: 'newt-cdn',
    cdnBaseUrl: NEWT_BASE_URL,
    models: Object.fromEntries(models.map((m) => [m.uid, { count: modelCounts[m.uid] }])),
    assets: {
      unique: assetsById.size,
      downloaded: assetStats.downloaded,
      skipped: assetStats.skipped,
      failed: assetStats.failed
    }
  }
  await fs.writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8')

  console.log('\n=== Export summary ===')
  console.table(
    Object.fromEntries(models.map((m) => [m.uid, { items: modelCounts[m.uid] }]))
  )
  console.log(`Unique image assets: ${assetsById.size}`)
  console.log(`  downloaded: ${assetStats.downloaded}`)
  console.log(`  skipped (already on disk): ${assetStats.skipped}`)
  console.log(`  failed: ${assetStats.failed}`)
  console.log(`\nManifest written to ${MANIFEST_PATH}`)

  if (assetStats.failed > 0) {
    console.error(`\n${assetStats.failed} asset(s) failed to download. Re-run the script to retry (already-downloaded assets are skipped).`)
    process.exitCode = 1
  } else {
    console.log('\nDone. This export is your pre-shutdown Newt backup -- copy scripts/export/ somewhere safe.')
  }
}

main().catch((err) => {
  console.error('\nExport failed:', err)
  process.exitCode = 1
})
