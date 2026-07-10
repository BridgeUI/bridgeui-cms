# MCP server (AI agent access)

[日本語版 / Japanese](mcp-server.ja.md)

The CMS speaks [Model Context Protocol](https://modelcontextprotocol.io) in
two ways, sharing the same tools and validation core:

- **Local (stdio)**: `@bridgeuidev/cms-mcp`, launched by Claude Code / Claude
  Desktop on your machine. Source and full API reference:
  [`packages/mcp`](../packages/mcp/README.md).
- **Remote (Streamable HTTP)**: a Cloud Functions endpoint (`functions/`) you
  can register as a **claude.ai custom connector** — see
  [Remote MCP](#remote-mcp-claudeai-custom-connectors) below.

## What it can do

- **Read** (no credentials required — reads are public per `firestore.rules`):
  - `list_models` — list the app's content models and their fields (uid, type,
    required, refList target, select options, objectList sub-fields)
  - `get_contents` — list a model's items, with Newt-style `order` and
    `depth`-based `refList` resolution
  - `get_content` — fetch a single item by id
- **Write** (registered only when Firebase Auth credentials are configured):
  - `create_content` — create an item (validated against the model)
  - `update_content` — partial update (merge → validate → write back)
  - `delete_content` — delete an item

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

## Remote MCP (claude.ai custom connectors)

claude.ai cannot launch a local stdio process, so the repo also ships a
**remote MCP endpoint** as a Cloud Functions v2 function (`functions/`,
function name `mcp`, region `asia-northeast1`, Streamable HTTP, stateless).
It exposes the same tools as the stdio server.

Deploy it to your Firebase project (requires the Blaze plan):

```bash
firebase deploy --only functions,firestore
```

(`firestore` is included because the endpoint needs the `apiKeys.tokenHash`
collection-group index and the updated rules from this repo.)

### Endpoints

| URL | Access | Tools |
| --- | ------ | ----- |
| `https://asia-northeast1-<project-id>.cloudfunctions.net/mcp` | public (reads are public anyway) | `list_models` / `get_contents` / `get_content` — every tool takes `spaceUid` and `appUid` arguments (multi-tenant) |
| `https://asia-northeast1-<project-id>.cloudfunctions.net/mcp/t/<token>` | space token | read **and** `create_content` / `update_content` / `delete_content`, scoped to the token's space; tools take an `appUid` argument |

### Space tokens

Write access uses per-space API tokens stored as sha256 hashes under
`spaces/{spaceId}/apiKeys/{keyId}` (clients can never read or write them —
`firestore.rules` denies all access; only the Functions runtime, via the Admin
SDK, verifies them). Issue one with:

```bash
cd scripts
node create-space-token.mjs --space-uid <your-space> --label "claude.ai"
# list / revoke:
node create-space-token.mjs --space-uid <your-space> --list
node create-space-token.mjs --space-uid <your-space> --revoke <keyId>
```

The script prints the plaintext token and the full connector URL **once**;
only the hash is stored, so save the URL somewhere safe.

### Register in claude.ai

1. claude.ai → **Settings → Connectors → Add custom connector**
2. Paste the URL:
   - read-only: `https://asia-northeast1-<project-id>.cloudfunctions.net/mcp`
   - read/write: `https://asia-northeast1-<project-id>.cloudfunctions.net/mcp/t/<token>`
3. No further authentication is needed (the token, if any, is in the URL).

### Remote security notes

- **The token URL is a secret.** The token rides in the URL path (claude.ai
  custom connectors cannot send custom headers), so anyone with the URL can
  write to that space. Share it only with the connector configuration;
  revoke with `--revoke` if it leaks (revocation takes effect within ~60s).
- Tokens are scoped to **one space** in code: the Functions runtime resolves
  the space from the token and never touches paths outside it.
- Writes are validated with the same `validateContent` core as the stdio
  server and the admin UI.
- The read-only endpoint exposes nothing that isn't already publicly readable
  through the Firestore REST API.
