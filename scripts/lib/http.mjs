/**
 * Small retry helpers built on global fetch (Node 22).
 * Kept dependency-free on purpose (scripts/package.json only depends on firebase-admin).
 */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Run `fn` with retries + exponential backoff.
 * @template T
 * @param {() => Promise<T>} fn
 * @param {{ attempts?: number, baseDelayMs?: number, label?: string }} [opts]
 * @returns {Promise<T>}
 */
export async function withRetry(fn, opts = {}) {
  const { attempts = 3, baseDelayMs = 500, label = 'request' } = opts
  let lastErr
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn()
    } catch (err) {
      lastErr = err
      if (attempt < attempts) {
        const delay = baseDelayMs * 2 ** (attempt - 1)
        console.warn(`  [retry] ${label} failed (attempt ${attempt}/${attempts}): ${err.message}. Retrying in ${delay}ms...`)
        await sleep(delay)
      }
    }
  }
  throw new Error(`${label} failed after ${attempts} attempts: ${lastErr.message}`, { cause: lastErr })
}

/**
 * Fetch a JSON endpoint with retries. Throws on non-2xx status.
 */
export async function fetchJson(url, { headers, label } = {}) {
  return withRetry(
    async () => {
      const res = await fetch(url, { headers })
      if (!res.ok) {
        const body = await res.text().catch(() => '')
        throw new Error(`HTTP ${res.status} ${res.statusText} for ${url} :: ${body.slice(0, 300)}`)
      }
      return res.json()
    },
    { label: label ?? `GET ${url}` }
  )
}

/**
 * Fetch a binary resource with retries. Returns a Buffer.
 */
export async function fetchBuffer(url, { label } = {}) {
  return withRetry(
    async () => {
      const res = await fetch(url)
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText} for ${url}`)
      }
      const arrayBuffer = await res.arrayBuffer()
      return Buffer.from(arrayBuffer)
    },
    { label: label ?? `GET ${url}` }
  )
}

/**
 * Run an array of async tasks with a concurrency cap.
 * @template T
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<void>} worker
 */
export async function runWithConcurrency(items, concurrency, worker) {
  let cursor = 0
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      await worker(items[index], index)
    }
  })
  await Promise.all(runners)
}
