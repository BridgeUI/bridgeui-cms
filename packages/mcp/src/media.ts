/**
 * Media library tools (list_media / upload_media / update_media / delete_media)
 * and the helpers the content-write tools use to accept `{ mediaId }` image
 * references.
 *
 * The media library is space-level (shared by every app in the space):
 *  - Storage object: spaces/{spaceId}/assets/{assetId}/{fileName}
 *  - Metadata doc:   spaces/{spaceId}/assets/{assetId}  (ImageAsset + path/createdAt)
 * This is the same layout the admin UI writes (admin/src/assets.ts), so media
 * uploaded here shows up in the admin picker and vice versa.
 *
 * Content image / imageList fields embed a copy of the ImageAsset (the schema
 * contract, DESIGN.md §5). A media object returned by these tools is that
 * exact ImageAsset plus `createdAt`, so it can be dropped into a content field
 * as-is (createdAt is stripped when embedding).
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { FieldDef, ImageAsset, ModelDef } from '@portfolio-cms/schema'
import { z, type ZodRawShape } from 'zod'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A media-library entry: the embeddable ImageAsset plus its upload time. */
export interface MediaItem extends ImageAsset {
  createdAt: string | null
}

export interface MediaUploadInput {
  assetId: string
  fileName: string
  contentType: string
  data: Uint8Array
  width: number | null
  height: number | null
  altText: string
}

export interface MediaReference {
  appUid: string
  modelUid: string
  contentId: string
  field: string
}

/** Read access to one space's media library. */
export interface MediaReadStore {
  listMedia(): Promise<MediaItem[]>
  getMedia(mediaId: string): Promise<MediaItem | null>
}

/** Read/write access. Writes must be authorized/scoped by the implementation. */
export interface MediaStore extends MediaReadStore {
  uploadMedia(input: MediaUploadInput): Promise<MediaItem>
  /** Returns the updated item, or null if it does not exist. */
  updateMedia(mediaId: string, patch: { altText?: string; fileName?: string }): Promise<MediaItem | null>
  /** Deletes the Storage object (best effort) and the metadata doc. */
  deleteMedia(mediaId: string): Promise<void>
  /**
   * Content items whose image/imageList fields embed this media id.
   * `scope` says which apps were searched ('space' = every app in the space).
   */
  findMediaReferences(mediaId: string): Promise<{ scope: string; references: MediaReference[] }>
}

/** Error with a stable machine-readable code, surfaced in the tool result. */
export class MediaError extends Error {
  readonly code: string
  readonly extra?: Record<string, unknown>
  constructor(code: string, message: string, extra?: Record<string, unknown>) {
    super(message)
    this.name = 'MediaError'
    this.code = code
    this.extra = extra
  }
}

// ---------------------------------------------------------------------------
// Upload validation
// ---------------------------------------------------------------------------

export const MAX_MEDIA_BYTES = 10 * 1024 * 1024

export const ALLOWED_MEDIA_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/svg+xml'
] as const

const EXTENSION_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml'
}

/** Normalizes a declared content type (strips parameters, maps image/jpg). */
export function normalizeContentType(contentType: string): string {
  const base = contentType.split(';')[0].trim().toLowerCase()
  return base === 'image/jpg' ? 'image/jpeg' : base
}

export function contentTypeFromFileName(fileName: string): string | null {
  const ext = /\.([A-Za-z0-9]+)$/.exec(fileName)?.[1]?.toLowerCase()
  return ext ? (EXTENSION_TYPES[ext] ?? null) : null
}

/** Storage-safe file name (same rule as the admin uploader: no path separators). */
export function sanitizeFileName(fileName: string): string {
  const cleaned = fileName.replace(/[/\\]/g, '_').replace(/[\u0000-\u001f]/g, '').trim()
  return cleaned === '' ? 'image' : cleaned
}

/** Detects the actual image type from the leading bytes. */
export function sniffImageType(data: Uint8Array): string | null {
  const b = data
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return 'image/png'
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 6 && ascii(b, 0, 6).startsWith('GIF8')) return 'image/gif'
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'image/webp'
  const head = new TextDecoder('utf-8', { fatal: false })
    .decode(b.subarray(0, Math.min(b.length, 2048)))
    .replace(/^﻿/, '')
    .trimStart()
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) {
    return 'image/svg+xml'
  }
  return null
}

function ascii(b: Uint8Array, start: number, length: number): string {
  let s = ''
  for (let i = start; i < start + length && i < b.length; i++) s += String.fromCharCode(b[i])
  return s
}

/** Intrinsic pixel size, or nulls if it cannot be determined. */
export function readImageSize(
  data: Uint8Array,
  type: string
): { width: number | null; height: number | null } {
  const none = { width: null, height: null }
  try {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    switch (type) {
      case 'image/png':
        // IHDR is always the first chunk: width/height at bytes 16..23 (big endian).
        if (data.length < 24) return none
        return { width: view.getUint32(16), height: view.getUint32(20) }
      case 'image/gif':
        if (data.length < 10) return none
        return { width: view.getUint16(6, true), height: view.getUint16(8, true) }
      case 'image/jpeg':
        return jpegSize(data, view) ?? none
      case 'image/webp':
        return webpSize(data, view) ?? none
      case 'image/svg+xml':
        return svgSize(new TextDecoder().decode(data)) ?? none
      default:
        return none
    }
  } catch {
    return none
  }
}

function jpegSize(data: Uint8Array, view: DataView) {
  let i = 2
  while (i + 9 < data.length) {
    if (data[i] !== 0xff) {
      i++
      continue
    }
    const marker = data[i + 1]
    // Standalone markers without a length field.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xff) {
      i += marker === 0xff ? 1 : 2
      continue
    }
    const length = view.getUint16(i + 2)
    // SOF0..SOF15 except DHT(C4), JPG(C8), DAC(CC) carry the frame size.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: view.getUint16(i + 5), width: view.getUint16(i + 7) }
    }
    i += 2 + length
  }
  return null
}

function webpSize(data: Uint8Array, view: DataView) {
  const chunk = ascii(data, 12, 4)
  if (chunk === 'VP8X' && data.length >= 30) {
    const w = 1 + (data[24] | (data[25] << 8) | (data[26] << 16))
    const h = 1 + (data[27] | (data[28] << 8) | (data[29] << 16))
    return { width: w, height: h }
  }
  if (chunk === 'VP8 ' && data.length >= 30) {
    return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
  }
  if (chunk === 'VP8L' && data.length >= 25) {
    const bits = view.getUint32(21, true)
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
  }
  return null
}

function svgSize(text: string) {
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0]
  if (!tag) return null
  const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1]
  const px = (v: string | undefined) => {
    const m = v ? /^\s*([0-9.]+)\s*(px)?\s*$/i.exec(v) : null
    return m ? Math.round(Number(m[1])) : null
  }
  const width = px(attr('width'))
  const height = px(attr('height'))
  if (width && height) return { width, height }
  const vb = attr('viewBox')?.trim().split(/[\s,]+/).map(Number)
  if (vb && vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0) {
    return { width: Math.round(vb[2]), height: Math.round(vb[3]) }
  }
  return null
}

/** Decodes base64 (standard or URL-safe, optional data: URL prefix). */
export function decodeBase64(input: string): Uint8Array {
  const body = input.replace(/^data:[^,]*,/, '').replace(/\s+/g, '')
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(body)) {
    throw new MediaError('invalid_data', '`data` is not valid base64.')
  }
  return new Uint8Array(Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64'))
}

/** Fetches an https image with a hard size cap. */
export async function fetchSource(sourceUrl: string): Promise<{ data: Uint8Array; contentType: string | null }> {
  let url: URL
  try {
    url = new URL(sourceUrl)
  } catch {
    throw new MediaError('invalid_source_url', `sourceUrl is not a valid URL: ${sourceUrl}`)
  }
  if (url.protocol !== 'https:') {
    throw new MediaError('invalid_source_url', 'sourceUrl must be an https:// URL.')
  }
  const res = await fetch(url, { redirect: 'follow' }).catch((err: Error) => {
    throw new MediaError('source_fetch_failed', `Could not fetch sourceUrl: ${err.message}`)
  })
  if (!res.ok) {
    throw new MediaError('source_fetch_failed', `Fetching sourceUrl returned HTTP ${res.status}.`)
  }
  const declared = Number(res.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > MAX_MEDIA_BYTES) {
    throw tooLarge(declared)
  }
  const reader = res.body?.getReader()
  if (!reader) throw new MediaError('source_fetch_failed', 'sourceUrl returned an empty body.')
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > MAX_MEDIA_BYTES) {
      await reader.cancel().catch(() => undefined)
      throw tooLarge(total)
    }
    chunks.push(value)
  }
  const data = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    data.set(c, offset)
    offset += c.length
  }
  return { data, contentType: res.headers.get('content-type') }
}

function tooLarge(bytes: number): MediaError {
  return new MediaError(
    'too_large',
    `File is too large (${(bytes / 1024 / 1024).toFixed(1)} MB). The limit is ${MAX_MEDIA_BYTES / 1024 / 1024} MB.`,
    { maxBytes: MAX_MEDIA_BYTES }
  )
}

/**
 * Validates an upload and returns the normalized content type and pixel size.
 * The declared type must be one of ALLOWED_MEDIA_TYPES and must match the bytes.
 */
export function inspectUpload(
  data: Uint8Array,
  declaredType: string | undefined,
  fileName: string
): { contentType: string; width: number | null; height: number | null } {
  if (data.length === 0) throw new MediaError('invalid_data', 'The file is empty.')
  if (data.length > MAX_MEDIA_BYTES) throw tooLarge(data.length)
  const sniffed = sniffImageType(data)
  const declared = declaredType ? normalizeContentType(declaredType) : null
  const contentType = declared ?? sniffed ?? contentTypeFromFileName(fileName)
  if (!contentType || !(ALLOWED_MEDIA_TYPES as readonly string[]).includes(contentType)) {
    throw new MediaError(
      'unsupported_type',
      `Unsupported file type "${contentType ?? 'unknown'}". Allowed: png, jpeg, webp, gif, svg.`,
      { allowed: [...ALLOWED_MEDIA_TYPES] }
    )
  }
  if (sniffed !== contentType) {
    throw new MediaError(
      'unsupported_type',
      `The file contents (${sniffed ?? 'not a recognizable image'}) do not match contentType "${contentType}".`,
      { detected: sniffed }
    )
  }
  return { contentType, ...readImageSize(data, contentType) }
}

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

/** The embeddable ImageAsset part of a media item (drops createdAt etc.). */
export function toImageAsset(item: ImageAsset): ImageAsset {
  return {
    _id: item._id,
    src: item.src,
    fileName: item.fileName,
    fileType: item.fileType,
    width: item.width ?? null,
    height: item.height ?? null,
    altText: item.altText ?? ''
  }
}

/** Normalizes a raw metadata document into a MediaItem. */
export function toMediaItem(id: string, data: Record<string, unknown>): MediaItem {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  return {
    _id: id,
    src: str(data.src),
    fileName: str(data.fileName),
    fileType: str(data.fileType),
    width: num(data.width),
    height: num(data.height),
    altText: str(data.altText),
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : null
  }
}

/** Storage object path for a media item: stored `path`, or derived from the download URL. */
export function storagePathOf(data: Record<string, unknown>): string {
  if (typeof data.path === 'string' && data.path !== '') return data.path
  const src = typeof data.src === 'string' ? data.src : ''
  const m = /\/o\/([^?]+)/.exec(src)
  if (!m) return ''
  try {
    return decodeURIComponent(m[1])
  } catch {
    return ''
  }
}

/** Firebase download URL (the same form getDownloadURL() returns). */
export function downloadUrl(options: {
  bucket: string
  path: string
  token: string
  /** Storage emulator host (e.g. 127.0.0.1:9199); omit for production. */
  emulatorHost?: string
}): string {
  const origin = options.emulatorHost
    ? `http://${options.emulatorHost}`
    : 'https://firebasestorage.googleapis.com'
  return (
    `${origin}/v0/b/${options.bucket}/o/${encodeURIComponent(options.path)}` +
    `?alt=media&token=${options.token}`
  )
}

/** Does a stored image/imageList value embed this media id? */
export function valueReferencesMedia(value: unknown, mediaId: string): boolean {
  const hit = (v: unknown) =>
    typeof v === 'object' && v !== null && (v as { _id?: unknown })._id === mediaId
  return Array.isArray(value) ? value.some(hit) : hit(value)
}

/** image / imageList field uids of a model. */
export function imageFieldsOf(model: ModelDef): FieldDef[] {
  return model.fields.filter((f) => f.type === 'image' || f.type === 'imageList')
}

// ---------------------------------------------------------------------------
// `{ mediaId }` references in content fields
// ---------------------------------------------------------------------------

function isMediaRef(v: unknown): v is { mediaId: string; altText?: unknown } {
  return (
    typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    typeof (v as { mediaId?: unknown }).mediaId === 'string'
  )
}

/**
 * Replaces `{ mediaId, altText? }` placeholders in the model's image/imageList
 * fields with full ImageAsset objects from the media library. `altText` given
 * in the placeholder overrides the library's altText for this embedding.
 * Mutates and returns `fields`. Throws MediaError('not_found') for unknown ids.
 */
export async function resolveMediaRefs(
  model: ModelDef,
  fields: Record<string, unknown>,
  getMedia: (mediaId: string) => Promise<MediaItem | null>
): Promise<Record<string, unknown>> {
  const cache = new Map<string, MediaItem | null>()
  const missing: string[] = []
  const resolveOne = async (v: unknown): Promise<unknown> => {
    if (!isMediaRef(v)) return v
    if (!cache.has(v.mediaId)) cache.set(v.mediaId, await getMedia(v.mediaId))
    const item = cache.get(v.mediaId)
    if (!item) {
      missing.push(v.mediaId)
      return v
    }
    const asset = toImageAsset(item)
    if (typeof v.altText === 'string') asset.altText = v.altText
    return asset
  }
  for (const field of imageFieldsOf(model)) {
    const value = fields[field.uid]
    if (value === undefined) continue
    if (field.type === 'image') fields[field.uid] = await resolveOne(value)
    else if (Array.isArray(value)) fields[field.uid] = await Promise.all(value.map(resolveOne))
  }
  if (missing.length > 0) {
    const ids = [...new Set(missing)]
    throw new MediaError('not_found', `mediaId not found in the media library: ${ids.join(', ')}`, {
      missingMediaIds: ids
    })
  }
  return fields
}

// ---------------------------------------------------------------------------
// Path patches for update_content (e.g. "image[0].altText")
// ---------------------------------------------------------------------------

export interface PathPatch {
  path: string
  value?: unknown
  /** "set" (default) or "remove" (delete the key / array element). */
  op?: 'set' | 'remove'
}

type Segment = string | number

export function parsePath(path: string): Segment[] {
  const segments: Segment[] = []
  const re = /([^.[\]]+)|\[(\d+)\]/g
  let consumed = ''
  let m: RegExpExecArray | null
  while ((m = re.exec(path)) !== null) {
    segments.push(m[2] !== undefined ? Number(m[2]) : m[1])
    consumed += m[0]
  }
  if (segments.length === 0 || typeof segments[0] !== 'string' || consumed !== path.replace(/\./g, '')) {
    throw new Error(`Invalid path "${path}". Use e.g. "title", "image.altText" or "gallery[0].altText".`)
  }
  for (const s of segments) {
    if (s === '__proto__' || s === 'constructor' || s === 'prototype') {
      throw new Error(`Invalid path segment "${s}" in "${path}"`)
    }
  }
  if (segments[0] === '_id' || segments[0] === '_sys') {
    throw new Error(`"${segments[0]}" cannot be patched`)
  }
  return segments
}

/** Applies path patches in order to `doc` (mutated). Intermediate containers must exist. */
export function applyPathPatches(doc: Record<string, unknown>, patches: PathPatch[]): void {
  for (const patch of patches) {
    const segments = parsePath(patch.path)
    let parent: unknown = doc
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i]
      const next = (parent as Record<string | number, unknown>)[seg]
      if (typeof next !== 'object' || next === null) {
        throw new Error(
          `Path "${patch.path}": "${segments.slice(0, i + 1).join('.')}" does not exist or is not an object/array`
        )
      }
      if (typeof segments[i + 1] === 'number' && !Array.isArray(next)) {
        throw new Error(`Path "${patch.path}": "${String(seg)}" is not an array`)
      }
      parent = next
    }
    const last = segments[segments.length - 1]
    if (patch.op === 'remove') {
      if (Array.isArray(parent) && typeof last === 'number') {
        if (last >= parent.length) throw new Error(`Path "${patch.path}": index ${last} is out of range`)
        parent.splice(last, 1)
      } else {
        delete (parent as Record<string, unknown>)[last as string]
      }
      continue
    }
    if (Array.isArray(parent)) {
      if (typeof last !== 'number') throw new Error(`Path "${patch.path}": array index expected`)
      if (last > parent.length) {
        throw new Error(`Path "${patch.path}": index ${last} is out of range (length ${parent.length})`)
      }
    }
    ;(parent as Record<string | number, unknown>)[last] = patch.value
  }
}

// ---------------------------------------------------------------------------
// Tool registration
// ---------------------------------------------------------------------------

export function mediaErrorResult(err: unknown) {
  const error = err instanceof Error ? err : new Error(String(err))
  const body: Record<string, unknown> = { error: error.message }
  if (error instanceof MediaError) {
    body.code = error.code
    Object.assign(body, error.extra)
  } else if (/owner|editor|member|permission|権限|メンバー/i.test(error.message)) {
    body.code = 'forbidden'
  }
  return {
    isError: true,
    content: [{ type: 'text' as const, text: JSON.stringify(body, null, 2) }]
  }
}

function json(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] }
}

const MEDIA_SHAPE =
  'A media object is { _id, src (public URL), fileName, fileType, width, height, ' +
  'altText, createdAt } — the same ImageAsset that image/imageList content fields ' +
  'embed (plus createdAt).'

export interface MediaToolsOptions {
  extraSchema?: ZodRawShape
  getReadStore: (args: Record<string, unknown>) => Promise<MediaReadStore>
  /** Omit to register list_media only (read-only endpoints). */
  getWriteStore?: (args: Record<string, unknown>) => Promise<MediaStore>
  /** Generates the asset id for uploads (defaults to crypto.randomUUID). */
  newAssetId?: () => string
}

export function registerMediaTools(server: McpServer, options: MediaToolsOptions): void {
  const extra = options.extraSchema ?? {}

  server.registerTool(
    'list_media',
    {
      title: 'List media library images',
      description:
        'List the images in this space\'s media library, newest first. `query` ' +
        'filters by a case-insensitive substring of fileName. Paginate with ' +
        '`limit` (default 50, max 200) and the `nextCursor` from the previous ' +
        'page. ' +
        MEDIA_SHAPE +
        ' To use one in content, pass it as-is, or pass { "mediaId": "<_id>", ' +
        '"altText"?: "..." } to create_content / update_content.',
      inputSchema: {
        ...extra,
        query: z.string().optional().describe('Case-insensitive substring of fileName'),
        limit: z.number().int().min(1).max(200).optional().describe('Page size (default 50)'),
        cursor: z.string().optional().describe('nextCursor from the previous page')
      }
    },
    async (args: Record<string, unknown>) => {
      try {
        const store = await options.getReadStore(args)
        const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
        const limit = typeof args.limit === 'number' ? args.limit : 50
        const offset = args.cursor === undefined ? 0 : Number(args.cursor)
        if (!Number.isInteger(offset) || offset < 0) {
          throw new MediaError('invalid_cursor', `Invalid cursor "${String(args.cursor)}"`)
        }
        let items = await store.listMedia()
        if (query) items = items.filter((m) => m.fileName.toLowerCase().includes(query))
        items.sort(
          (a, b) =>
            (b.createdAt ?? '').localeCompare(a.createdAt ?? '') ||
            a.fileName.localeCompare(b.fileName)
        )
        const page = items.slice(offset, offset + limit)
        const next = offset + page.length
        return json({
          total: items.length,
          items: page,
          nextCursor: next < items.length ? String(next) : null
        })
      } catch (err) {
        return mediaErrorResult(err)
      }
    }
  )

  const getWriteStore = options.getWriteStore
  if (!getWriteStore) return
  const newAssetId = options.newAssetId ?? (() => crypto.randomUUID())

  server.registerTool(
    'upload_media',
    {
      title: 'Upload an image to the media library',
      description:
        'Upload an image (png / jpeg / webp / gif / svg, max 10 MB) to the ' +
        'space\'s media library. Provide exactly one of `data` (base64) or ' +
        '`sourceUrl` (https). Requires owner/editor. Returns the new media ' +
        'object. ' +
        MEDIA_SHAPE,
      inputSchema: {
        ...extra,
        fileName: z.string().min(1).describe('File name, e.g. "hero.png"'),
        contentType: z
          .string()
          .optional()
          .describe('MIME type (image/png, image/jpeg, image/webp, image/gif, image/svg+xml). Inferred if omitted.'),
        data: z.string().optional().describe('Base64-encoded file contents (a data: URL prefix is allowed)'),
        sourceUrl: z.string().optional().describe('https URL to download the image from'),
        altText: z.string().optional().describe('Alternative text (default "")')
      }
    },
    async (args: Record<string, unknown>) => {
      try {
        const hasData = typeof args.data === 'string' && args.data !== ''
        const hasUrl = typeof args.sourceUrl === 'string' && args.sourceUrl !== ''
        if (hasData === hasUrl) {
          throw new MediaError('invalid_arguments', 'Provide exactly one of `data` or `sourceUrl`.')
        }
        const store = await getWriteStore(args)
        const fileName = sanitizeFileName(args.fileName as string)
        let bytes: Uint8Array
        let declared = args.contentType as string | undefined
        if (hasData) {
          bytes = decodeBase64(args.data as string)
        } else {
          const fetched = await fetchSource(args.sourceUrl as string)
          bytes = fetched.data
          declared = declared ?? fetched.contentType ?? undefined
        }
        const info = inspectUpload(bytes, declared, fileName)
        const item = await store.uploadMedia({
          assetId: newAssetId(),
          fileName,
          contentType: info.contentType,
          data: bytes,
          width: info.width,
          height: info.height,
          altText: typeof args.altText === 'string' ? args.altText : ''
        })
        return json(item)
      } catch (err) {
        return mediaErrorResult(err)
      }
    }
  )

  server.registerTool(
    'update_media',
    {
      title: 'Update a media library image',
      description:
        'Update the altText and/or fileName (display name only; the file URL ' +
        'does not change) of a media library image. Requires owner/editor. ' +
        'Content items embed a copy of the image, so existing contents keep ' +
        'their old values — the response lists the contents that use this ' +
        'image so you can update them with update_content if needed.',
      inputSchema: {
        ...extra,
        mediaId: z.string().describe('Media _id (see list_media)'),
        altText: z.string().optional().describe('New alternative text'),
        fileName: z.string().min(1).optional().describe('New display file name')
      }
    },
    async (args: Record<string, unknown>) => {
      try {
        const patch: { altText?: string; fileName?: string } = {}
        if (typeof args.altText === 'string') patch.altText = args.altText
        if (typeof args.fileName === 'string') patch.fileName = sanitizeFileName(args.fileName)
        if (Object.keys(patch).length === 0) {
          throw new MediaError('invalid_arguments', 'Provide `altText` and/or `fileName`.')
        }
        const store = await getWriteStore(args)
        const mediaId = args.mediaId as string
        const item = await store.updateMedia(mediaId, patch)
        if (!item) throw new MediaError('not_found', `mediaId "${mediaId}" does not exist`)
        const { scope, references } = await store.findMediaReferences(mediaId)
        return json({ ok: true, media: item, usedBy: references, usedByScope: scope })
      } catch (err) {
        return mediaErrorResult(err)
      }
    }
  )

  server.registerTool(
    'delete_media',
    {
      title: 'Delete a media library image',
      description:
        'Delete an image from the media library (the file and its metadata). ' +
        'Requires owner/editor. Refused with code "in_use" while any content ' +
        'item still embeds it (the error lists them) unless `force` is true — ' +
        'forcing leaves those contents pointing at a deleted file. Irreversible.',
      inputSchema: {
        ...extra,
        mediaId: z.string().describe('Media _id (see list_media)'),
        force: z.boolean().optional().describe('Delete even if contents still use it')
      }
    },
    async (args: Record<string, unknown>) => {
      try {
        const store = await getWriteStore(args)
        const mediaId = args.mediaId as string
        const item = await store.getMedia(mediaId)
        if (!item) throw new MediaError('not_found', `mediaId "${mediaId}" does not exist`)
        const { scope, references } = await store.findMediaReferences(mediaId)
        if (references.length > 0 && args.force !== true) {
          throw new MediaError(
            'in_use',
            `Media "${mediaId}" is used by ${references.length} content item(s). ` +
              'Remove it from those contents first, or pass force: true.',
            { usedBy: references, usedByScope: scope }
          )
        }
        await store.deleteMedia(mediaId)
        return json({ ok: true, mediaId, deleted: true, usedBy: references, usedByScope: scope })
      } catch (err) {
        return mediaErrorResult(err)
      }
    }
  )
}
