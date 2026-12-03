# JARVIS architecture

## Runtime

`apps/jarvis` is a dependency-free Node app. Next mounts it at `/jarvis` through `app/jarvis/[[...path]]/route.ts` and `apps/jarvis/lib/mount.mjs`. The owner signs in with the Buxme admin session for christiangoller99@gmail.com. A local password exists only when `JARVIS_OWNER_PASSWORD` is set and Buxme access is not required.

The phone UI is `apps/jarvis/public/app.js`, `app.css`, and `hologram.mjs`. Widths at or below 899px use the five-section Command dock. Wider windows use the desktop OS shell (left sidebar + command grid + holographic core). The Capacitor iOS app loads `https://buxme.co`, so a production web deploy updates the phone without an App Store build when Swift is unchanged.

`app/jarvis/[[...path]]/route.ts` serves `app.js`, `app.css`, `voice-commands.mjs`, `hologram.mjs`, and `silence.wav` without the Buxme admin session so iOS WebView can boot the shell even when cookies are delayed. HTML and `/jarvis/api/*` still require admin auth. The client boot screen always exposes Close and Retry, uses fetch timeouts, polls live data about every 15s, and defers `/api/work/tick` until after the first successful paint. Sidebar changes paint immediately and do not start another full refresh. Chat tools in `tools.mjs` and `/api/memory` share the same store as workers. `/api/speech` accepts only real audio bytes from the gateway and `/api/voice/diagnostics` records that result without spending the cap. Trading adds a stored historical simulation (`simulation-results.json`) beside the two $1,000 paper books. A forward check can run once per Eastern day and only fills a frozen long after a completed daily bar newer than that test. Live brokerage adapters throw and stay disconnected.

## Memory

`apps/jarvis/lib/app.mjs` prefers Supabase `public.jarvis_state`, then Redis when Upstash or KV credentials exist, otherwise a local file. Production uses Supabase. Serverless disk is not durable. Redis is optional.

`settings.researchCursor` is the next city on the fixed United States route in `apps/jarvis/lib/places.mjs`. `settings.researchRetries` holds cities whose lookup did not respond, with an attempt count and `nextAt`. Backoff starts at 15 minutes and doubles, capped at 6 hours. The queue is capped at 20. A later hosted run tries due retries first, then continues the route.

Leads, drafts, tasks, logs, and runs live in the same document. Outreach, calls, and publishing read that document and the live environment. Secrets are not returned by `GET /api/integrations`.

## Schedule and guards

`GET /api/cron/jarvis-priorities` is a Vercel Schedule at `*/15 * * * *` and runs `runDayTick()`. That is the hosted worker. Hobby allows a 15-minute interval with up to 15 minutes of jitter, so do not schedule it more often. GitHub Actions `jarvis-autonomy-tick` remains a backup. Its public-repo schedule is owned by the last account that edited that file and has not been delivering every 15 minutes. The open dashboard may also post `/api/work/tick`. `runDayTick` sets durable `settings.tickLockUntil` inside the store update so overlapping runs skip instead of double-executing. A cron or OIDC trigger stores `settings.lastHostedTick` when the pass starts. The pass stores `settings.lastHostedResult` only after research, the worker, and the paper check have returned. A start without that result means the function did not finish. `GET /api/cron/jarvis-inbox` accepts the cron bearer or a single-use `x-jarvis-run` ticket stored in `public.jarvis_run_tickets`. Tickets are not a second scheduler. pg_cron and pg_net are not installed. Do not add a paid scheduler.

Model auth uses `AI_GATEWAY_API_KEY` when present, otherwise Vercel OIDC written into `VERCEL_OIDC_TOKEN` by the Next jarvis/cron routes via `getVercelOidcTokenSync`. The approved ceilings are $3 per day and $30 per month, with monthly alerts at $15, $25, and $28. A higher environment value is ignored.

Jarvis diffs stay at or under 12 files and 600 changed lines, with no deletions, binaries, or protected paths. The GitHub guard job runs only on `jarvis/` branches. Run `node scripts/jarvis-guard-diff.mjs` before opening a pull request.
