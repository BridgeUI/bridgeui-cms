#!/usr/bin/env node
/**
 * Provision a Firebase project for a self-hosted instance of this CMS
 * (infrastructure as code -- docs/SETUP.md).
 *
 * What it does, in order (each step is idempotent / safe to re-run):
 *  1. (--create) create the Firebase project
 *  2. enable the required Google Cloud APIs
 *  3. create the Firestore database (Native mode)
 *  4. provision the default Cloud Storage bucket ({project}.firebasestorage.app)
 *  5. initialize Firebase Auth and enable email/password sign-in
 *     (Google sign-in is a 1-click manual step -- the script prints the URL)
 *  6. register a Web app and write its config to admin/.env.production
 *  7. point .firebaserc at the project (firebase use)
 *  8. build and deploy: Firestore rules+indexes, Storage rules, Hosting
 *
 * Prerequisites:
 *  - firebase CLI logged in:  npx firebase login
 *  - gcloud CLI logged in:    gcloud auth login
 *  - A billing account on the Google Cloud org/account. New projects need
 *    the Blaze plan for the Storage bucket; if your account has a default
 *    billing account it is attached automatically at project creation,
 *    otherwise link one at https://console.cloud.google.com/billing
 *
 * Usage:
 *   node scripts/setup-firebase.mjs --project <id> --create [--location asia-northeast1]
 *   node scripts/setup-firebase.mjs --project <existing-id>          # existing project
 *
 * Flags:
 *   --project <id>     Firebase/GCP project id (required, globally unique)
 *   --create           create the project first (omit to use an existing one)
 *   --location <loc>   Firestore/Storage location (default: asia-northeast1)
 *   --display-name <n> project display name (default: same as --project)
 *   --skip-deploy      provision only; skip build + firebase deploy
 *   --dry-run          print the plan without executing anything
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { REPO_DIR } from './lib/paths.mjs'

const run = promisify(execFile)

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const { values: cli } = parseArgs({
  options: {
    project: { type: 'string' },
    create: { type: 'boolean', default: false },
    location: { type: 'string', default: 'asia-northeast1' },
    'display-name': { type: 'string' },
    'skip-deploy': { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h' }
  }
})

if (cli.help || !cli.project) {
  console.log(`Usage: node scripts/setup-firebase.mjs --project <id> [--create]
                [--location asia-northeast1] [--display-name <name>]
                [--skip-deploy] [--dry-run]`)
  process.exit(cli.help ? 0 : 1)
}

const PROJECT = cli.project
const LOCATION = cli.location
const DRY = cli['dry-run']

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function step(title) {
  console.log(`\n=== ${title} ===`)
}

async function firebase(args, opts = {}) {
  if (DRY) {
    console.log(`  [dry-run] npx firebase ${args.join(' ')}`)
    return { stdout: '' }
  }
  return run('npx', ['--yes', 'firebase', ...args], {
    cwd: REPO_DIR,
    maxBuffer: 10 * 1024 * 1024,
    ...opts
  })
}

async function gcloud(args) {
  if (DRY) {
    console.log(`  [dry-run] gcloud ${args.join(' ')}`)
    return { stdout: '' }
  }
  return run('gcloud', args, { maxBuffer: 10 * 1024 * 1024 })
}

async function gcloudToken() {
  const { stdout } = await run('gcloud', ['auth', 'print-access-token'])
  return stdout.trim()
}

/** Authenticated Google REST call using the gcloud CLI session. */
async function gapi(method, url, body) {
  if (DRY) {
    console.log(`  [dry-run] ${method} ${url}`)
    return {}
  }
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${await gcloudToken()}`,
      'Content-Type': 'application/json',
      'x-goog-user-project': PROJECT
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const json = await res.json().catch(() => ({}))
  return { status: res.status, json }
}

async function retry(label, fn, { tries = 6, delayMs = 20000 } = {}) {
  for (let i = 1; i <= tries; i++) {
    try {
      return await fn()
    } catch (err) {
      if (i === tries) throw err
      console.log(`  ${label}: not ready yet (attempt ${i}/${tries}), retrying in ${delayMs / 1000}s ...`)
      await new Promise((r) => setTimeout(r, delayMs))
    }
  }
}

// ---------------------------------------------------------------------------
// steps
// ---------------------------------------------------------------------------

async function preflight() {
  step('0. Preflight')
  if (DRY) return
  try {
    const { stdout } = await run('npx', ['--yes', 'firebase', 'login:list'], { cwd: REPO_DIR })
    if (!/Logged in as/.test(stdout)) throw new Error('not logged in')
    console.log(`  firebase CLI: ${stdout.match(/Logged in as .*/)?.[0]}`)
  } catch {
    throw new Error('firebase CLI is not logged in. Run: npx firebase login')
  }
  try {
    const { stdout } = await run('gcloud', ['config', 'get-value', 'account'])
    if (!stdout.trim()) throw new Error('no account')
    console.log(`  gcloud CLI: ${stdout.trim()}`)
  } catch {
    throw new Error('gcloud CLI is not logged in. Run: gcloud auth login')
  }
}

async function createProject() {
  if (!cli.create) return
  step(`1. Create project ${PROJECT}`)
  try {
    await firebase(['projects:create', PROJECT, '--display-name', cli['display-name'] ?? PROJECT])
    console.log('  created.')
  } catch (err) {
    if (/already exists|Requested entity already exists/i.test(String(err.stderr ?? err.message))) {
      console.log('  already exists -- continuing.')
    } else {
      throw err
    }
  }
}

async function enableApis() {
  step('2. Enable required APIs')
  await gcloud([
    'services', 'enable',
    'firestore.googleapis.com',
    'firebaserules.googleapis.com',
    'firebasehosting.googleapis.com',
    'identitytoolkit.googleapis.com',
    'firebasestorage.googleapis.com',
    'storage.googleapis.com',
    '--project', PROJECT
  ])
  console.log('  enabled (propagation may take a minute).')
}

async function createFirestore() {
  step(`3. Create Firestore database (${LOCATION})`)
  if (DRY) return console.log('  [dry-run] firestore:databases:create')
  const exists = await gapi('GET', `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)`)
  if (exists.status === 200) return console.log('  already exists -- skipping.')
  await retry('firestore API', async () => {
    const { stderr } = await run(
      'npx', ['--yes', 'firebase', 'firestore:databases:create', '(default)', '--location', LOCATION, '--project', PROJECT],
      { cwd: REPO_DIR }
    ).catch((e) => { throw new Error(e.stderr || e.message) })
    void stderr
  })
  console.log('  created.')
}

async function createBucket() {
  step(`4. Provision default Storage bucket (${LOCATION})`)
  const r = await gapi(
    'POST',
    `https://firebasestorage.googleapis.com/v1beta/projects/${PROJECT}/defaultBucket`,
    { location: LOCATION }
  )
  if (DRY) return
  if (r.status === 200) {
    console.log(`  created: ${r.json.bucket?.name?.split('/').pop()}`)
  } else if (r.status === 409 || /already exists/i.test(JSON.stringify(r.json))) {
    console.log('  already exists -- skipping.')
  } else if (r.status === 403 || r.status === 400) {
    throw new Error(
      `Could not create the default bucket (HTTP ${r.status}). New projects need the Blaze plan: ` +
        `link a billing account at https://console.firebase.google.com/project/${PROJECT}/usage/details and re-run.\n` +
        JSON.stringify(r.json)
    )
  } else {
    throw new Error(`defaultBucket: HTTP ${r.status} ${JSON.stringify(r.json)}`)
  }
}

async function setupAuth() {
  step('5. Initialize Auth + enable email/password')
  const init = await gapi(
    'POST',
    `https://identitytoolkit.googleapis.com/v2/projects/${PROJECT}/identityPlatform:initializeAuth`,
    {}
  )
  if (!DRY && init.status >= 400 && !/ALREADY|DUPLICATE/i.test(JSON.stringify(init.json))) {
    // initializeAuth on an already-initialized project returns an error -- fine.
    console.log(`  initializeAuth: HTTP ${init.status} (already initialized is OK)`)
  }
  const patch = await gapi(
    'PATCH',
    `https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/config?updateMask=signIn.email`,
    { signIn: { email: { enabled: true, passwordRequired: true } } }
  )
  if (!DRY && patch.status !== 200) {
    throw new Error(`enable email/password: HTTP ${patch.status} ${JSON.stringify(patch.json)}`)
  }
  console.log('  email/password: enabled.')
  console.log(
    '  Google sign-in (optional, 1 click): ' +
      `https://console.firebase.google.com/project/${PROJECT}/authentication/providers`
  )
}

async function createWebApp() {
  step('6. Register web app + write admin/.env.production')
  if (DRY) return console.log('  [dry-run] apps:create WEB + apps:sdkconfig -> admin/.env.production')
  let appId
  const list = await firebase(['apps:list', 'WEB', '--project', PROJECT, '--json'])
  try {
    const parsed = JSON.parse(list.stdout)
    appId = parsed.result?.find((a) => a.displayName === 'cms-admin')?.appId
  } catch { /* fall through to create */ }
  if (appId) {
    console.log(`  web app already registered (${appId}).`)
  } else {
    const created = await firebase(['apps:create', 'WEB', 'cms-admin', '--project', PROJECT])
    appId = created.stdout.match(/App ID: (\S+)/)?.[1]
    if (!appId) throw new Error(`could not parse app id from apps:create output:\n${created.stdout}`)
    console.log(`  registered web app ${appId}.`)
  }
  const cfgOut = await firebase(['apps:sdkconfig', 'WEB', appId, '--project', PROJECT])
  const jsonStart = cfgOut.stdout.indexOf('{')
  const cfg = JSON.parse(cfgOut.stdout.slice(jsonStart, cfgOut.stdout.lastIndexOf('}') + 1))
  const env = `# Generated by scripts/setup-firebase.mjs -- production Firebase config.
# The web apiKey is a public identifier, not a secret.

VITE_FIREBASE_API_KEY=${cfg.apiKey}
VITE_FIREBASE_AUTH_DOMAIN=${cfg.authDomain}
VITE_FIREBASE_PROJECT_ID=${cfg.projectId}
VITE_FIREBASE_STORAGE_BUCKET=${cfg.storageBucket}
VITE_FIREBASE_APP_ID=${cfg.appId}

VITE_USE_EMULATORS=false
`
  await fs.writeFile(path.join(REPO_DIR, 'admin', '.env.production'), env, 'utf8')
  console.log('  wrote admin/.env.production.')
}

async function useProject() {
  step('7. Point .firebaserc at the project')
  await firebase(['use', PROJECT])
  console.log(`  firebase use ${PROJECT}`)
}

async function deploy() {
  if (cli['skip-deploy']) return console.log('\n(--skip-deploy: skipping build + deploy)')
  step('8. Build + deploy (firestore, storage, hosting)')
  if (DRY) return console.log('  [dry-run] npm run build && firebase deploy --only firestore,storage,hosting')
  await run('npm', ['run', 'build'], { cwd: REPO_DIR, maxBuffer: 10 * 1024 * 1024 })
  console.log('  build OK.')
  await firebase(['deploy', '--only', 'firestore,storage,hosting', '--project', PROJECT])
  console.log('  deploy OK.')
}

// ---------------------------------------------------------------------------

async function main() {
  console.log(`Provisioning "${PROJECT}" (location: ${LOCATION})${DRY ? ' [DRY RUN]' : ''}`)
  await preflight()
  await createProject()
  await enableApis()
  await createFirestore()
  await createBucket()
  await setupAuth()
  await createWebApp()
  await useProject()
  await deploy()

  console.log(`
=== Done ===
Admin UI:        https://${PROJECT}.web.app
Firebase console: https://console.firebase.google.com/project/${PROJECT}/overview

Next steps:
 1. Open the admin UI and sign up (email/password) -- the first user
    creates a space and becomes its owner.
 2. (optional) Enable Google sign-in in the Firebase console (1 click).
 3. Build content models in the model builder, or migrate from Newt:
    see docs/newt-migration.md.`)
}

main().catch((err) => {
  console.error(`\nERROR: ${err.message}`)
  process.exit(1)
})
