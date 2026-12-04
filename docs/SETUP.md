# Setup Guide (self-hosting)

[日本語版 / Japanese](SETUP.ja.md)

How to stand up BridgeUI CMS on your own Firebase project.
**The recommended path is the bundled provisioning script (infrastructure as
code).** Manual steps are included for understanding and for recovery.

## Prerequisites

| Tool | Used for | Check |
|---|---|---|
| Node.js 18+ | builds and scripts | `node -v` |
| firebase CLI | project creation, deploys | `npx firebase login:list` |
| gcloud CLI | enabling APIs, Auth config | `gcloud config get-value account` |

Log in to both CLIs with the **same Google account**
(`npx firebase login` / `gcloud auth login`).

**Billing**: creating the Cloud Storage bucket on a new project requires the
Blaze (pay-as-you-go) plan. If your Google account/organization has a default
billing account it is attached automatically at project creation; otherwise
link one at https://console.cloud.google.com/billing. A personal-site-sized
instance typically stays within the free tier (50k Firestore reads/day,
5 GB Storage, …).

## Option A: provisioning script (recommended)

```bash
git clone <this-repo> && cd <repo>
npm install

npm run setup:firebase -w scripts -- --project <project-id> --create
# Using an existing project: drop --create
# Non-Tokyo region: --location <location>   (default: asia-northeast1)
# See what would run without executing: --dry-run
```

What the script does (every step is safe to re-run):

1. Creates the Firebase project (with `--create`)
2. Enables the required APIs (Firestore / Rules / Hosting / Identity Toolkit / Storage)
3. Creates the Firestore database (Native mode)
4. Provisions the default Storage bucket (`<project-id>.firebasestorage.app`)
5. Initializes Firebase Auth and enables email/password sign-in
6. Registers a web app and generates `admin/.env.production`
7. Points `.firebaserc` at the project
8. Builds and deploys the rules, indexes, and Hosting

Then open `https://<project-id>.web.app` and sign up. The first user creates
a space and becomes its owner.

**Google sign-in (optional)**: enable the Google provider in the
[Firebase console, Authentication > Sign-in method](https://console.firebase.google.com/)
(one click; the OAuth client is generated automatically).

## Option B: manual setup

The same thing through the console/CLI:

1. Create a project at https://console.firebase.google.com
2. Enable **Firestore** (Native mode) and **Storage** (locations cannot be
   changed later)
3. In **Authentication**, enable email/password (and Google if you want)
4. Add a web app and copy its config into `admin/.env.production`
   (use the format of `admin/.env.example`, with `VITE_USE_EMULATORS=false`)
5. Point `.firebaserc` at your project id (`npx firebase use <id>`)
6. Deploy:

```bash
npm run build
npx firebase deploy --only firestore,storage,hosting
```

   On the first Storage deploy, if asked "Cloud Storage for Firebase needs an IAM
   Role to use cross-service rules. Grant the new role?", answer **Yes**.
   `storage.rules` reads Firestore membership via `firestore.get()`, which
   requires the "Firebase Rules Firestore Service Agent" role on the Storage
   service agent (the emulators don't need it, so this never shows up locally).

## Troubleshooting

- **`Cloud Firestore API has not been used ... or it is disabled`**:
  API enablement is still propagating. Wait 1–2 minutes and retry (the script
  retries automatically)
- **Storage bucket creation returns 403/400**: the Blaze plan is not set up.
  Link a billing account at
  `https://console.firebase.google.com/project/<id>/usage/details` and re-run
- **"Domain ownership verification" error creating `gs://<id>.appspot.com`
  yourself**: new projects use `.firebasestorage.app` default buckets. Use the
  script (or enable Storage in the Firebase console) instead
- **Emulators won't start (macOS)**: the system Java 8 is the cause.
  `brew install openjdk` and put it on `PATH`
  (`PATH="/opt/homebrew/opt/openjdk/bin:$PATH"`)
- **Signed in to the admin but can't create a space**: the rules may not be
  deployed. Re-run `npx firebase deploy --only firestore`
- **Image upload fails with `storage/unauthorized` (even as owner)**: the IAM
  role for cross-service rules has not been granted. If Firebase console →
  Storage → Rules shows "Your rules use cross-service database calls, but your
  project is not configured to make these calls", click **Fix issue** to grant
  it (it can take a few minutes to apply). To grant it manually, give
  `service-<project-number>@gcp-sa-firebasestorage.iam.gserviceaccount.com`
  the role `roles/firebaserules.firestoreServiceAgent` in IAM

## Operating tips

- **Local rehearsal**: `firebase emulators:start` +
  `VITE_USE_EMULATORS=true npm run dev` exercises every feature without
  touching production
- **Updating the admin UI**: pull → `npm run build` →
  `npx firebase deploy --only hosting`
- **Updating rules**: `npx firebase deploy --only firestore,storage`
- **Backups**: `gcloud firestore export` (requires Blaze), or keep the data
  small enough to eyeball per model in the admin (see the non-goals in
  DESIGN.md)
