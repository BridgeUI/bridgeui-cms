/**
 * OAuth 2.1 authorization server for the remote MCP endpoint (MCP spec auth),
 * co-hosted inside the same `mcp` Cloud Function.
 *
 * It lets claude.ai's "Connect" flow log a user into their CMS account and act
 * with that user's own membership. The pieces:
 *
 *  - RFC 9728 protected-resource metadata + RFC 8414 authorization-server
 *    metadata (so claude.ai can discover the endpoints from a 401).
 *  - RFC 7591 Dynamic Client Registration (public clients, PKCE required).
 *  - `/oauth/authorize` renders a login page (Firebase Web SDK: Google popup +
 *    email/password). The page posts the resulting Firebase ID token to
 *    `/oauth/approve`, which the Admin SDK verifies and turns into an auth code.
 *  - `/oauth/token` exchanges the code (PKCE S256) for an access token +
 *    rotating refresh token. Only sha256 hashes of tokens are stored.
 *
 * Storage (root collections, Admin-SDK only — firestore.rules denies all):
 *   oauthClients/{clientId}          registered DCR clients
 *   oauthCodes/{code}                short-lived authorization codes
 *   oauthTokens/{sha256(access)}     access tokens (hash = doc id)
 *   oauthRefreshTokens/{sha256(rt)}  refresh tokens (hash = doc id, rotated)
 */
import { randomBytes, createHash } from 'node:crypto'
import type { Request } from 'firebase-functions/v2/https'
import type { Response } from 'express'
import { getAuth } from 'firebase-admin/auth'
import type { Firestore } from 'firebase-admin/firestore'
import { sha256Hex } from './store'

const REGION = 'asia-northeast1'
const ACCESS_TTL_MS = 60 * 60 * 1000 // 1 hour
const REFRESH_TTL_MS = 90 * 24 * 60 * 60 * 1000 // 90 days
const CODE_TTL_MS = 10 * 60 * 1000 // 10 minutes
const SCOPE = 'cms.readwrite'

function projectId(): string {
  const id = process.env.GCLOUD_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT
  if (!id) throw new Error('Project id not available in the runtime environment')
  return id
}

function isEmulator(): boolean {
  return process.env.FUNCTIONS_EMULATOR === 'true'
}

// ---------------------------------------------------------------------------
// Path / URL helpers (work behind Firebase Hosting rewrites and direct calls)
// ---------------------------------------------------------------------------

/**
 * Normalizes the request path to a stable form regardless of whether the
 * request arrived via Hosting (`/mcp/...`, `/oauth/...`, `/.well-known/...`)
 * or a direct function call (the `/mcp` trigger prefix is already stripped).
 */
export function mcpPath(req: Request): string {
  let p = (req.path || '/').replace(/\/+$/, '') || '/'
  if (p === '/mcp') return '/'
  if (p.startsWith('/mcp/')) p = p.slice(4) || '/'
  return p
}

/** Origin (+ emulator function prefix) that AS metadata and endpoints hang off. */
export function issuerBase(req: Request): string {
  if (isEmulator()) {
    return `http://${req.headers.host}/${projectId()}/${REGION}/mcp`
  }
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || ''
  const proto = (req.headers['x-forwarded-proto'] as string) || 'https'
  return `${proto}://${host}`
}

/** The canonical OAuth-protected MCP URL (the RFC 8707 resource identifier). */
export function resourceUrl(req: Request): string {
  const base = issuerBase(req)
  return isEmulator() ? `${base}/user` : `${base}/mcp/user`
}

/** URL of the protected-resource metadata document (for WWW-Authenticate). */
export function protectedResourceMetadataUrl(req: Request): string {
  return `${issuerBase(req)}/.well-known/oauth-protected-resource/mcp/user`
}

// ---------------------------------------------------------------------------
// Small response helpers
// ---------------------------------------------------------------------------

function sendJson(res: Response, status: number, body: unknown): void {
  res.status(status)
  res.set('Cache-Control', 'no-store')
  res.set('Content-Type', 'application/json')
  res.send(JSON.stringify(body))
}

function oauthError(res: Response, status: number, error: string, description?: string): void {
  sendJson(res, status, description ? { error, error_description: description } : { error })
}

// ---------------------------------------------------------------------------
// Discovery metadata
// ---------------------------------------------------------------------------

export function handleProtectedResourceMetadata(req: Request, res: Response): void {
  const base = issuerBase(req)
  sendJson(res, 200, {
    resource: resourceUrl(req),
    authorization_servers: [base],
    bearer_methods_supported: ['header'],
    scopes_supported: [SCOPE]
  })
}

export function handleAuthServerMetadata(req: Request, res: Response): void {
  const base = issuerBase(req)
  sendJson(res, 200, {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    scopes_supported: [SCOPE],
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none']
  })
}

// ---------------------------------------------------------------------------
// Dynamic client registration (RFC 7591) — public clients, PKCE required
// ---------------------------------------------------------------------------

/** https:// (any host) or http://localhost | http://127.0.0.1 (any port). */
function isAllowedRedirectUri(uri: string): boolean {
  let u: URL
  try {
    u = new URL(uri)
  } catch {
    return false
  }
  if (u.protocol === 'https:') return true
  if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return true
  return false
}

export async function handleRegister(db: Firestore, req: Request, res: Response): Promise<void> {
  if (req.method !== 'POST') return oauthError(res, 405, 'invalid_request', 'POST only')
  const body = (req.body ?? {}) as Record<string, unknown>
  const redirectUris = body.redirect_uris

  if (!Array.isArray(redirectUris) || redirectUris.length === 0) {
    return oauthError(res, 400, 'invalid_redirect_uri', 'redirect_uris is required')
  }
  for (const uri of redirectUris) {
    if (typeof uri !== 'string' || !isAllowedRedirectUri(uri)) {
      return oauthError(res, 400, 'invalid_redirect_uri', `Disallowed redirect_uri: ${String(uri)}`)
    }
  }

  const clientId = randomBytes(16).toString('hex')
  const now = Date.now()
  const record = {
    clientId,
    redirectUris: redirectUris as string[],
    clientName: typeof body.client_name === 'string' ? body.client_name : '',
    tokenEndpointAuthMethod: 'none',
    grantTypes: ['authorization_code', 'refresh_token'],
    responseTypes: ['code'],
    createdAt: new Date(now).toISOString()
  }
  await db.collection('oauthClients').doc(clientId).set(record)

  sendJson(res, 201, {
    client_id: clientId,
    client_id_issued_at: Math.floor(now / 1000),
    redirect_uris: record.redirectUris,
    token_endpoint_auth_method: 'none',
    grant_types: record.grantTypes,
    response_types: record.responseTypes,
    client_name: record.clientName || undefined,
    scope: SCOPE
  })
}

async function getClient(db: Firestore, clientId: string): Promise<{ redirectUris: string[] } | null> {
  if (!clientId) return null
  const doc = await db.collection('oauthClients').doc(clientId).get()
  if (!doc.exists) return null
  const uris = doc.get('redirectUris')
  return { redirectUris: Array.isArray(uris) ? (uris as string[]) : [] }
}

// ---------------------------------------------------------------------------
// Authorization endpoint — renders the login/consent page
// ---------------------------------------------------------------------------

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string
  )
}

const CMS_NAME = process.env.CMS_DISPLAY_NAME || 'BridgeUI CMS'

export async function handleAuthorize(db: Firestore, req: Request, res: Response): Promise<void> {
  const q = req.query as Record<string, string | undefined>
  const clientId = q.client_id ?? ''
  const redirectUri = q.redirect_uri ?? ''
  const responseType = q.response_type ?? ''
  const codeChallenge = q.code_challenge ?? ''
  const codeChallengeMethod = q.code_challenge_method ?? ''
  const state = q.state ?? ''
  const scope = q.scope ?? SCOPE

  const client = await getClient(db, clientId)
  // Invalid client / redirect must NOT redirect back (RFC 6749 §4.1.2.1).
  if (!client) {
    res.status(400).set('Content-Type', 'text/html; charset=utf-8')
    res.send(errorPage('Unknown client_id / 不明なクライアントです'))
    return
  }
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
    res.status(400).set('Content-Type', 'text/html; charset=utf-8')
    res.send(errorPage('redirect_uri is not registered / 登録されていない redirect_uri です'))
    return
  }
  // Other errors can be reported to the client via redirect.
  const back = (err: string) => {
    const u = new URL(redirectUri)
    u.searchParams.set('error', err)
    if (state) u.searchParams.set('state', state)
    res.redirect(302, u.toString())
  }
  if (responseType !== 'code') return back('unsupported_response_type')
  if (!codeChallenge || codeChallengeMethod !== 'S256') return back('invalid_request')

  const config = {
    clientId,
    redirectUri,
    codeChallenge,
    codeChallengeMethod,
    state,
    scope,
    approveUrl: `${issuerBase(req)}/oauth/approve`,
    firebase: {
      apiKey: process.env.CMS_WEB_API_KEY || '',
      authDomain: `${projectId()}.firebaseapp.com`,
      projectId: projectId()
    },
    authEmulatorHost: process.env.FIREBASE_AUTH_EMULATOR_HOST || ''
  }
  res.status(200).set('Content-Type', 'text/html; charset=utf-8')
  res.send(authorizePage(config))
}

function errorPage(message: string): string {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(CMS_NAME)}</title>
<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#b91c1c">
<h1 style="font-size:1.1rem">Authorization error</h1><p>${escapeHtml(message)}</p></body>`
}

function authorizePage(cfg: {
  clientId: string
  redirectUri: string
  codeChallenge: string
  codeChallengeMethod: string
  state: string
  scope: string
  approveUrl: string
  firebase: { apiKey: string; authDomain: string; projectId: string }
  authEmulatorHost: string
}): string {
  const cfgJson = JSON.stringify(cfg)
  const name = escapeHtml(CMS_NAME)
  return `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${name} — Claude</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; margin: 0;
    background: #f5f5f7; color: #1d1d1f; }
  @media (prefers-color-scheme: dark) { body { background:#0b0b0d; color:#f5f5f7; } .card{background:#18181b !important;} input{background:#0b0b0d !important;color:#f5f5f7 !important;border-color:#3f3f46 !important;} }
  .wrap { max-width: 28rem; margin: 0 auto; padding: 2.5rem 1.25rem; }
  .card { background:#fff; border-radius:16px; padding:1.75rem; box-shadow:0 1px 3px rgba(0,0,0,.08); }
  h1 { font-size:1.15rem; margin:.25rem 0 .35rem; }
  .lead { font-size:.9rem; line-height:1.55; opacity:.85; margin:0 0 1.25rem; }
  .lead .ja { display:block; }
  .lead .en { display:block; opacity:.7; margin-top:.15rem; }
  label { display:block; font-size:.8rem; font-weight:600; margin:.75rem 0 .25rem; }
  input { width:100%; padding:.6rem .7rem; border:1px solid #d1d5db; border-radius:9px; font-size:.95rem; }
  button { width:100%; border:0; border-radius:9px; padding:.7rem; font-size:.95rem; font-weight:600; cursor:pointer; margin-top:.9rem; }
  .primary { background:#4f46e5; color:#fff; }
  .google { background:#fff; color:#3c4043; border:1px solid #dadce0; }
  @media (prefers-color-scheme: dark){ .google{background:#18181b;color:#e5e7eb;border-color:#3f3f46;} }
  .sep { text-align:center; font-size:.75rem; opacity:.5; margin:1rem 0; }
  .msg { font-size:.8rem; color:#b91c1c; min-height:1.1rem; margin-top:.6rem; }
  .muted { font-size:.72rem; opacity:.55; margin-top:1rem; line-height:1.5; }
  button:disabled { opacity:.6; cursor:default; }
</style>
<div class="wrap"><div class="card">
  <h1>${name}</h1>
  <p class="lead">
    <span class="ja"><strong>Claude</strong> がこの CMS へのアクセスを求めています。承認すると、あなたの権限（owner / editor）でコンテンツを読み書きできます。</span>
    <span class="en"><strong>Claude</strong> wants to access this CMS. If you approve, it can read and write content with your permissions (owner / editor).</span>
  </p>
  <button id="google" class="google">Google で続行 / Continue with Google</button>
  <div class="sep">— または / or —</div>
  <label for="email">メール / Email</label>
  <input id="email" type="email" autocomplete="username" placeholder="you@example.com">
  <label for="password">パスワード / Password</label>
  <input id="password" type="password" autocomplete="current-password">
  <button id="approve" class="primary">ログインして承認 / Sign in &amp; approve</button>
  <div id="msg" class="msg"></div>
  <p class="muted">承認するとログイン用の ID トークンがこの CMS のサーバーへ送られ、認可コードが Claude に返されます。トークン自体は Claude には渡りません。<br>Signing in sends a Firebase ID token to this CMS server, which returns an authorization code to Claude. Your credentials are never shared with Claude.</p>
</div></div>

<script src="https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js"></script>
<script src="https://www.gstatic.com/firebasejs/10.12.2/firebase-auth-compat.js"></script>
<script>
  const CFG = ${cfgJson};
  firebase.initializeApp(CFG.firebase);
  const auth = firebase.auth();
  if (CFG.authEmulatorHost) {
    auth.useEmulator('http://' + CFG.authEmulatorHost, { disableWarnings: true });
  }
  const msg = document.getElementById('msg');
  const approveBtn = document.getElementById('approve');
  const googleBtn = document.getElementById('google');

  async function approve(user) {
    msg.textContent = '';
    const idToken = await user.getIdToken();
    const resp = await fetch(CFG.approveUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id_token: idToken,
        client_id: CFG.clientId,
        redirect_uri: CFG.redirectUri,
        code_challenge: CFG.codeChallenge,
        code_challenge_method: CFG.codeChallengeMethod,
        state: CFG.state,
        scope: CFG.scope
      })
    });
    const data = await resp.json();
    if (!resp.ok || !data.redirect) {
      throw new Error(data.error_description || data.error || 'approval failed');
    }
    window.location.href = data.redirect;
  }

  function fail(e) {
    msg.textContent = (e && e.message) ? e.message : String(e);
    approveBtn.disabled = false; googleBtn.disabled = false;
  }

  approveBtn.addEventListener('click', async () => {
    approveBtn.disabled = true; googleBtn.disabled = true;
    try {
      const email = document.getElementById('email').value.trim();
      const password = document.getElementById('password').value;
      const cred = await auth.signInWithEmailAndPassword(email, password);
      await approve(cred.user);
    } catch (e) { fail(e); }
  });

  googleBtn.addEventListener('click', async () => {
    approveBtn.disabled = true; googleBtn.disabled = true;
    try {
      const provider = new firebase.auth.GoogleAuthProvider();
      const cred = await auth.signInWithPopup(provider);
      await approve(cred.user);
    } catch (e) { fail(e); }
  });
</script>`
}

// ---------------------------------------------------------------------------
// Approve — verify the Firebase ID token, mint an authorization code
// ---------------------------------------------------------------------------

export async function handleApprove(db: Firestore, req: Request, res: Response): Promise<void> {
  if (req.method !== 'POST') return oauthError(res, 405, 'invalid_request', 'POST only')
  const body = (req.body ?? {}) as Record<string, unknown>
  const idToken = String(body.id_token ?? '')
  const clientId = String(body.client_id ?? '')
  const redirectUri = String(body.redirect_uri ?? '')
  const codeChallenge = String(body.code_challenge ?? '')
  const codeChallengeMethod = String(body.code_challenge_method ?? '')
  const state = body.state != null ? String(body.state) : ''
  const scope = String(body.scope ?? SCOPE)

  const client = await getClient(db, clientId)
  if (!client) return oauthError(res, 400, 'invalid_client')
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
    return oauthError(res, 400, 'invalid_request', 'redirect_uri mismatch')
  }
  if (!codeChallenge || codeChallengeMethod !== 'S256') {
    return oauthError(res, 400, 'invalid_request', 'PKCE S256 required')
  }
  if (!idToken) return oauthError(res, 401, 'access_denied', 'Missing id_token')

  let uid: string
  try {
    const decoded = await getAuth().verifyIdToken(idToken)
    uid = decoded.uid
  } catch {
    return oauthError(res, 401, 'access_denied', 'Invalid id_token')
  }

  const code = randomBytes(32).toString('base64url')
  await db.collection('oauthCodes').doc(code).set({
    clientId,
    redirectUri,
    codeChallenge,
    codeChallengeMethod,
    uid,
    scope,
    used: false,
    expiresAt: Date.now() + CODE_TTL_MS,
    createdAt: new Date().toISOString()
  })

  const u = new URL(redirectUri)
  u.searchParams.set('code', code)
  if (state) u.searchParams.set('state', state)
  sendJson(res, 200, { redirect: u.toString() })
}

// ---------------------------------------------------------------------------
// Token endpoint — authorization_code (PKCE) + refresh_token (rotation)
// ---------------------------------------------------------------------------

function verifyPkce(codeVerifier: string, codeChallenge: string): boolean {
  if (!codeVerifier) return false
  const computed = createHash('sha256').update(codeVerifier).digest('base64url')
  return computed === codeChallenge
}

async function issueTokens(
  db: Firestore,
  uid: string,
  clientId: string,
  scope: string
): Promise<{ access_token: string; refresh_token: string; expires_in: number; scope: string }> {
  const accessToken = randomBytes(32).toString('base64url')
  const refreshToken = randomBytes(32).toString('base64url')
  const now = Date.now()
  await db.collection('oauthTokens').doc(sha256Hex(accessToken)).set({
    uid,
    clientId,
    scope,
    expiresAt: now + ACCESS_TTL_MS,
    createdAt: new Date(now).toISOString()
  })
  await db.collection('oauthRefreshTokens').doc(sha256Hex(refreshToken)).set({
    uid,
    clientId,
    scope,
    expiresAt: now + REFRESH_TTL_MS,
    createdAt: new Date(now).toISOString()
  })
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: Math.floor(ACCESS_TTL_MS / 1000),
    scope
  }
}

export async function handleToken(db: Firestore, req: Request, res: Response): Promise<void> {
  if (req.method !== 'POST') return oauthError(res, 405, 'invalid_request', 'POST only')
  const body = (req.body ?? {}) as Record<string, unknown>
  const grantType = String(body.grant_type ?? '')

  if (grantType === 'authorization_code') {
    const code = String(body.code ?? '')
    const codeVerifier = String(body.code_verifier ?? '')
    const redirectUri = String(body.redirect_uri ?? '')
    const clientId = String(body.client_id ?? '')

    if (!code) return oauthError(res, 400, 'invalid_request', 'Missing code')
    const ref = db.collection('oauthCodes').doc(code)
    const snap = await ref.get()
    if (!snap.exists) return oauthError(res, 400, 'invalid_grant', 'Unknown code')
    const c = snap.data() as Record<string, unknown>

    // One-time: consumed or expired codes are rejected (and cleaned up).
    if (c.used === true || (typeof c.expiresAt === 'number' && Date.now() > c.expiresAt)) {
      await ref.delete().catch(() => {})
      return oauthError(res, 400, 'invalid_grant', 'Code expired or already used')
    }
    if (clientId && c.clientId !== clientId) {
      return oauthError(res, 400, 'invalid_grant', 'client_id mismatch')
    }
    if (redirectUri && c.redirectUri !== redirectUri) {
      return oauthError(res, 400, 'invalid_grant', 'redirect_uri mismatch')
    }
    if (!verifyPkce(codeVerifier, String(c.codeChallenge ?? ''))) {
      return oauthError(res, 400, 'invalid_grant', 'PKCE verification failed')
    }

    // Consume the code atomically (delete = single-use).
    await ref.delete()
    const tokens = await issueTokens(db, String(c.uid), String(c.clientId), String(c.scope ?? SCOPE))
    return sendJson(res, 200, { token_type: 'Bearer', ...tokens })
  }

  if (grantType === 'refresh_token') {
    const refreshToken = String(body.refresh_token ?? '')
    const clientId = String(body.client_id ?? '')
    if (!refreshToken) return oauthError(res, 400, 'invalid_request', 'Missing refresh_token')

    const ref = db.collection('oauthRefreshTokens').doc(sha256Hex(refreshToken))
    const snap = await ref.get()
    if (!snap.exists) return oauthError(res, 400, 'invalid_grant', 'Unknown refresh_token')
    const r = snap.data() as Record<string, unknown>
    if (typeof r.expiresAt === 'number' && Date.now() > r.expiresAt) {
      await ref.delete().catch(() => {})
      return oauthError(res, 400, 'invalid_grant', 'refresh_token expired')
    }
    if (clientId && r.clientId !== clientId) {
      return oauthError(res, 400, 'invalid_grant', 'client_id mismatch')
    }

    // Rotation: the presented refresh token is invalidated before a new one is
    // issued, so replaying the old one hits the "Unknown refresh_token" path.
    await ref.delete()
    const tokens = await issueTokens(db, String(r.uid), String(r.clientId), String(r.scope ?? SCOPE))
    return sendJson(res, 200, { token_type: 'Bearer', ...tokens })
  }

  return oauthError(res, 400, 'unsupported_grant_type')
}

// ---------------------------------------------------------------------------
// Bearer verification (for POST /mcp/user)
// ---------------------------------------------------------------------------

const bearerCache = new Map<string, { uid: string | null; expiresAt: number }>()
const BEARER_CACHE_TTL_MS = 60 * 1000

/** Returns the uid for a valid, unexpired access token, else null. */
export async function verifyBearer(db: Firestore, authorization: string | undefined): Promise<string | null> {
  if (!authorization) return null
  const m = authorization.match(/^Bearer\s+(.+)$/i)
  if (!m) return null
  const token = m[1].trim()
  const hash = sha256Hex(token)

  const cached = bearerCache.get(hash)
  if (cached && Date.now() < cached.expiresAt) return cached.uid

  let uid: string | null = null
  const doc = await db.collection('oauthTokens').doc(hash).get()
  if (doc.exists) {
    const expiresAt = doc.get('expiresAt')
    if (typeof expiresAt === 'number' && Date.now() > expiresAt) {
      await doc.ref.delete().catch(() => {})
    } else {
      const u = doc.get('uid')
      if (typeof u === 'string' && u !== '') uid = u
    }
  }
  bearerCache.set(hash, { uid, expiresAt: Date.now() + BEARER_CACHE_TTL_MS })
  return uid
}

/** 401 with the RFC 9728 WWW-Authenticate pointer that starts the OAuth flow. */
export function sendUnauthorized(req: Request, res: Response): void {
  res.set(
    'WWW-Authenticate',
    `Bearer resource_metadata="${protectedResourceMetadataUrl(req)}"`
  )
  sendJson(res, 401, {
    jsonrpc: '2.0',
    error: { code: -32001, message: 'Authentication required' },
    id: null
  })
}
