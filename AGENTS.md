# AGENTS.md

## Scope

HireProof (hireproof.tech) — Next.js app that audits suspicious job posts, recruiter messages, and job URLs and returns a Safe / Caution / High-Risk verdict with visible evidence. Solo Cursor-hackathon project under `Hackathons (Workspace)/Hackathon-HireProof` (canonical repo `Iron-Mark/Hackathon-HireProof`; resume mirror fork `mark-siazon/Hackathon-HireProof`). Read `docs/README.md` and `docs/branch-policy.md` before resuming work (`HANDOFF.md` retains an older 2026-08-04 local snapshot).

Keep the product story centered on employment fraud and job scams. Do not broaden it into a generic fraud/security platform, and do not claim ML, continuous learning, or in-house deepfake detection — none of that is implemented.

## Environment / Stack

- Node 24.x (`engines` in `package.json` and `.node-version`); npm with workspaces (`package-lock.json` is the only lockfile — a `pnpm-workspace.yaml` exists but there is no pnpm lockfile, so use npm).
- Next.js 16.4.6, React 19.3.1, TypeScript 6.0.3, Tailwind CSS 4.3.x.
- Workspaces: `sdk`, `integrations/n8n-nodes-hireproof`, `packages/hireproof-langchain`, `packages/hireproof-cli`.

## Key commands

| Task | Command |
|------|---------|
| Install | `npm install` |
| Dev server (port 3002) | `npm run dev` |
| Lint / typecheck (`tsc --noEmit`) | `npm run lint` |
| Build (postbuild patches SWC trace) | `npm run build` |
| Security dependency audit | `npm run audit:security` |
| Full regression suite | `npm run test:security` |
| Key wiring check | `node --test test/runtime-wiring.test.mjs` |
| Integrations validation | `npm run integrations:build && npm run integrations:test` |
| Live chat proof | `npm run proof:chat-live` |
| Register Discord slash commands | `npm run discord:commands` |
| CLI | `npm run cli` |

Discord "commands" means slash commands; default to global registration so they work in any installed server.

## Secrets / env

- `.env.example` is the canonical key list; local values load from `.env.local` (gitignored). Never print values.
- Sensitive key names include `AGENT_API_KEY`, `SESSION_SECRET`, `BYOK_ENCRYPTION_KEY`, `API_KEY_HASH_PEPPER`, `AI_GATEWAY_API_KEY`, `PANDEV_API_KEY` (optional last-resort server-side text-only claim extraction fallback wired in PR #234; never used for tool-calling loops or vision inputs), `SERPAPI_API_KEY`, `UPSTASH_REDIS_REST_URL`/`_TOKEN`, plus Slack/Discord/Telegram bot tokens and signing/webhook secrets, `ZERNIO_*` keys, and `CURSOR_*` keys.
- Hosted BYOK/provider-credential flows are security-sensitive: verify same-origin, session, rate-limit, and redaction behavior when touching them.

## Branch policy & deployment notes

- Canonical public URL: `https://hireproof.tech` (Vercel; `.vercel/` and `vercel.json` present).
- Raw Vercel deployment or `git-main` URLs can return `401 Unauthorized` from deployment protection while the public alias is healthy — check the alias and `npx vercel inspect <deployment-url>` before declaring production broken.
- Dual-branch flow (`docs/branch-policy.md`): open feature/fix PRs into `dev`, promote `dev` -> `main` with a merge commit, and let `.github/workflows/sync-main-to-dev.yml` sync `chore/sync-dev-with-main` back into `dev` via merge commit. Both `dev` and `main` enforce `enforce_admins: true` and require `lint-build-cursor-tests`, `branch-flow-guard`, `codeql-analyze (javascript-typescript)`, `CodeQL`, and `identity-guard`.

## Current status

- `origin/main` and `origin/dev` are synced and tree-identical through PR #242 / #243 (`f307a32` on `main`, `2b5696d` on `dev`); recheck refs before making branch claims.
- Recent maintenance includes the PanDev text-only claim extraction fallback (`#234`), dependency security overrides (`ws`, `dompurify`, `minimatch`, `cross-spawn`, `follow-redirects`), and weekly npm/Actions patch updates (`#241`).
- The honest-core and scoring work is implemented and documented in `docs/scoring-algorithm.md`, tests, and the archived Superpowers plans. Treat those plans as implementation history, not an open backlog.
- No known build blockers recorded; run `npm run lint`, `npm run audit:security`, `npm run test:security`, and `npm run build` fresh before reporting pass/fail.

Last guidance refresh: 2026-12-10 (branch refs, stack versions, lint, and dependency audit verified locally).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
