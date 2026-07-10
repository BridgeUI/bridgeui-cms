# Website Integration Guide

[日本語版 / Japanese](website-integration.ja.md)

How a **website (the delivery side)** reads content from this CMS.

- Full SDK API reference → [packages/client/README.md](../packages/client/README.md)
- Migrating from Newt → [newt-migration.md](newt-migration.md)
- Data design background → [DESIGN.md](DESIGN.md) (Japanese)

---

## 1. How delivery works

- Content lives in **Firestore** and is **publicly readable without
  authentication** per `firestore.rules` (writes are restricted to admin
  members).
- Websites read it with **`@bridgeuidev/cms-client`** — a
  [`newt-client-js`](https://github.com/Newt-Inc/newt-client-js)-compatible,
  **zero-dependency, fetch-only read SDK** (Node 18+ and browsers).
- **No API token** (reads are public). There is no equivalent of Newt's CDN
  API token.
- Images are public Firebase Storage URLs (`ImageAsset.src`) usable directly
  in `<img src>`.

```
website ──@bridgeuidev/cms-client──▶ Firestore REST (public read) ──▶ content
                                 └─▶ Firebase Storage (public URL) ──▶ images
```

## 2. Finding your connection values

You need three identifiers. The admin UI shows them all — with copyable
values, an SDK snippet, a REST endpoint, and the model list — on each app's
**"Settings & Integration" screen** (sidebar > App > 設定・連携).

| Value | Meaning |
|---|---|
| `projectId` | Firebase project id |
| `spaceUid` | space identifier (also on the space settings screen) |
| `appUid` | app identifier |

> These are not secrets (reads are public by design). Still, prefer passing
> them through build-time environment variables
> (e.g. `NUXT_PUBLIC_FIREBASE_PROJECT_ID`) over hardcoding.

## 3. Install

```bash
npm install @bridgeuidev/cms-client
```

## 4. Basic usage

```ts
import { createClient } from '@bridgeuidev/cms-client'

const client = createClient({
  projectId: '<firebase-project-id>',
  spaceUid: '<space-uid>',
  appUid: '<app-uid>'
})

// list (sorted, with reference resolution)
const { items, total } = await client.getContents({
  modelUid: 'article',
  query: { order: ['-publishedAt'], depth: 2 }
})

// first item only
const about = await client.getFirstContent({ modelUid: 'about' })

// one item by id
const one = await client.getContent({ modelUid: 'article', contentId: 'xxxx' })
```

### Query options (`query`)

| Key | Default | Meaning |
|---|---|---|
| `order` | the model's default sort | Newt-style sort keys; `-` prefix = descending (e.g. `['-date']`) |
| `depth` | `1` | how many levels of `refList` fields to resolve; `0` keeps them as ID arrays |
| `limit` | unlimited | items to take after sorting |
| `skip` | `0` | items to skip after sorting |

### Response shapes

```ts
// getContents
{ skip: number, limit: number, total: number, items: T[] }  // total = full count, pre-pagination
// getFirstContent → items[0] ?? null
// getContent      → T | null (null when missing)
```

Type parameters are supported (`getContents<Article>(...)`). Define interfaces
for your models on the website side (extend the `Content` type — see the SDK
README).

## 5. Models and modelUid

The models (`modelUid`s) available in an app are listed on the admin's
"Settings & Integration" screen and under "モデル管理" (model management).
The model builder is the source of truth for each model's fields (uid, type,
reference targets).

## 6. Field value formats

The storage format is Newt (depth=0) compatible:

- **text / textarea / html / select**: strings (render html with `v-html` etc.)
- **number**: number, **boolean**: boolean, **date**: ISO 8601 string
- **image**: an `ImageAsset` object
  ```ts
  { _id, src, fileName, fileType, width: number|null, height: number|null, altText: string }
  ```
  `src` is a public Firebase Storage URL, directly usable for display.
- **imageList**: `ImageAsset[]`
- **objectList**: array of plain objects (subfields per the model definition)
- **refList**: array of referenced content IDs; with `depth >= 1` it resolves
  to an array of full objects (`depth: 0` keeps ID strings)
- **`_sys`**: `{ createdAt, updatedAt }` (ISO 8601 strings). `_id` is the
  document ID

## 7. Nuxt / Vue example

```ts
// composables/cms.ts
import { createClient } from '@bridgeuidev/cms-client'

const client = createClient({
  projectId: useRuntimeConfig().public.firebaseProjectId,
  spaceUid: '<space-uid>',
  appUid: '<app-uid>'
})

export const fetchArticles = () =>
  client.getContents<Article>({
    modelUid: 'article',
    query: { order: ['-publishedAt'], depth: 2 }
  })

export const fetchAbout = () =>
  client.getFirstContent<About>({ modelUid: 'about' })
```

## 8. Coming from newt-client-js

The diff is **only the import line and the `createClient` block** — the
fetch calls (`order` / `depth` / `limit` / `skip`) stay unchanged. See
[newt-migration.md](newt-migration.md) for the full data migration and
[packages/client/README.md](../packages/client/README.md) for code
before/after.

## 9. Troubleshooting

- **`space "..." not found` / `app "..." not found`**: one of
  `projectId` / `spaceUid` / `appUid` is wrong — compare against the
  "Settings & Integration" screen.
- **Images not showing**: use `ImageAsset.src` verbatim (no URL rewriting).
- **References stay as ID arrays**: set `query.depth` to `1` or higher.
- **Unexpected ordering**: pass `query.order` explicitly (the model's default
  sort is used when omitted).
- Errors throw `FirestoreRequestError` (with `.status` / `.body`) — see the
  SDK README.
