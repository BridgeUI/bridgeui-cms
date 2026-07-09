# @portfolio-cms/client

Read-only client SDK for the Firestore-backed headless CMS in this repo,
API-compatible with the subset of [`newt-client-js`](https://github.com/Newt-Inc/newt-client-js)
used by the portfolio site. It talks directly to the
[Firestore REST API v1](https://firebase.google.com/docs/firestore/reference/rest)
over `fetch` — no Firebase SDK, no runtime dependencies, works in Node 18+ and
in the browser.

Firestore layout it reads from: `contents/{modelUid}/items/{contentId}`
(see `packages/schema` for model definitions). Reads are unauthenticated —
`firestore.rules` allows public read access under `contents/**`.

## Install

From within this monorepo, other workspace packages can depend on it via the
workspace protocol. For an external consumer (e.g. `Portfolio-v2`), build
this package first, then install it by path:

```bash
# in portfolio-cms/
npm run build -w packages/client

# in Portfolio-v2/
npm install ../portfolio-cms/packages/client
# → adds "@portfolio-cms/client": "file:../portfolio-cms/packages/client"
```

## Usage

```ts
import { createClient } from '@portfolio-cms/client'

const client = createClient({
  projectId: 'your-firebase-project-id'
  // host: '127.0.0.1:8080', ssl: false   // ← Firestore emulator
})

const { items, total } = await client.getContents<Work>({
  modelUid: 'work',
  query: { order: ['isCurrent', 'beginYear', 'endYear'], depth: 2 }
})

const statement = await client.getFirstContent<Statement>({
  modelUid: 'statement'
})

const one = await client.getContent<Work>({
  modelUid: 'work',
  contentId: 'abc123'
})
```

### `createClient(config)`

| option      | type      | default                    | notes                                    |
| ----------- | --------- | --------------------------- | ----------------------------------------- |
| `projectId` | `string`  | *(required)*                | Firebase project ID                       |
| `host`      | `string`  | `'firestore.googleapis.com'`| e.g. `'127.0.0.1:8080'` for the emulator  |
| `ssl`       | `boolean` | `true`                       | set `false` for the (http) emulator       |

### `client.getContents<T>({ appUid?, modelUid, query? })`

Returns `{ skip, limit, total, items: T[] }`.

- `appUid` is accepted (for call-site compatibility with `newt-client-js`)
  but ignored — this SDK has no notion of "apps", only Firestore collections
  keyed by `modelUid`.
- `query.order`: Newt-style sort keys (`'-'` prefix = descending). Defaults
  to the model's `defaultOrder` from `@portfolio-cms/schema` when omitted.
- `query.depth` (default `1`): how many levels of `refList` fields to
  resolve into full objects. `0` leaves them as raw ID-string arrays.
- `query.skip` / `query.limit`: applied *after* sorting. `total` always
  reflects the full, unpaginated count. If `limit` is omitted, all items
  after `skip` are returned (no artificial page-size cap).
- Unrecognized query keys are accepted and silently ignored.

### `client.getFirstContent<T>({ appUid?, modelUid, query? })`

Same as `getContents`, but returns `items[0] ?? null`.

### `client.getContent<T>({ appUid?, modelUid, contentId, query? })`

Fetches a single document by ID. Returns `null` if it doesn't exist. Only
`query.depth` is meaningful here.

### Errors

Non-2xx Firestore responses throw `FirestoreRequestError` (exported from this
package), with `.status` (HTTP status code) and `.body` (raw response text).

## Migrating `Portfolio-v2` off `newt-client-js`

The composables in `Portfolio-v2/composables/newt/index.ts` and the types in
`Portfolio-v2/@types/newt.d.ts` only use `createClient`, `getContents`,
`getFirstContent`, and the `Content` base type — all covered by this SDK.

### 1. Install this package

```bash
cd ../Portfolio-v2
npm install ../portfolio-cms/packages/client
npm uninstall newt-client-js
```

### 2. Update `@types/newt.d.ts`

Only the import line changes — every model interface stays as-is.

```diff
-import { Content, Content, Content } from 'newt-client-js'
-
-const { Content } = require('newt-client-js');
+import type { Content } from '@portfolio-cms/client'

 type NewtConfig = {
   spaceUid: string
   appUid: string
   token: string
 }

 interface Profile extends Content {
   title: string
   ...
```

(The `NewtConfig` type and the duplicate/`require` import lines in the
original file were leftover Newt boilerplate — safe to drop `require`, and
`NewtConfig` can stay or be removed since it's no longer needed by the client
config below.)

### 3. Update `composables/newt/index.ts`

Only the top of the file changes — every `fetch*` function body is untouched.

```diff
-import { createClient } from 'newt-client-js'
+import { createClient } from '@portfolio-cms/client'
 import { Career, Lecture, Media, NewtConfig, Paper, Patent, Profile, Publish, Resume, Statement, TopImage, Work } from '@/@types/newt'

-const config: NewtConfig  = {
-  spaceUid: 'yuji',
-  appUid: 'profile',
-  token: 'ATLioJLdyu1pVV8WU2ru24HD33rTyzLBpdcAd5_8jiA'
-}
-
-const client = createClient({
-  spaceUid: config.spaceUid,
-  token: config.token
-})
+const client = createClient({
+  projectId: 'your-firebase-project-id'
+})

 export const fetchProfile = async () => {
   const response = await client.getContents<Profile>({
-    appUid: config.appUid,
     modelUid: 'profile',
     query: {
       order: ['priority']
     }
   })
   return response
 }

 // ...every other fetch* function: just drop the `appUid: config.appUid,` line.
 // Passing it is still harmless (this SDK ignores it), so dropping it is
 // optional — the minimal-diff option is to leave `appUid` lines in place.
```

`appUid` does **not** need to be removed from call sites — this SDK accepts
and ignores it, so the true minimal diff is only the two lines at the top of
the file (the import and the `createClient(...)` call).

`fetchWorks` already passes `query: { order: [...], depth: 2 }`, which this
SDK resolves the same way Newt does: `work.paper` and `work.award` (both
`refList` fields per `packages/schema/src/index.ts`) become arrays of full
`Paper` / `Resume` objects instead of ID strings.

### 4. Environment/config

Replace the hardcoded `spaceUid`/`token` with the target Firebase
`projectId` (no token needed — reads are public per `firestore.rules`).
Consider sourcing it from an env var (e.g. `NUXT_PUBLIC_FIREBASE_PROJECT_ID`)
rather than hardcoding it, matching whatever convention the rest of
`Portfolio-v2` already uses for build-time config.

## Implementation notes

- Pure `fetch`/`URL`, zero runtime dependencies. `@portfolio-cms/schema` is
  bundled into `dist/` at build time (see `tsup.config.ts`'s `noExternal`),
  so this package is self-contained once built.
- Firestore REST "Value" JSON (`stringValue`, `integerValue`, `mapValue`,
  `arrayValue`, ...) is decoded into plain JS via `src/decode.ts`.
  `integerValue` arrives as a string over the wire and is converted with
  `Number(...)`.
- Collections are fetched with `pageSize=300`, following `nextPageToken`
  until exhausted (`src/rest.ts`).
- Within a single `getContents` / `getFirstContent` / `getContent` call, each
  distinct model is fetched at most once via `ModelCache` (`src/depth.ts`),
  even if referenced by multiple `refList` fields or revisited while
  resolving `depth >= 2`.
- Sorting uses `sortByOrder` from `@portfolio-cms/schema` — the same logic
  the admin UI and Newt-export tooling use — applied to `query.order` when
  given, else the model's `defaultOrder`.
