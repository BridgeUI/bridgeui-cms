# @portfolio-cms/client

Read-only client SDK for the Firestore-backed headless CMS in this repo,
API-compatible with the subset of [`newt-client-js`](https://github.com/Newt-Inc/newt-client-js)
used by the portfolio site. It talks directly to the
[Firestore REST API v1](https://firebase.google.com/docs/firestore/reference/rest)
over `fetch` — no Firebase SDK, no runtime dependencies, works in Node 18+ and
in the browser.

Firestore layout it reads from (DESIGN.md §5):

```
spaceUids/{spaceUid}                          … { spaceId } reservation doc
spaces/{spaceId}/apps/{appId}
  ├─ models/{modelId}                         … runtime model definitions
  └─ contents/{modelUid}/items/{contentId}    … content documents
```

Model definitions are fetched from Firestore at runtime (validated with
`validateModelDef` from `@portfolio-cms/schema`) — they are **not** hardcoded
in the SDK. Reads are unauthenticated — `firestore.rules` allows public read
access on the model/content paths.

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
  projectId: 'your-firebase-project-id',
  spaceUid: 'yuji',
  appUid: 'profile'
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

| option      | type      | default                      | notes                                     |
| ----------- | --------- | ---------------------------- | ----------------------------------------- |
| `projectId` | `string`  | *(required)*                 | Firebase project ID                       |
| `spaceUid`  | `string`  | *(see compat note)*          | space identifier (e.g. `'yuji'`)          |
| `appUid`    | `string`  | *(see compat note)*          | app identifier within the space           |
| `host`      | `string`  | `'firestore.googleapis.com'` | e.g. `'127.0.0.1:8080'` for the emulator  |
| `ssl`       | `boolean` | `true`                       | set `false` for the (http) emulator       |

`spaceUid` and `appUid` must be passed together. On first read the client
resolves (and caches on the instance, so each step runs at most once):

1. `spaceUids/{spaceUid}` → internal `spaceId`
2. `spaces/{spaceId}/apps` queried for `uid == appUid` → internal `appId`
3. `spaces/{spaceId}/apps/{appId}/models/*` → validated model definitions
   (used for `defaultOrder` and `refList`/`depth` resolution)

Invalid model definitions are skipped with a `console.warn`; a failed
resolution is not cached, so a later call retries after transient errors.

#### Deprecated: calling without `spaceUid`/`appUid` (v0 compatibility)

Omitting both options is deprecated (warns once via `console.warn`) and kept
only so existing Portfolio-v2 builds don't break:

- it behaves as `spaceUid: 'yuji', appUid: 'profile'`;
- if that space/app can't be resolved (environment not migrated yet), it
  falls back to the v0 layout `contents/{modelUid}/items` using the
  hardcoded `yujiProfileSeedModels` from `@portfolio-cms/schema`.

New code must always pass both options explicitly.

### `client.getContents<T>({ appUid?, modelUid, query? })`

Returns `{ skip, limit, total, items: T[] }`.

- `appUid` *in params* is accepted (for call-site compatibility with
  `newt-client-js`) but ignored — the app is fixed per client instance via
  `createClient({ appUid })`.
- `query.order`: Newt-style sort keys (`'-'` prefix = descending). Defaults
  to the model's `defaultOrder` from its runtime definition when omitted.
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
A missing space (`spaceUids/{spaceUid}` absent) or app (`uid == appUid` not
found) throws a plain `Error` with a descriptive message.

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
original file were leftover Newt boilerplate — `require` is safe to drop, and
`NewtConfig` can stay or be removed; the `token` field is no longer needed.)

### 3. Update `composables/newt/index.ts`

Only the top of the file changes — every `fetch*` function body is untouched.
Note how close the new config is to the Newt one: `spaceUid`/`appUid` carry
over verbatim, and `token` is replaced by `projectId`.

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
+  projectId: 'your-firebase-project-id',
+  spaceUid: 'yuji',
+  appUid: 'profile'
+})

 export const fetchProfile = async () => {
   const response = await client.getContents<Profile>({
     appUid: config.appUid,   // ← may stay or be dropped; ignored either way
     modelUid: 'profile',
     query: {
       order: ['priority']
     }
   })
   return response
 }
```

`appUid` does **not** need to be removed from `getContents`/`getFirstContent`
call sites — this SDK accepts and ignores it there (the app is fixed by
`createClient`), so the true minimal diff is only the two blocks at the top
of the file (the import and the `createClient(...)` call).

`fetchWorks` already passes `query: { order: [...], depth: 2 }`, which this
SDK resolves the same way Newt does: `work.paper` and `work.award` (both
`refList` fields per the runtime model definitions) become arrays of full
`Paper` / `Resume` objects instead of ID strings.

### 4. Environment/config

Replace the hardcoded `token` with the target Firebase `projectId` (no token
needed — reads are public per `firestore.rules`); keep `spaceUid: 'yuji'` and
`appUid: 'profile'` as they were for Newt. Consider sourcing the project ID
from an env var (e.g. `NUXT_PUBLIC_FIREBASE_PROJECT_ID`) rather than
hardcoding it, matching whatever convention the rest of `Portfolio-v2`
already uses for build-time config.

## Implementation notes

- Pure `fetch`/`URL`, zero runtime dependencies. `@portfolio-cms/schema` is
  bundled into `dist/` at build time (see `tsup.config.ts`'s `noExternal`),
  so this package is self-contained once built.
- Firestore REST "Value" JSON (`stringValue`, `integerValue`, `mapValue`,
  `arrayValue`, ...) is decoded into plain JS via `src/decode.ts`.
  `integerValue` arrives as a string over the wire and is converted with
  `Number(...)`.
- `spaceUid` → `spaceId` uses a plain document GET on `spaceUids/{spaceUid}`;
  `appUid` → `appId` uses a `:runQuery` structuredQuery over
  `spaces/{spaceId}/apps` (`src/rest.ts`). Both resolutions plus the model
  definitions are cached per client instance.
- Model definition documents are validated with `validateModelDef` from
  `@portfolio-cms/schema`; invalid ones are skipped with a warning.
- Collections are fetched with `pageSize=300`, following `nextPageToken`
  until exhausted (`src/rest.ts`).
- Within a single `getContents` / `getFirstContent` / `getContent` call, each
  distinct model is fetched at most once via `ModelCache` (`src/depth.ts`),
  even if referenced by multiple `refList` fields or revisited while
  resolving `depth >= 2`.
- Sorting uses `sortByOrder` from `@portfolio-cms/schema` — the same logic
  the admin UI and Newt-export tooling use — applied to `query.order` when
  given, else the model's `defaultOrder` from its runtime definition.
- Content storage format is identical to v0 (refList = ID arrays, image =
  `ImageAsset`, `_sys` = ISO strings) — only the path prefix differs — so the
  decode/depth logic is shared between the new and legacy layouts.
