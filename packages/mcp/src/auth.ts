/**
 * Firebase Auth (email/password) ID-token management for the write tools.
 *
 * Signs in once via Identity Toolkit `accounts:signInWithPassword`, then keeps
 * the ID token fresh with the Secure Token `token` endpoint (refresh grant),
 * renewing ~5 minutes before expiry. When `authHost` is set (emulator), both
 * endpoints are routed through the Firebase Auth emulator.
 */
import type { WriteConfig } from './config'

/** Renew this long before the token's stated expiry to avoid edge-of-expiry writes. */
const REFRESH_SKEW_MS = 5 * 60 * 1000

interface SignInResponse {
  idToken: string
  refreshToken: string
  expiresIn: string
}

interface RefreshResponse {
  id_token: string
  refresh_token: string
  expires_in: string
}

export class AuthManager {
  private readonly config: WriteConfig
  private idToken: string | null = null
  private refreshToken: string | null = null
  /** Epoch ms at which the current token should be considered stale. */
  private expiresAt = 0
  private inflight: Promise<string> | null = null

  constructor(config: WriteConfig) {
    this.config = config
  }

  private identityToolkitUrl(method: string): string {
    const key = encodeURIComponent(this.config.apiKey)
    if (this.config.authHost) {
      return `http://${this.config.authHost}/identitytoolkit.googleapis.com/v1/accounts:${method}?key=${key}`
    }
    return `https://identitytoolkit.googleapis.com/v1/accounts:${method}?key=${key}`
  }

  private secureTokenUrl(): string {
    const key = encodeURIComponent(this.config.apiKey)
    if (this.config.authHost) {
      return `http://${this.config.authHost}/securetoken.googleapis.com/v1/token?key=${key}`
    }
    return `https://securetoken.googleapis.com/v1/token?key=${key}`
  }

  private setFromExpiresIn(idToken: string, refreshToken: string, expiresInSeconds: string): void {
    this.idToken = idToken
    this.refreshToken = refreshToken
    const seconds = Number(expiresInSeconds)
    const lifetime = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 3600 * 1000
    this.expiresAt = Date.now() + lifetime
  }

  private async signIn(): Promise<void> {
    const res = await fetch(this.identityToolkitUrl('signInWithPassword'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: this.config.email,
        password: this.config.password,
        returnSecureToken: true
      })
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`Firebase sign-in failed (HTTP ${res.status}): ${body}`)
    }
    const data = (await res.json()) as SignInResponse
    this.setFromExpiresIn(data.idToken, data.refreshToken, data.expiresIn)
  }

  private async refresh(): Promise<void> {
    if (!this.refreshToken) {
      await this.signIn()
      return
    }
    const res = await fetch(this.secureTokenUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: this.refreshToken
      }).toString()
    })
    if (!res.ok) {
      // Refresh token rejected/expired: fall back to a fresh sign-in.
      await this.signIn()
      return
    }
    const data = (await res.json()) as RefreshResponse
    this.setFromExpiresIn(data.id_token, data.refresh_token, data.expires_in)
  }

  /** Returns a valid ID token, signing in or refreshing as needed. */
  async getIdToken(): Promise<string> {
    if (this.idToken && Date.now() < this.expiresAt - REFRESH_SKEW_MS) {
      return this.idToken
    }
    // Coalesce concurrent renewals.
    if (!this.inflight) {
      this.inflight = (async () => {
        if (this.refreshToken) {
          await this.refresh()
        } else {
          await this.signIn()
        }
        if (!this.idToken) throw new Error('Failed to obtain a Firebase ID token')
        return this.idToken
      })().finally(() => {
        this.inflight = null
      })
    }
    return this.inflight
  }
}
