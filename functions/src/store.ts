/**
 * Admin-SDK-backed ContentStore for the token (read/write) endpoint, plus
 * space-token verification.
 *
 * The Admin SDK bypasses firestore.rules, so the write scope is enforced in
 * code: an AdminContentStore is constructed only from a verified token, and
 * every path it touches is rooted at that token's spaceId. Reads reuse
 * @bridgeuidev/cms-client (public REST) for identical depth/order semantics.
 */
import { createClient, type Client } from '@bridgeuidev/cms-client'
import {
  downloadUrl,
  imageFieldsOf,
  storagePathOf,
  toMediaItem,
  valueReferencesMedia,
  type GetContentArgs,
  type GetContentsArgs,
  type MediaItem,
  type MediaReference,
  type MediaStore,
  type MediaUploadInput,
  type ModelStore,
  type WritableContentStore
} from '@bridgeuidev/cms-mcp/core'
import { validateModelDef, type ModelDef } from '@portfolio-cms/schema'
import { createHash, randomUUID } from 'node:crypto'
import type { Firestore } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'

/** Firestore REST host/ssl for cms-client, honoring the emulator. */
export function clientTransport(): { host?: string; ssl: boolean } {
  const emulator = process.env.FIRESTORE_EMULATOR_HOST
  return emulator ? { host: emulator, ssl: false } : { ssl: true }
}

// ---------------------------------------------------------------------------
// Space tokens (spaces/{spaceId}/apiKeys/{keyId})
// ---------------------------------------------------------------------------

export interface TokenInfo {
  keyId: string
  spaceId: string
  spaceUid: string
  role: string
}

export function sha256Hex(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** Short-lived cache so warm instances don't re-query on every request, while revocation still takes effect quickly. */
const TOKEN_CACHE_TTL_MS = 60 * 1000
const tokenCache = new Map<string, { info: TokenInfo | null; expiresAt: number }>()

/**
 * Verifies a bearer token from the URL path against the sha256 hashes stored
 * in spaces/{spaceId}/apiKeys. Returns the matched space scope, or null.
 */
export async function verifyToken(db: Firestore, token: string): Promise<TokenInfo | null> {
  const hash = sha256Hex(token)
  const cached = tokenCache.get(hash)
  if (cached && Date.now() < cached.expiresAt) return cached.info

  let info: TokenInfo | null = null
  const snap = await db.collectionGroup('apiKeys').where('tokenHash', '==', hash).limit(1).get()
  if (!snap.empty) {
    const doc = snap.docs[0]
    const spaceRef = doc.ref.parent.parent
    if (spaceRef) {
      const space = await spaceRef.get()
      const spaceUid = space.get('uid')
      if (typeof spaceUid === 'string' && spaceUid !== '') {
        info = {
          keyId: doc.id,
          spaceId: spaceRef.id,
          spaceUid,
          role: String(doc.get('role') ?? '')
        }
      }
    }
  }
  tokenCache.set(hash, { info, expiresAt: Date.now() + TOKEN_CACHE_TTL_MS })
  return info
}

// ---------------------------------------------------------------------------
// Space / membership resolution (used by the OAuth-protected /mcp/user
// endpoint, whose write authorization is the logged-in user's membership)
// ---------------------------------------------------------------------------

/** spaceUids/{spaceUid} -> spaceId. Cached briefly (uid mapping never changes). */
const SPACE_CACHE_TTL_MS = 60 * 1000
const spaceIdCache = new Map<string, { spaceId: string | null; expiresAt: number }>()

export async function resolveSpaceId(db: Firestore, spaceUid: string): Promise<string> {
  const cached = spaceIdCache.get(spaceUid)
  if (cached && Date.now() < cached.expiresAt) {
    if (cached.spaceId) return cached.spaceId
    throw new Error(`Space "${spaceUid}" not found`)
  }
  const doc = await db.collection('spaceUids').doc(spaceUid).get()
  const spaceId = doc.exists ? doc.get('spaceId') : null
  const value = typeof spaceId === 'string' && spaceId !== '' ? spaceId : null
  spaceIdCache.set(spaceUid, { spaceId: value, expiresAt: Date.now() + SPACE_CACHE_TTL_MS })
  if (!value) throw new Error(`Space "${spaceUid}" not found`)
  return value
}

/** spaces/{spaceId}/members/{uid}.role, or '' if the user is not a member. Cached briefly. */
const roleCache = new Map<string, { role: string; expiresAt: number }>()

export async function getMemberRole(db: Firestore, spaceId: string, uid: string): Promise<string> {
  const key = `${spaceId}:${uid}`
  const cached = roleCache.get(key)
  if (cached && Date.now() < cached.expiresAt) return cached.role
  const doc = await db.collection('spaces').doc(spaceId).collection('members').doc(uid).get()
  const role = doc.exists ? String(doc.get('role') ?? '') : ''
  roleCache.set(key, { role, expiresAt: Date.now() + SPACE_CACHE_TTL_MS })
  return role
}

// ---------------------------------------------------------------------------
// AdminContentStore
// ---------------------------------------------------------------------------

export class AdminContentStore implements WritableContentStore, ModelStore {
  private readonly db: Firestore
  private readonly spaceId: string
  private readonly appUid: string
  private readonly client: Client
  private appIdPromise: Promise<string> | null = null
  private modelsPromise: Promise<ModelDef[]> | null = null

  constructor(options: {
    db: Firestore
    projectId: string
    spaceId: string
    spaceUid: string
    appUid: string
  }) {
    this.db = options.db
    this.spaceId = options.spaceId
    this.appUid = options.appUid
    const transport = clientTransport()
    this.client = createClient({
      projectId: options.projectId,
      spaceUid: options.spaceUid,
      appUid: options.appUid,
      host: transport.host,
      ssl: transport.ssl
    })
  }

  /** apps/{appId} resolution stays inside the token's space — never crosses it. */
  private getAppId(): Promise<string> {
    if (!this.appIdPromise) {
      this.appIdPromise = (async () => {
        const snap = await this.db
          .collection('spaces')
          .doc(this.spaceId)
          .collection('apps')
          .where('uid', '==', this.appUid)
          .limit(1)
          .get()
        if (snap.empty) {
          throw new Error(`App "${this.appUid}" not found in this token's space`)
        }
        return snap.docs[0].id
      })()
      this.appIdPromise.catch(() => {
        this.appIdPromise = null
      })
    }
    return this.appIdPromise
  }

  private async itemsCollection(modelUid: string) {
    const appId = await this.getAppId()
    return this.db
      .collection('spaces')
      .doc(this.spaceId)
      .collection('apps')
      .doc(appId)
      .collection('contents')
      .doc(modelUid)
      .collection('items')
  }

  listModels(): Promise<ModelDef[]> {
    if (!this.modelsPromise) {
      this.modelsPromise = (async () => {
        const appId = await this.getAppId()
        const snap = await this.db
          .collection('spaces')
          .doc(this.spaceId)
          .collection('apps')
          .doc(appId)
          .collection('models')
          .get()
        const models: ModelDef[] = []
        for (const doc of snap.docs) {
          const result = validateModelDef(doc.data())
          if (result.ok) models.push(result.value)
          else console.error(`[mcp] skipping invalid model "${doc.id}": ${result.errors.join(' / ')}`)
        }
        return models
      })()
      this.modelsPromise.catch(() => {
        this.modelsPromise = null
      })
    }
    return this.modelsPromise
  }

  async getModel(modelUid: string): Promise<ModelDef | null> {
    const models = await this.listModels()
    return models.find((m) => m.uid === modelUid) ?? null
  }

  getContents({ modelUid, order, depth, limit, skip }: GetContentsArgs): Promise<unknown> {
    return this.client.getContents({ modelUid, query: { order, depth, limit, skip } })
  }

  getContent({ modelUid, contentId, depth }: GetContentArgs): Promise<unknown> {
    return this.client.getContent({ modelUid, contentId, query: { depth } })
  }

  async getRawItem(modelUid: string, contentId: string): Promise<Record<string, unknown> | null> {
    const col = await this.itemsCollection(modelUid)
    const doc = await col.doc(contentId).get()
    return doc.exists ? (doc.data() as Record<string, unknown>) : null
  }

  async writeItem(
    modelUid: string,
    contentId: string,
    fields: Record<string, unknown>
  ): Promise<void> {
    const col = await this.itemsCollection(modelUid)
    await col.doc(contentId).set(fields)
  }

  async deleteItem(modelUid: string, contentId: string): Promise<void> {
    const col = await this.itemsCollection(modelUid)
    await col.doc(contentId).delete()
  }

  /** Media lookups for `{ mediaId }` expansion stay inside this space. */
  getMedia(mediaId: string): Promise<MediaItem | null> {
    return new AdminMediaStore({ db: this.db, spaceId: this.spaceId }).getMedia(mediaId)
  }

  // -------------------------------------------------------------------------
  // ModelStore (owner-only model management; see functions/src/index.ts
  // MODEL_WRITE_ROLES). The ModelStore contract takes spaceUid/appUid as
  // explicit method arguments, but this instance is already fixed to one
  // space/app via the constructor (same as every method above) — a fresh
  // AdminContentStore is constructed per tool call from those exact values,
  // so the instance's own this.spaceId/this.appUid are used instead of
  // re-resolving from the passed-in uids. This also sidesteps the token
  // endpoint (buildTokenServer), whose extraSchema has no `spaceUid` tool
  // argument since the space is already fixed by the token.
  // -------------------------------------------------------------------------

  private async modelsCollection() {
    const appId = await this.getAppId()
    return this.db.collection('spaces').doc(this.spaceId).collection('apps').doc(appId).collection('models')
  }

  /**
   * Finds a model doc by uid. Unlike `listModels`, this does NOT validate the
   * document against `validateModelDef` — update_model/delete_model must be
   * able to reach a broken model doc (to repair or remove it), and
   * create_model's uid-uniqueness check must see it too. The lenient result is
   * cast to `ModelDef`; callers that need a trustworthy shape (update_model)
   * re-validate via `validateModelDef`/`validateModelUpdate` before using it.
   */
  async findModel(
    _spaceUid: string,
    _appUid: string,
    modelUid: string
  ): Promise<{ docId: string; model: ModelDef } | null> {
    const col = await this.modelsCollection()
    const snap = await col.where('uid', '==', modelUid).limit(1).get()
    if (snap.empty) return null
    const doc = snap.docs[0]
    return { docId: doc.id, model: doc.data() as unknown as ModelDef }
  }

  async writeModel(
    _spaceUid: string,
    _appUid: string,
    docId: string | null,
    model: ModelDef
  ): Promise<void> {
    const col = await this.modelsCollection()
    const ref = docId ? col.doc(docId) : col.doc()
    await ref.set(model as unknown as Record<string, unknown>)
  }

  async deleteModel(_spaceUid: string, _appUid: string, docId: string): Promise<void> {
    const col = await this.modelsCollection()
    await col.doc(docId).delete()
  }

  async countContents(_spaceUid: string, _appUid: string, modelUid: string): Promise<number> {
    const col = await this.itemsCollection(modelUid)
    const snap = await col.count().get()
    return snap.data().count
  }
}

// ---------------------------------------------------------------------------
// AdminMediaStore — the space-level media library (spaces/{spaceId}/assets)
// ---------------------------------------------------------------------------

/**
 * Media library access rooted at one space. Same layout as the admin uploader
 * (admin/src/assets.ts): Storage object spaces/{spaceId}/assets/{assetId}/{fileName}
 * plus a metadata doc spaces/{spaceId}/assets/{assetId}. Write authorization
 * (owner/editor) is checked by the caller before this store is constructed for
 * writes — the Admin SDK bypasses storage.rules / firestore.rules.
 */
export class AdminMediaStore implements MediaStore {
  private readonly db: Firestore
  private readonly spaceId: string

  constructor(options: { db: Firestore; spaceId: string }) {
    this.db = options.db
    this.spaceId = options.spaceId
  }

  private assets() {
    return this.db.collection('spaces').doc(this.spaceId).collection('assets')
  }

  async listMedia(): Promise<MediaItem[]> {
    const snap = await this.assets().get()
    return snap.docs.map((d) => toMediaItem(d.id, d.data()))
  }

  async getMedia(mediaId: string): Promise<MediaItem | null> {
    if (!mediaId || mediaId.includes('/')) return null
    const doc = await this.assets().doc(mediaId).get()
    return doc.exists ? toMediaItem(doc.id, doc.data() ?? {}) : null
  }

  async uploadMedia(input: MediaUploadInput): Promise<MediaItem> {
    const bucket = getStorage().bucket()
    const path = `spaces/${this.spaceId}/assets/${input.assetId}/${input.fileName}`
    const token = randomUUID()
    await bucket.file(path).save(Buffer.from(input.data), {
      resumable: false,
      contentType: input.contentType,
      // Same token mechanism getDownloadURL() uses, so `src` is a normal public download URL.
      metadata: { metadata: { firebaseStorageDownloadTokens: token } }
    })
    const item: MediaItem = {
      _id: input.assetId,
      src: downloadUrl({
        bucket: bucket.name,
        path,
        token,
        emulatorHost: process.env.FIREBASE_STORAGE_EMULATOR_HOST
      }),
      fileName: input.fileName,
      fileType: input.contentType,
      width: input.width,
      height: input.height,
      altText: input.altText,
      createdAt: new Date().toISOString()
    }
    await this.assets().doc(input.assetId).set({ ...item, path })
    return item
  }

  async updateMedia(
    mediaId: string,
    patch: { altText?: string; fileName?: string }
  ): Promise<MediaItem | null> {
    const ref = this.assets().doc(mediaId)
    const doc = await ref.get()
    if (!doc.exists) return null
    await ref.update(patch)
    return toMediaItem(mediaId, { ...doc.data(), ...patch })
  }

  async deleteMedia(mediaId: string): Promise<void> {
    const ref = this.assets().doc(mediaId)
    const doc = await ref.get()
    if (!doc.exists) return
    const path = storagePathOf(doc.data() ?? {})
    if (path) {
      try {
        await getStorage().bucket().file(path).delete({ ignoreNotFound: true })
      } catch (err) {
        // Legacy assets/** objects may be undeletable; drop the metadata anyway (same as admin UI).
        console.warn(`[mcp] could not delete storage object ${path}:`, err)
      }
    }
    await ref.delete()
  }

  /** Scans every app in the space for image/imageList values embedding this id. */
  async findMediaReferences(mediaId: string): Promise<{ scope: string; references: MediaReference[] }> {
    const references: MediaReference[] = []
    const apps = await this.db.collection('spaces').doc(this.spaceId).collection('apps').get()
    for (const app of apps.docs) {
      const appUid = String(app.get('uid') ?? app.id)
      const models = await app.ref.collection('models').get()
      for (const modelDoc of models.docs) {
        const parsed = validateModelDef(modelDoc.data())
        if (!parsed.ok) continue
        const fields = imageFieldsOf(parsed.value)
        if (fields.length === 0) continue
        const items = await app.ref
          .collection('contents')
          .doc(parsed.value.uid)
          .collection('items')
          .get()
        for (const item of items.docs) {
          for (const field of fields) {
            if (valueReferencesMedia(item.get(field.uid), mediaId)) {
              references.push({ appUid, modelUid: parsed.value.uid, contentId: item.id, field: field.uid })
            }
          }
        }
      }
    }
    return { scope: 'space', references }
  }
}
