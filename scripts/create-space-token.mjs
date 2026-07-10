#!/usr/bin/env node
/**
 * Space API-token management for the remote MCP endpoint (functions/).
 *
 * Tokens authorize read/write access to ONE space through
 * `POST /mcp/t/{token}`. Only the sha256 hash is stored
 * (spaces/{spaceId}/apiKeys/{keyId} = { tokenHash, role, label, createdAt });
 * the plaintext token is printed ONCE by this script and cannot be recovered
 * — treat the printed connector URL as a secret.
 *
 * Usage:
 *   node create-space-token.mjs --space-uid <uid> [--role editor] [--label <s>]
 *   node create-space-token.mjs --space-uid <uid> --list
 *   node create-space-token.mjs --space-uid <uid> --revoke <keyId>
 *
 * Target selection follows the other scripts:
 *  - Emulator: set FIRESTORE_EMULATOR_HOST; no credentials needed.
 *  - Production: GOOGLE_APPLICATION_CREDENTIALS or gcloud ADC.
 * Env: FIREBASE_PROJECT_ID (default: the .firebaserc default project).
 */

import { createHash, randomBytes } from 'node:crypto'
import { parseArgs } from 'node:util'
import admin from 'firebase-admin'
import { defaultProjectId } from './lib/paths.mjs'

const FUNCTIONS_REGION = 'asia-northeast1'

function parseCli() {
  const { values } = parseArgs({
    options: {
      'space-uid': { type: 'string' },
      role: { type: 'string', default: 'editor' },
      label: { type: 'string', default: '' },
      list: { type: 'boolean', default: false },
      revoke: { type: 'string' },
      help: { type: 'boolean', short: 'h' }
    }
  })

  if (values.help) {
    console.log(`Usage: node create-space-token.mjs --space-uid <uid> [--role editor|owner] [--label <s>]
       node create-space-token.mjs --space-uid <uid> --list
       node create-space-token.mjs --space-uid <uid> --revoke <keyId>

Creates (default), lists, or revokes API tokens for the remote MCP endpoint.
The plaintext token is printed once on creation and never stored.`)
    process.exit(0)
  }

  if (!values['space-uid']) throw new Error('Pass --space-uid <uid>.')
  if (!['editor', 'owner'].includes(values.role)) {
    throw new Error(`--role must be "editor" or "owner" (got "${values.role}"). "editor" is recommended (least privilege).`)
  }
  return values
}

function initFirebase() {
  const projectId = process.env.FIREBASE_PROJECT_ID || defaultProjectId()
  if (!projectId) throw new Error('Set FIREBASE_PROJECT_ID or configure .firebaserc (firebase use <project>)')
  const usingEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST)
  const options = { projectId }
  if (!usingEmulator) options.credential = admin.credential.applicationDefault()
  admin.initializeApp(options)
  return { projectId, usingEmulator, db: admin.firestore() }
}

async function resolveSpaceId(db, spaceUid) {
  const doc = await db.collection('spaceUids').doc(spaceUid).get()
  if (!doc.exists) throw new Error(`Space "${spaceUid}" not found (no spaceUids/${spaceUid} document)`)
  const spaceId = doc.data().spaceId
  if (typeof spaceId !== 'string' || spaceId === '') {
    throw new Error(`spaceUids/${spaceUid} has no valid "spaceId" field`)
  }
  return spaceId
}

async function main() {
  const cli = parseCli()
  const { projectId, usingEmulator, db } = initFirebase()
  const spaceUid = cli['space-uid']

  console.log(`Project: ${projectId} (${usingEmulator ? 'EMULATOR' : 'PRODUCTION'})`)
  const spaceId = await resolveSpaceId(db, spaceUid)
  const keysCol = db.collection('spaces').doc(spaceId).collection('apiKeys')

  if (cli.list) {
    const snap = await keysCol.get()
    if (snap.empty) {
      console.log(`No API tokens for space "${spaceUid}".`)
      return
    }
    console.log(`API tokens for space "${spaceUid}" (${snap.size}):`)
    for (const doc of snap.docs) {
      const d = doc.data()
      console.log(`  ${doc.id}  role=${d.role}  label=${JSON.stringify(d.label ?? '')}  createdAt=${d.createdAt ?? '-'}`)
    }
    return
  }

  if (cli.revoke) {
    const ref = keysCol.doc(cli.revoke)
    const doc = await ref.get()
    if (!doc.exists) throw new Error(`No API token "${cli.revoke}" in space "${spaceUid}" (use --list).`)
    await ref.delete()
    console.log(`Revoked token ${cli.revoke} (label=${JSON.stringify(doc.data().label ?? '')}).`)
    console.log('Note: the Functions instance caches verifications for up to 60s.')
    return
  }

  // Create: 32 random bytes, URL-safe (the token travels in a URL path).
  const token = randomBytes(32).toString('base64url')
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const ref = keysCol.doc()
  await ref.set({
    tokenHash,
    role: cli.role,
    label: cli.label,
    createdAt: new Date().toISOString()
  })

  // Served under the Hosting domain (firebase.json rewrites /mcp/** -> the mcp
  // function). This is the same path structure OAuth uses; space tokens are the
  // headless/automation alternative that needs no login.
  const prodUrl = `https://${projectId}.web.app/mcp/t/${token}`
  const emuUrl = `http://127.0.0.1:5001/${projectId}/${FUNCTIONS_REGION}/mcp/t/${token}`

  console.log(`
Created API token for space "${spaceUid}" (keyId: ${ref.id}, role: ${cli.role}).

The plaintext token is shown ONCE and cannot be recovered (only its hash is
stored). The connector URL below embeds the token — TREAT IT AS A SECRET.

  Token:          ${token}
  Connector URL:  ${usingEmulator ? emuUrl : prodUrl}

claude.ai: Settings > Connectors > Add custom connector > paste the URL above.
Revoke with: node create-space-token.mjs --space-uid ${spaceUid} --revoke ${ref.id}`)
}

main().catch((err) => {
  console.error('\nFailed:', err.message ?? err)
  process.exitCode = 1
})
