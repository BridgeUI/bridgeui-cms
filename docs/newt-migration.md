# Migrating from Newt

[日本語版 / Japanese](newt-migration.ja.md)

How to migrate a [Newt](https://www.newt.so/) space (service ends October
2026) to BridgeUI CMS. **Model definitions, every content item, and every
image** come across with content IDs preserved.

> If you haven't yet, first stand up your own Firebase project with
> [docs/SETUP.md](SETUP.md). Run the commands below from the repository root.

## Concept mapping

| Newt | BridgeUI CMS |
|---|---|
| Space | space (`spaceUid`) |
| App | app (`appUid`) |
| models / fields | models / fields (same 11-type vocabulary) |
| content `_id` / `_sys` | preserved as-is |
| assets | Firebase Storage + media library |
| CDN API + token | public Firestore REST reads (no token) |
| newt-client-js | [@bridgeuidev/cms-client](https://www.npmjs.com/package/@bridgeuidev/cms-client) (compatible surface) |

## Steps

### 0. What you need

- Your Newt **spaceUid / appUid** (visible in the admin URL)
- A Newt **CDN API token** (space settings > API keys)
- The list of model uids (from the model list in the Newt admin)

**Run the export in step 1 before Newt shuts down and keep the output
directory safe — it doubles as your backup.**

### 1. Export from Newt

```bash
npm run export:newt -w scripts -- \
  --space <spaceUid> --app <appUid> --token <CDN token> \
  --models model1,model2,model3
```

- All content (JSON) and all images are saved to `scripts/export/`
  (change with `--out <dir>`)
- Field types are inferred by comparing depth=0 and depth=1 responses and
  recorded in `manifest.json` (image / imageList / refList are detected;
  text vs textarea vs html cannot be told apart, so they land as text —
  adjustable later in the model builder)

### 2. Import into Firebase

```bash
npm run import:firebase -w scripts
```

Images are uploaded to Storage and content is written to Firestore, with
count verification. Safe to re-run.

### 3. Create the space and seed the model definitions

Sign up in the admin UI (`https://<project-id>.web.app`) first, then use that
email address:

```bash
npm run seed:space -w scripts -- \
  --owner-email <you@example.com> \
  --space-uid <spaceUid> --space-name "<space name>" \
  --app-uid <appUid> --app-name "<app name>" \
  --models-from-manifest
```

`--models-from-manifest` generates the models from the field definitions in
manifest.json (titleField defaults to the first text field, default sort is
left empty — both adjustable in the admin model builder).

### 4. Finalize image paths

```bash
npm run migrate:assets -w scripts -- --space-uid <spaceUid>
```

Moves the binaries under the space's Storage path and rewrites every image
URL embedded in content (safe to re-run; clean up the old paths afterwards
with `--delete-old`).

### 5. Check in the admin UI

Open the space and verify models, content, and images. Field types (e.g. a
text you want as html), labels, title fields, and default sorts can all be
adjusted in the model builder.

### 6. Switch your website

```bash
npm uninstall newt-client-js
npm install @bridgeuidev/cms-client
```

```diff
-import { createClient } from 'newt-client-js'
+import { createClient } from '@bridgeuidev/cms-client'

 const client = createClient({
   spaceUid: '<spaceUid>',   // same value as Newt
-  token: '...',
+  projectId: '<firebase-project-id>',
+  appUid: '<appUid>'
 })
```

`getContents` / `getFirstContent` calls (`order` / `depth` / `limit` / `skip`)
keep working unchanged. See [website-integration.md](website-integration.md)
and [packages/client/README.md](../packages/client/README.md).

## Notes

- **Rehearse on the emulators**: start `firebase emulators:start` and run each
  script with `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080` etc. to walk the whole
  migration without touching production (details in
  [scripts/README.md](../scripts/README.md), Japanese)
- **Drafts**: the CDN API returns published content only, so that is what
  migrates
- **Not migrated**: Newt webhook settings, app templates, and the member list
  (re-invite members from the admin UI after migrating)
