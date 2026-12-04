/**
 * Tests for the media tools and the mediaId / path-patch support in the
 * content tools. The real tool handlers run over an in-memory MCP transport
 * against an in-memory store, so no Firebase project or emulator is needed.
 *
 * Run: npm test -w packages/mcp
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { ModelDef } from '@portfolio-cms/schema'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  registerReadTools,
  registerWriteTools,
  type WritableContentStore
} from '../src/core'
import {
  applyPathPatches,
  inspectUpload,
  readImageSize,
  registerMediaTools,
  sniffImageType,
  type MediaItem,
  type MediaReference,
  type MediaStore,
  type MediaUploadInput
} from '../src/media'

// npm runs the test script from packages/mcp, so fixtures resolve from there.
const fixture = (name: string) => new Uint8Array(readFileSync(`test/fixtures/${name}`))

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

test('sniffs type and reads size of every supported format', () => {
  const cases: [string, string, number, number][] = [
    ['red-7x5.png', 'image/png', 7, 5],
    ['red-7x5.jpg', 'image/jpeg', 7, 5],
    ['red-7x5.gif', 'image/gif', 7, 5],
    ['tiny-9x4.webp', 'image/webp', 9, 4],
    ['icon.svg', 'image/svg+xml', 24, 16]
  ]
  for (const [file, type, w, h] of cases) {
    const data = fixture(file)
    assert.equal(sniffImageType(data), type, file)
    assert.deepEqual(readImageSize(data, type), { width: w, height: h }, file)
  }
})

test('inspectUpload rejects bad uploads with clear codes', () => {
  const png = fixture('red-7x5.png')
  assert.throws(() => inspectUpload(png, 'image/jpeg', 'a.jpg'), { code: 'unsupported_type' })
  assert.throws(() => inspectUpload(new TextEncoder().encode('hello'), 'text/plain', 'a.txt'), {
    code: 'unsupported_type'
  })
  assert.throws(() => inspectUpload(new Uint8Array(11 * 1024 * 1024), 'image/png', 'big.png'), {
    code: 'too_large'
  })
  assert.throws(() => inspectUpload(new Uint8Array(0), 'image/png', 'e.png'), { code: 'invalid_data' })
  assert.equal(inspectUpload(png, undefined, 'x').contentType, 'image/png')
  assert.equal(inspectUpload(fixture('red-7x5.jpg'), 'image/jpg', 'x.jpg').contentType, 'image/jpeg')
})

test('applyPathPatches edits, appends and removes inside arrays', () => {
  const doc: Record<string, unknown> = {
    title: 'a',
    gallery: [{ altText: 'x' }, { altText: 'y' }]
  }
  applyPathPatches(doc, [
    { path: 'gallery[0].altText', value: 'X' },
    { path: 'gallery[2]', value: { altText: 'z' } },
    { path: 'gallery[1]', op: 'remove' },
    { path: 'title', value: 'b' }
  ])
  assert.deepEqual(doc, { title: 'b', gallery: [{ altText: 'X' }, { altText: 'z' }] })
  assert.throws(() => applyPathPatches(doc, [{ path: 'gallery[5].altText', value: 1 }]))
  assert.throws(() => applyPathPatches(doc, [{ path: 'missing.x', value: 1 }]))
  assert.throws(() => applyPathPatches(doc, [{ path: '__proto__.x', value: 1 }]))
  assert.throws(() => applyPathPatches(doc, [{ path: '_sys', value: 1 }]))
})

// ---------------------------------------------------------------------------
// Tools over MCP with an in-memory store
// ---------------------------------------------------------------------------

const workModel: ModelDef = {
  uid: 'works',
  label: 'Works',
  titleField: 'title',
  defaultOrder: ['-_sys.createdAt'],
  fields: [
    { uid: 'title', label: 'Title', type: 'text', required: true },
    { uid: 'image', label: 'Image', type: 'image' },
    { uid: 'gallery', label: 'Gallery', type: 'imageList' }
  ]
}

class MemoryStore implements WritableContentStore, MediaStore {
  items = new Map<string, Record<string, unknown>>()
  media = new Map<string, MediaItem>()
  async listModels() {
    return [workModel]
  }
  async getModel(uid: string) {
    return uid === workModel.uid ? workModel : null
  }
  async getContents() {
    return { items: [...this.items.values()] }
  }
  async getContent(args: { contentId: string }) {
    return this.items.get(args.contentId) ?? null
  }
  async getRawItem(_m: string, id: string) {
    const v = this.items.get(id)
    return v ? structuredClone(v) : null
  }
  async writeItem(_m: string, id: string, fields: Record<string, unknown>) {
    this.items.set(id, structuredClone(fields))
  }
  async deleteItem(_m: string, id: string) {
    this.items.delete(id)
  }
  async listMedia() {
    return [...this.media.values()]
  }
  async getMedia(id: string) {
    return this.media.get(id) ?? null
  }
  async uploadMedia(input: MediaUploadInput) {
    const item: MediaItem = {
      _id: input.assetId,
      src: `https://example.test/${input.assetId}/${input.fileName}`,
      fileName: input.fileName,
      fileType: input.contentType,
      width: input.width,
      height: input.height,
      altText: input.altText,
      createdAt: `2026-12-04T00:00:0${this.media.size}Z`
    }
    this.media.set(item._id, item)
    return item
  }
  async updateMedia(id: string, patch: { altText?: string; fileName?: string }) {
    const cur = this.media.get(id)
    if (!cur) return null
    const next = { ...cur, ...patch }
    this.media.set(id, next)
    return next
  }
  async deleteMedia(id: string) {
    this.media.delete(id)
  }
  async findMediaReferences(id: string) {
    const references: MediaReference[] = []
    for (const [contentId, item] of this.items) {
      for (const field of ['image', 'gallery']) {
        const v = item[field]
        const list = Array.isArray(v) ? v : [v]
        if (list.some((x) => (x as { _id?: string } | undefined)?._id === id)) {
          references.push({ appUid: 'app', modelUid: 'works', contentId, field })
        }
      }
    }
    return { scope: 'test', references }
  }
}

async function connect(store: MemoryStore) {
  const server = new McpServer({ name: 'test', version: '0.0.0' })
  let n = 0
  registerReadTools(server, { getStore: async () => store })
  registerWriteTools(server, { getStore: async () => store })
  registerMediaTools(server, {
    getReadStore: async () => store,
    getWriteStore: async () => store,
    newAssetId: () => `m${++n}`
  })
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test-client', version: '0.0.0' })
  await Promise.all([server.connect(a), client.connect(b)])
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean
      content: { text: string }[]
    }
    return { isError: res.isError === true, body: JSON.parse(res.content[0].text) }
  }
  return call
}

test('upload -> list -> reference by mediaId -> patch -> guarded delete', async () => {
  const store = new MemoryStore()
  const call = await connect(store)
  const pngB64 = Buffer.from(fixture('red-7x5.png')).toString('base64')

  // upload_media
  const up = await call('upload_media', { fileName: 'hero.png', data: pngB64, altText: 'Hero' })
  assert.equal(up.isError, false, JSON.stringify(up.body))
  assert.deepEqual(
    { ...up.body, src: undefined, createdAt: undefined },
    {
      _id: 'm1',
      src: undefined,
      fileName: 'hero.png',
      fileType: 'image/png',
      width: 7,
      height: 5,
      altText: 'Hero',
      createdAt: undefined
    }
  )
  const up2 = await call('upload_media', {
    fileName: 'photo.jpg',
    contentType: 'image/jpeg',
    data: `data:image/jpeg;base64,${Buffer.from(fixture('red-7x5.jpg')).toString('base64')}`
  })
  assert.equal(up2.body._id, 'm2')

  // upload errors
  const both = await call('upload_media', { fileName: 'x.png', data: pngB64, sourceUrl: 'https://x' })
  assert.equal(both.body.code, 'invalid_arguments')
  const wrong = await call('upload_media', { fileName: 'x.gif', contentType: 'image/gif', data: pngB64 })
  assert.equal(wrong.body.code, 'unsupported_type')
  const http = await call('upload_media', { fileName: 'x.png', sourceUrl: 'http://example.com/x.png' })
  assert.equal(http.body.code, 'invalid_source_url')

  // list_media: newest first, query filter, pagination
  const all = await call('list_media', {})
  assert.deepEqual(all.body.items.map((m: MediaItem) => m._id), ['m2', 'm1'])
  assert.equal(all.body.nextCursor, null)
  const q = await call('list_media', { query: 'HERO' })
  assert.deepEqual(q.body.items.map((m: MediaItem) => m._id), ['m1'])
  const p1 = await call('list_media', { limit: 1 })
  assert.equal(p1.body.nextCursor, '1')
  const p2 = await call('list_media', { limit: 1, cursor: p1.body.nextCursor })
  assert.deepEqual(p2.body.items.map((m: MediaItem) => m._id), ['m1'])

  // create_content with { mediaId } references
  const created = await call('create_content', {
    modelUid: 'works',
    contentId: 'w1',
    fields: {
      title: 'Work 1',
      image: { mediaId: 'm1' },
      gallery: [{ mediaId: 'm2', altText: 'Custom' }, { mediaId: 'm1' }]
    }
  })
  assert.equal(created.isError, false, JSON.stringify(created.body))
  const saved = store.items.get('w1')!
  assert.deepEqual(saved.image, {
    _id: 'm1',
    src: 'https://example.test/m1/hero.png',
    fileName: 'hero.png',
    fileType: 'image/png',
    width: 7,
    height: 5,
    altText: 'Hero'
  })
  assert.equal((saved.gallery as MediaItem[])[0].altText, 'Custom')
  assert.equal((saved.gallery as MediaItem[])[0].fileType, 'image/jpeg')

  const missing = await call('create_content', {
    modelUid: 'works',
    fields: { title: 'x', image: { mediaId: 'nope' } }
  })
  assert.equal(missing.body.code, 'not_found')
  assert.deepEqual(missing.body.missingMediaIds, ['nope'])

  // update_content with path patches only
  const patched = await call('update_content', {
    modelUid: 'works',
    contentId: 'w1',
    patches: [
      { path: 'gallery[1].altText', value: 'Second' },
      { path: 'gallery[2]', value: { mediaId: 'm2' } }
    ]
  })
  assert.equal(patched.isError, false, JSON.stringify(patched.body))
  const after = store.items.get('w1')!
  assert.equal((after.gallery as MediaItem[])[1].altText, 'Second')
  assert.equal((after.gallery as MediaItem[])[2]._id, 'm2')
  assert.equal(after.title, 'Work 1')

  const badPatch = await call('update_content', {
    modelUid: 'works',
    contentId: 'w1',
    patches: [{ path: 'gallery[9].altText', value: 'x' }]
  })
  assert.equal(badPatch.body.code, 'invalid_patch')
  const empty = await call('update_content', { modelUid: 'works', contentId: 'w1' })
  assert.equal(empty.isError, true)

  // update_media reports where it is used
  const upd = await call('update_media', { mediaId: 'm1', altText: 'New alt' })
  assert.equal(upd.body.media.altText, 'New alt')
  assert.deepEqual(
    upd.body.usedBy.map((r: MediaReference) => r.field).sort(),
    ['gallery', 'image']
  )
  const updMissing = await call('update_media', { mediaId: 'zzz', altText: 'x' })
  assert.equal(updMissing.body.code, 'not_found')

  // delete_media is refused while in use, allowed with force
  const refused = await call('delete_media', { mediaId: 'm1' })
  assert.equal(refused.body.code, 'in_use')
  assert.equal(refused.body.usedBy.length, 2)
  assert.ok(store.media.has('m1'))
  const forced = await call('delete_media', { mediaId: 'm1', force: true })
  assert.equal(forced.body.deleted, true)
  assert.ok(!store.media.has('m1'))
  const gone = await call('delete_media', { mediaId: 'm1' })
  assert.equal(gone.body.code, 'not_found')
})

test('list_models shows image value shapes and objectList subfields', async () => {
  const call = await connect(new MemoryStore())
  const res = await call('list_models', {})
  const fields = res.body.models[0].fields
  const gallery = fields.find((f: { uid: string }) => f.uid === 'gallery')
  assert.match(gallery.value, /mediaId/)
  assert.match(gallery.value, /_id, src, fileName, fileType, width, height, altText/)
  assert.equal(fields[0].label, 'Title')
})
