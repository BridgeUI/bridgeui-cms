# Maintenance Policy

[日本語版 / Japanese](MAINTENANCE.ja.md)

Policies for maintaining this project as open source. The design roadmap
itself lives in [DESIGN.md](DESIGN.md) (Japanese — the project's source of
truth).

Last updated: 2026-07-10

## Positioning

- **Audience**: personal to small-team websites. Scale optimization for huge
  datasets is a non-goal (DESIGN.md §2)
- **Distribution**: self-hosted only. No hosted SaaS is offered
- **Maintenance**: best-effort by an individual maintainer. No SLA

## Versioning and releases

- **npm package `@bridgeuidev/cms-client`**: semver. While on 0.x, minor
  releases may contain breaking changes (migration notes go in the README).
  Release procedure: bump version → `npm publish -w packages/client`
  (`prepublishOnly` builds; requires a 2FA OTP)
- **npm package `@bridgeuidev/cms-mcp`**: semver, same 0.x policy. Depends on
  `@bridgeuidev/cms-client` (published) and bundles `@portfolio-cms/schema`.
  Release procedure: bump version → `npm publish -w packages/mcp`
  (`prepublishOnly` builds; requires a 2FA OTP)
- **Admin UI / rules**: `main` is the latest stable. Self-hosters update at
  their own pace with `git pull` → `npm run build` → `firebase deploy`
- **Cloud Functions (`functions/`, remote MCP endpoint)**: not published to
  npm; self-hosters deploy with `firebase deploy --only functions,firestore`
  (the predeploy hook builds and bundles the workspace dependencies)
- **`packages/schema`**: internal (bundled into the client's dist). Not
  published separately

## Compatibility policy (most important)

1. **The content storage format (field JSON shapes) never changes**
   (DESIGN.md §11). Changes that break it are out of scope for this project
2. Changes to the **Firestore layout** (`spaces/{spaceId}/apps/{appId}/...`)
   are treated as major and must ship with a migration script
3. The **SDK surface** stays newt-client-js compatible
4. Rules changes require self-hosters to redeploy — call them out explicitly
   in changelogs/release notes

## Documentation languages

- README and the docs in `docs/` are **English-primary with Japanese
  mirrors** (`*.ja.md`). Update both when changing either
- **DESIGN.md is Japanese-only by design** — it is the historical design
  record and the source of truth for implementation sessions

## Personal / instance-specific data (public repo hygiene)

- **Never commit**: `scripts/export/` (real content and images),
  `admin/.env*` (except `.env.example`), service-account keys. All are
  gitignored — **do not loosen the gitignore**
- `.firebaserc` is instance-specific but not secret (project id only).
  Forks replace it via `firebase use`
- Docs must not contain instance-specific values (project ids, space names,
  personal URLs). Point readers at the admin's "Settings & Integration"
  screen instead
- Exceptions kept deliberately: the sample portfolio template in
  `packages/schema` and the SDK's deprecated `yuji/profile` fallback are
  artifacts of the original instance. **The fallback is scheduled for removal
  in v1** (see Known cleanups)
- DESIGN.md keeps the historical context (v0 began as a migration of the
  author's personal site). This is intentional

## Security

- Report vulnerabilities **privately** — GitHub Security Advisories (private
  vulnerability reporting) or direct contact with the maintainer — not public
  issues
- Especially: authorization bypasses in firestore.rules / storage.rules,
  spaceUid reservation takeovers, invitation-flow impersonation
- PRs that change rules must pass the emulator attack-case tests (the 21
  cases recorded in DESIGN.md §12)

## Issues / PR acceptance

- **Welcome**: bug fixes, rules hardening, Newt-migration compatibility
  improvements, documentation, and features aligned with the DESIGN.md
  roadmap (Phase 3: draft/published + delivery tokens, Phase 4: WYSIWYG, …)
- **Generally declined**: theming/rendering features that abandon headless,
  large-scale optimizations, billing/plan management (non-goals, DESIGN.md §2)
- Design-level changes should be proposed together with a DESIGN.md update
  (implementation follows that document)

## Known cleanups (accepted debt)

- The SDK/admin `yuji/profile` compatibility fallback and legacy URL
  redirects exist as a migration grace period for the original instance.
  **Remove in v1.0**
- The internal npm scope of `packages/schema` (`@portfolio-cms/schema`):
  harmless (never published) but will eventually be renamed to
  `@bridgeuidev/cms-schema`
- html fields render via `v-html` without sanitization (acceptable under the
  "only trusted members can write" premise, DESIGN.md §6). Revisit in Phase 4
  if the write surface widens

## Pre-publication checklist

- [x] `scripts/export/`, `.env*`, and debug logs are untracked and absent
      from git history (verified with `git log --all` on 2026-07-10 — no
      history rewrite needed)
- [ ] Make the GitHub repository public and enable private vulnerability
      reporting
- [x] Set the repository description / topics (done 2026-07-10 via gh CLI)
- [ ] Confirm the npm package's `repository` URL matches the public repo
