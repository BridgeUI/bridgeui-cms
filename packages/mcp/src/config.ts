/**
 * Configuration for the CMS MCP server, read entirely from environment
 * variables (MCP stdio servers are launched by the host with an `env` block).
 *
 * Required (read tools):
 *   CMS_PROJECT_ID   Firebase project id
 *   CMS_SPACE_UID    space uid (e.g. "yuji")
 *   CMS_APP_UID      app uid within the space (e.g. "profile")
 *
 * Optional (emulator / transport):
 *   CMS_HOST         Firestore REST host (e.g. "127.0.0.1:8080" for the emulator)
 *   CMS_SSL          "false" to use http (the local emulator). Defaults to https
 *
 * Optional (write tools — only registered when all three are present):
 *   CMS_API_KEY      Firebase Web API key (for Identity Toolkit sign-in)
 *   CMS_AUTH_EMAIL   email of a member account (owner/editor recommended)
 *   CMS_AUTH_PASSWORD  that account's password
 *   CMS_AUTH_HOST    Firebase Auth emulator host (e.g. "127.0.0.1:9099").
 *                    When set, Identity Toolkit / Secure Token calls are routed
 *                    to the emulator instead of googleapis.com
 *
 * Optional (media uploads):
 *   CMS_STORAGE_BUCKET  Storage bucket (default "<CMS_PROJECT_ID>.firebasestorage.app")
 *   CMS_STORAGE_HOST    Storage emulator host (e.g. "127.0.0.1:9199")
 */

export interface WriteConfig {
  apiKey: string
  email: string
  password: string
  /** Firebase Auth emulator host, if targeting the emulator. */
  authHost?: string
}

export interface Config {
  projectId: string
  spaceUid: string
  appUid: string
  /** Firestore REST host. Defaults to firestore.googleapis.com. */
  host?: string
  /** Use https. Defaults to true; set false for the local emulator. */
  ssl: boolean
  /** Present only when the three write env vars are all set. */
  write?: WriteConfig
  /** Storage bucket for media uploads. Defaults to `<projectId>.firebasestorage.app`. */
  storageBucket?: string
  /** Storage emulator host, if targeting the emulator. */
  storageHost?: string
}

function required(name: string): string {
  const value = process.env[name]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(
      `Missing required environment variable ${name}. ` +
        'Set CMS_PROJECT_ID, CMS_SPACE_UID and CMS_APP_UID (see the package README).'
    )
  }
  return value.trim()
}

function optional(name: string): string | undefined {
  const value = process.env[name]
  if (typeof value !== 'string' || value.trim() === '') return undefined
  return value.trim()
}

/** Reads and validates configuration from `process.env`. Throws on missing required vars. */
export function loadConfig(): Config {
  const projectId = required('CMS_PROJECT_ID')
  const spaceUid = required('CMS_SPACE_UID')
  const appUid = required('CMS_APP_UID')

  const host = optional('CMS_HOST')
  const ssl = optional('CMS_SSL') !== 'false'

  // Write tools are opt-in: registered only when the full credential set is
  // present. A partial set is a configuration error worth surfacing.
  const apiKey = optional('CMS_API_KEY')
  const email = optional('CMS_AUTH_EMAIL')
  const password = optional('CMS_AUTH_PASSWORD')
  const authHost = optional('CMS_AUTH_HOST')

  const anyWrite = Boolean(apiKey || email || password)
  const allWrite = Boolean(apiKey && email && password)
  if (anyWrite && !allWrite) {
    throw new Error(
      'Incomplete write configuration: set all of CMS_API_KEY, CMS_AUTH_EMAIL ' +
        'and CMS_AUTH_PASSWORD to enable the write tools, or none to run read-only.'
    )
  }

  return {
    projectId,
    spaceUid,
    appUid,
    host,
    ssl,
    write: allWrite ? { apiKey: apiKey!, email: email!, password: password!, authHost } : undefined,
    storageBucket: optional('CMS_STORAGE_BUCKET'),
    storageHost: optional('CMS_STORAGE_HOST')
  }
}
