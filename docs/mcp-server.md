# MCP server (AI agent access)

[日本語版 / Japanese](mcp-server.ja.md)

The CMS speaks [Model Context Protocol](https://modelcontextprotocol.io) in
two ways, sharing the same tools and validation core:

- **Local (stdio)**: `@bridgeuidev/cms-mcp`, launched by Claude Code / Claude
  Desktop on your machine. Source and full API reference:
  [`packages/mcp`](../packages/mcp/README.md).
- **Remote (Streamable HTTP)**: a Cloud Functions endpoint (`functions/`) you
  register in **claude.ai** — log in with your CMS account over OAuth, or use a
  space token for automation. See [Remote MCP](#remote-mcp-claudeai) below.

## What it can do

- **Read** (no credentials required — reads are public per `firestore.rules`):
  - `list_models` — list the app's content models and their fields (uid, type,
    required, refList target, select options, objectList sub-fields)
  - `get_contents` — list a model's items, with Newt-style `order` and
    `depth`-based `refList` resolution
  - `get_content` — fetch a single item by id
  - `list_media` — list the space's media library (images), newest first,
    with fileName search and pagination
- **Write** (registered only when Firebase Auth credentials are configured):
  - `create_content` — create an item (validated against the model)
  - `update_content` — partial update: replace top-level `fields` and/or edit
    inside them with path `patches` (e.g. `gallery[0].altText`), then
    validate → write back
  - `delete_content` — delete an item
  - `image` / `imageList` values may be `{ "mediaId": "<id>", "altText"?: "..." }`
    references; the server expands them from the media library
- **Media** (registered together with the write tools; owner/editor):
  - `upload_media` — upload png / jpeg / webp / gif / svg (≤ 10 MB) from base64
    `data` or an https `sourceUrl`
  - `update_media` — change a library image's `altText` / `fileName`
  - `delete_media` — delete a library image; refused while contents still use
    it unless `force: true`
- **Model management** (registered together with the write tools, but only
  usable by **owner** accounts — `firestore.rules` rejects editor/other
  roles):
  - `create_model` — create a content model from a full `ModelDef` (uid must
    not already exist)
  - `update_model` — replace a model definition in full; the model uid and any
    existing field's type cannot change, but fields can be added/removed
    (removed fields' content data stays but is no longer shown)
  - `delete_model` — delete a model; refused while it still has content items
    (delete them first with `delete_content`)

Reads use [`@bridgeuidev/cms-client`](../packages/client/README.md); writes use
the same schema validators as the admin UI and go through the public Firestore
REST API with a Firebase ID token, so `firestore.rules` enforces membership
(owner/editor) server-side.

## Configuration

All configuration is via environment variables. Copy `CMS_PROJECT_ID`,
`CMS_SPACE_UID` and `CMS_APP_UID` from the admin's **App > Settings &
Integration** screen.

| Variable            | Required | Notes                                                        |
| ------------------- | -------- | ------------------------------------------------------------ |
| `CMS_PROJECT_ID`    | yes      | Firebase project id                                          |
| `CMS_SPACE_UID`     | yes      | Space uid                                                    |
| `CMS_APP_UID`       | yes      | App uid within the space                                     |
| `CMS_HOST`          | no       | Firestore REST host (`127.0.0.1:8080` for the emulator)      |
| `CMS_SSL`           | no       | `false` for the http emulator; defaults to https            |
| `CMS_API_KEY`       | write    | Firebase Web API key                                         |
| `CMS_AUTH_EMAIL`    | write    | Member account email (editor recommended)                   |
| `CMS_AUTH_PASSWORD` | write    | Member account password                                     |
| `CMS_AUTH_HOST`     | no       | Firebase Auth emulator host (`127.0.0.1:9099`)              |
| `CMS_STORAGE_BUCKET` | no      | Storage bucket for `upload_media` (default `<project-id>.firebasestorage.app`) |
| `CMS_STORAGE_HOST`  | no       | Storage emulator host (`127.0.0.1:9199`)                    |

The three write variables must all be set to enable the write tools, or all be
omitted to run read-only.

## Setup: Claude Code

Read-only:

```bash
claude mcp add bridgeui-cms \
  --env CMS_PROJECT_ID=your-firebase-project-id \
  --env CMS_SPACE_UID=your-space \
  --env CMS_APP_UID=your-app \
  -- npx -y @bridgeuidev/cms-mcp
```

Read/write (add a member account's credentials):

```bash
claude mcp add bridgeui-cms \
  --env CMS_PROJECT_ID=your-firebase-project-id \
  --env CMS_SPACE_UID=your-space \
  --env CMS_APP_UID=your-app \
  --env CMS_API_KEY=your-firebase-web-api-key \
  --env CMS_AUTH_EMAIL=editor@example.com \
  --env CMS_AUTH_PASSWORD=the-account-password \
  -- npx -y @bridgeuidev/cms-mcp
```

## Setup: Claude Desktop

Edit `claude_desktop_config.json` (Settings → Developer → Edit Config).

Read-only:

```json
{
  "mcpServers": {
    "bridgeui-cms": {
      "command": "npx",
      "args": ["-y", "@bridgeuidev/cms-mcp"],
      "env": {
        "CMS_PROJECT_ID": "your-firebase-project-id",
        "CMS_SPACE_UID": "your-space",
        "CMS_APP_UID": "your-app"
      }
    }
  }
}
```

Read/write:

```json
{
  "mcpServers": {
    "bridgeui-cms": {
      "command": "npx",
      "args": ["-y", "@bridgeuidev/cms-mcp"],
      "env": {
        "CMS_PROJECT_ID": "your-firebase-project-id",
        "CMS_SPACE_UID": "your-space",
        "CMS_APP_UID": "your-app",
        "CMS_API_KEY": "your-firebase-web-api-key",
        "CMS_AUTH_EMAIL": "editor@example.com",
        "CMS_AUTH_PASSWORD": "the-account-password"
      }
    }
  }
}
```

Restart the client after editing the config.

## Security notes

- Reads are public; the read tools need no credentials.
- Writes are authorized by `firestore.rules` (via a real Firebase ID token), so
  a non-member or a role without write access is denied server-side — not just
  by this server.
- Use least privilege: prefer an **editor** account (content/asset CRUD only)
  over an owner for the write credentials.
- Credentials live in the MCP host's `env` block. Treat that file as a secret;
  never commit it. Anyone who can invoke the write tools can write to your space
  as that account.
- Content validation is client-side (as in the admin); `firestore.rules` is the
  security boundary.

## Remote MCP (claude.ai)

claude.ai cannot launch a local stdio process, so the repo also ships a
**remote MCP endpoint** as a Cloud Functions v2 function (`functions/`,
function name `mcp`, region `asia-northeast1`, Streamable HTTP, stateless).
It exposes the same tools as the stdio server, served under your Firebase
**Hosting** domain so the OAuth discovery documents can sit at the domain root
(`firebase.json` rewrites `/mcp/**`, `/oauth/**` and `/.well-known/oauth-*` to
the `mcp` function).

Deploy it to your Firebase project (requires the Blaze plan):

```bash
firebase deploy --only functions,firestore,hosting
# and set the (public) Firebase Web API key the login page uses:
firebase functions:secrets:set CMS_WEB_API_KEY   # or an env var — see below
```

(`firestore` is included because the endpoint needs the `apiKeys.tokenHash`
collection-group index and the updated rules; `hosting` publishes the rewrites.)

### Endpoints

| URL | Access | Tools |
| --- | ------ | ----- |
| `https://<project-id>.web.app/mcp/user` | **OAuth login (recommended)** — log in with your CMS account | read **and** `create_content` / `update_content` / `delete_content` / `upload_media` / `update_media` / `delete_media`; writes use **your own** membership. `create_model` / `update_model` / `delete_model` are additionally registered when your membership role is **owner**. Tools take `spaceUid` + `appUid` |
| `https://<project-id>.web.app/mcp` | public (reads are public anyway) | `list_models` / `get_contents` / `get_content` — every tool takes `spaceUid` + `appUid` (multi-tenant); `list_media` takes `spaceUid` only |
| `https://<project-id>.web.app/mcp/t/<token>` | space token (headless/automation) | read **and** write, scoped to the token's space; `create_model` / `update_model` / `delete_model` are additionally registered for **owner**-role tokens. Tools take `appUid` (media tools take none) |

### Recommended: log in with OAuth (`/mcp/user`)

The `/mcp/user` endpoint implements the **MCP-spec OAuth 2.1** authorization
flow (PKCE, dynamic client registration, RFC 9728 / RFC 8414 discovery). You
paste one URL and log in with your CMS account — no token to copy or leak.

1. claude.ai → **Settings → Connectors → Add custom connector**
2. Paste `https://<project-id>.web.app/mcp/user` and click **Connect**.
3. A login page opens: sign in with **Google** or **email/password** (the same
   CMS account you use in the admin) and approve the access request.
4. Writes are authorized **per request** by your `members/{uid}` role: you can
   write to any space where you are an **owner/editor**, and reads work
   everywhere (reads are public). No per-space token to manage.

How it works: claude.ai discovers the OAuth server from a `401` +
`WWW-Authenticate` on `/mcp/user`, registers itself, sends you to
`/oauth/authorize`, and exchanges the resulting code at `/oauth/token` for a
short-lived access token (1 h) plus a rotating refresh token (90 d). Only
sha256 **hashes** of tokens are stored (`oauthTokens` / `oauthRefreshTokens`);
the login page sends a Firebase **ID token** to the server, which the Admin SDK
verifies — your password is never shared with Claude.

**Deploy note:** the login page needs the Firebase Web **API key** (a public
identifier, not a secret) to run the Firebase SDK. Provide it to the function
as `CMS_WEB_API_KEY` (a functions env var / secret, or a `functions/.env`
entry). `authDomain` is derived from the project id. Optionally set
`CMS_DISPLAY_NAME` to brand the login page.

### Alternative: space tokens (headless / automation)

For non-interactive use (CI, scripts, a shared automation account) there are
per-space API tokens — no login, but the token rides in the URL. They are
stored as sha256 hashes under `spaces/{spaceId}/apiKeys/{keyId}` (clients can
never read or write them — `firestore.rules` denies all access; only the
Functions runtime, via the Admin SDK, verifies them). Issue one with:

```bash
cd scripts
node create-space-token.mjs --space-uid <your-space> --label "automation"
# list / revoke:
node create-space-token.mjs --space-uid <your-space> --list
node create-space-token.mjs --space-uid <your-space> --revoke <keyId>
```

The script prints the plaintext token and the full connector URL
(`https://<project-id>.web.app/mcp/t/<token>`) **once**; only the hash is
stored, so save the URL somewhere safe. Register it in claude.ai the same way
(no further authentication needed — the token is in the URL).

### Remote security notes

- **Prefer OAuth.** With `/mcp/user` there is no long-lived secret in the URL;
  access is bound to your account and your membership, and tokens are short
  lived + rotated.
- **A space-token URL is a secret.** The token rides in the URL path (claude.ai
  cannot send custom headers), so anyone with the URL can write to that space.
  Share it only with the connector configuration; revoke with `--revoke` if it
  leaks (revocation takes effect within ~60s).
- OAuth writes and space-token writes are both scoped in code (the Admin SDK
  bypasses `firestore.rules`): the runtime resolves the target space and never
  touches paths outside it, and OAuth additionally checks your `members/{uid}`
  role before every write.
- Writes are validated with the same `validateContent` core as the stdio
  server and the admin UI.
- The read-only endpoint exposes nothing that isn't already publicly readable
  through the Firestore REST API.
