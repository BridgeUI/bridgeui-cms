# @bridgeuidev/cms-mcp

A [Model Context Protocol](https://modelcontextprotocol.io) (MCP) **stdio
server** for the [BridgeUI CMS](https://github.com/BridgeUI/bridgeui-cms). It
lets AI agents (Claude Code, Claude Desktop, and any other MCP client) **read
and write** your CMS content over MCP.

- **Read** tools work against the public Firestore REST API — no credentials
  needed (reads are public per `firestore.rules`).
- **Write** tools are registered **only** when Firebase Auth credentials are
  provided, and every write goes through a real Firebase ID token so that
  `firestore.rules` enforces membership (owner/editor) server-side.

It reuses [`@bridgeuidev/cms-client`](https://www.npmjs.com/package/@bridgeuidev/cms-client)
for reads and the CMS's own schema validators for writes, so behaviour matches
the admin UI and the read SDK exactly.

## Install / run

The server is meant to be launched by an MCP host; you rarely run it by hand.
It ships a `cms-mcp` bin, so no global install is needed:

```bash
npx @bridgeuidev/cms-mcp
```

Configuration is entirely through environment variables (below).

## Configuration (environment variables)

| Variable            | Required | Notes                                                                 |
| ------------------- | -------- | --------------------------------------------------------------------- |
| `CMS_PROJECT_ID`    | yes      | Firebase project id                                                   |
| `CMS_SPACE_UID`     | yes      | Space uid (e.g. `yuji`)                                               |
| `CMS_APP_UID`       | yes      | App uid within the space (e.g. `profile`)                            |
| `CMS_HOST`          | no       | Firestore REST host — set `127.0.0.1:8080` for the emulator          |
| `CMS_SSL`           | no       | `false` to use http (the local emulator). Defaults to https          |
| `CMS_API_KEY`       | write    | Firebase Web API key (Identity Toolkit sign-in)                      |
| `CMS_AUTH_EMAIL`    | write    | Email of a member account (**editor** recommended)                  |
| `CMS_AUTH_PASSWORD` | write    | That account's password                                             |
| `CMS_AUTH_HOST`     | no       | Firebase Auth emulator host (e.g. `127.0.0.1:9099`)                  |
| `CMS_STORAGE_BUCKET` | no      | Storage bucket for `upload_media` (default `<CMS_PROJECT_ID>.firebasestorage.app`) |
| `CMS_STORAGE_HOST`  | no       | Storage emulator host (e.g. `127.0.0.1:9199`)                        |

The three **write** variables must be provided together. Provide all three to
enable the write tools, or none to run read-only. Copy `CMS_PROJECT_ID`,
`CMS_SPACE_UID` and `CMS_APP_UID` from the admin's **App > Settings &
Integration** screen.

## Tools

Read tools (always available):

| Tool           | Input                                          | Output                                                          |
| -------------- | ---------------------------------------------- | -------------------------------------------------------------- |
| `list_models`  | –                                              | Every model: `uid`, `label`, `titleField`, `defaultOrder`, and a per-field summary (`uid`, `label`, `type`, `required`, refList `model`, select `options`, objectList sub-fields, and `value` — the shape a value of that field takes, e.g. the ImageAsset keys for `image`). Call this first. |
| `list_media`   | `query?`, `limit?`, `cursor?`                  | The space's media library, newest first: `{ total, items, nextCursor }`. Each item is `{ _id, src, fileName, fileType, width, height, altText, createdAt }` — the same ImageAsset that `image`/`imageList` fields embed. `query` filters by fileName substring. |
| `get_contents` | `modelUid`, `order?`, `depth?`, `limit?`, `skip?` | `{ skip, limit, total, items }`. `depth` resolves `refList` fields into full objects (default 1). |
| `get_content`  | `modelUid`, `contentId`, `depth?`              | The single item, or `null`.                                    |

Write tools (only when `CMS_API_KEY` / `CMS_AUTH_EMAIL` / `CMS_AUTH_PASSWORD`
are set):

| Tool             | Input                                   | Behaviour                                                                    |
| ---------------- | --------------------------------------- | --------------------------------------------------------------------------- |
| `create_content` | `modelUid`, `fields`, `contentId?`      | Validates `fields` against the model, sets `_sys.createdAt/updatedAt`, writes. A generated id is used unless `contentId` is given (and must not already exist). |
| `update_content` | `modelUid`, `contentId`, `fields?`, `patches?` | Replaces the top-level `fields` given, then applies `patches` (`{ path, value?, op? }`, e.g. `gallery[0].altText`; `op: "remove"` deletes an element), validates the result, writes it back in full. Untouched fields are preserved; `_sys.updatedAt` is refreshed and `createdAt` kept. |
| `delete_content` | `modelUid`, `contentId`                 | Deletes the item (irreversible).                                            |

`fields` is a plain object keyed by field uid; `_id`/`_sys` are ignored if
present. Validation follows the CMS content contract (required fields, types,
`select` options, `refList` = array of content-id strings, `image` =
ImageAsset object, etc.). On validation failure the tool returns an error
result listing the problems instead of writing.

`image` / `imageList` values can be given as references to the media library
instead of full ImageAsset objects: `{ "mediaId": "<_id>", "altText"?: "..." }`.
The server expands them to the full object (`src`, `width`, …) before
validating; `altText` overrides the library's alt text for that embedding. An
unknown id fails with `code: "not_found"`.

Media tools (registered together with the write tools; `list_media` is always
available). The media library is shared by every app in the space:

| Tool           | Input                                                                 | Behaviour |
| -------------- | --------------------------------------------------------------------- | --------- |
| `upload_media` | `fileName`, `contentType?`, exactly one of `data` (base64) / `sourceUrl` (https), `altText?` | Uploads png / jpeg / webp / gif / svg up to 10 MB to `spaces/{spaceId}/assets/{id}/{fileName}` (the admin UI's layout) and returns the media object. Width/height are read from the file. |
| `update_media` | `mediaId`, `altText?`, `fileName?`                                    | Updates the library entry. Contents embed a copy, so they keep their old values; the result's `usedBy` lists them. |
| `delete_media` | `mediaId`, `force?`                                                   | Deletes the file and its entry. Refused with `code: "in_use"` (listing `usedBy`) while contents still embed it, unless `force: true`. The stdio server only checks its own app. |

Errors are returned as `{ error, code }`, with `code` one of `forbidden`,
`too_large`, `unsupported_type`, `not_found`, `in_use`, `invalid_arguments`,
`invalid_data`, `invalid_source_url`, `source_fetch_failed`, `invalid_patch`.
Uploads go to `CMS_STORAGE_BUCKET` (default `<CMS_PROJECT_ID>.firebasestorage.app`;
`CMS_STORAGE_HOST` targets the Storage emulator) and are authorized by
`storage.rules` (owner/editor).

Model tools (registered together with the write tools, but writes only
succeed when the configured account has the **owner** role — `firestore.rules`
rejects editor/other roles):

| Tool            | Input                | Behaviour                                                                    |
| --------------- | --------------------- | ----------------------------------------------------------------------------- |
| `create_model`  | `model`               | Create a new content model. `model` is the full definition (`uid`, `label`, `titleField`, `fields`, `defaultOrder?`, `schemaVersion?`); the uid must not already exist. |
| `update_model`  | `modelUid`, `model`   | Replace the model definition in full. The model uid and the type of any existing field cannot change (server-side validated); fields can be added or removed — removed fields' existing content data stays but is no longer shown. |
| `delete_model`  | `modelUid`            | Delete the model. Refused while any content items remain — delete them first with `delete_content`. |

## Register with an MCP client

### Claude Desktop (`claude_desktop_config.json`)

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

Read/write (adds a member account's credentials):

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

### Claude Code

```bash
claude mcp add bridgeui-cms \
  --env CMS_PROJECT_ID=your-firebase-project-id \
  --env CMS_SPACE_UID=your-space \
  --env CMS_APP_UID=your-app \
  -- npx -y @bridgeuidev/cms-mcp
```

Add `--env CMS_API_KEY=…`, `--env CMS_AUTH_EMAIL=…`, `--env
CMS_AUTH_PASSWORD=…` to enable writing.

## Security notes

- **Reads are public** (per `firestore.rules`); the read tools need no
  credentials.
- **Writes are authorized server-side by `firestore.rules`** via a real
  Firebase ID token. A non-member (or a role without write access) is denied by
  the rules, not just by this server.
- Prefer an account with the **editor** role (content/asset CRUD only) over an
  owner for the write credentials — least privilege.
- Credentials live in the MCP host's `env` block. Treat that config like any
  other secret; do not commit it. Anyone who can invoke the write tools can
  write to your space as that account.
- Content validation is client-side (as in the admin UI); `firestore.rules`
  remains the security boundary.

## License

[MIT](../../LICENSE)
