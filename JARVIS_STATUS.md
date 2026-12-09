# JARVIS status

Production (`https://buxme.co/jarvis`) includes the Trading Intelligence dashboard through the 3 Dec 2026 merge `0cb4bfb`. JARVIS is not complete. An unsigned health check at 12:06 PM ET on 3 Dec 2026 returned `persistence: supabase`. The trading data API still requires a Buxme sign-in.

## Merged on main

- **#197** tool agent and load path
- **#198** paper-only crypto Trading Intelligence
- **#199** command center, hologram, British voice default, memory tools
- **#200** public hologram module so the command center can boot
- **#201** separate $1,000 US stock and ETF paper book
- **#202** voice playback path, Memory tab, Testing diagnostics

## Historical simulation

The December 1 walk-forward is preserved in `JARVIS_TRADING.md`. Five $2,000 books lost $43.74 and a separate $10,000 book lost $127.66. Those results were not replaced. Four frozen $10,000 forward paper books are open and were not refit. On 3 Dec 2026 before 4:00 PM ET, no completed session after December 2 existed, so no forward fill was recorded. The owner verified the Trading Intelligence page. The hosted worker has not yet written that next completed session.

## Conversation brain

Checked against the public AI Gateway catalog on 2 Dec 2026. The listed prices below match that catalog. Production can reach the gateway with OIDC. Credits were purchased after the free tier refused `openai/gpt-6-luna`. This audit did not spend a new model call, so a fresh production reply was not captured on 3 Dec 2026. When the gateway is disconnected or every model fails, chat returns the failure reason. It does not invent a personality reply. The $3 and $30 ceilings stay in code.

- Conversation defaults to `openai/gpt-6.2-sol` ($2 / $10 per million tokens). A hard decision uses `openai/gpt-6.2-astra` ($8 / $40) while today's spend is under the $1 target and the month is on that pace. After that, the decision stays on Sol. Research and coding start on `anthropic/claude-opus-5.5` ($4 / $20), then `anthropic/claude-sonnet-5.5`, and drop to Sonnet once the $1 target is passed. Routine background notes use `openai/gpt-6-luna`. `openai/gpt-4o` is the fallback, then `openai/gpt-4o-mini`.
- GPT-6.2, Claude Opus 5.5, and Claude Sonnet 5.5 do not accept temperature. Those requests omit it.
- Typed replies may run to 1,400 tokens. Spoken replies follow the subject instead of a fixed sentence count, up to 700 tokens. The speech voice is still `fable`.
- Corrections are kept ahead of ordinary notes. The last 24 typed turns stay in context. No embedding service.
- `search_web` reads Wikipedia, DuckDuckGo, and up to two public pages through a reader proxy. `read_page` refuses private addresses. Nothing is contacted.
- Live speech-to-speech uses `openai/gpt-realtime-2` with semantic turn detection (`semantic-vad`, low eagerness, interrupt on barge-in). Typed replies still use fable. Each segment reserves up to 60 cents, renews automatically before the client secret expires, and carries the prior transcript into the next segment. The conversation ends when the owner stops it or the daily ceiling cannot hold another segment. The browser may open only `wss://ai-gateway.vercel.sh`.
- Gateway chat and speech send `ai-gateway-auth-method` so an OIDC bearer is not mistaken for an API key. The Jarvis route requests a fresh OIDC token on each call.
- The approved ceilings are $3 per day and $30 per month. The target is $1 per day. Monthly alerts are recorded at $15, $25, and $28. A new model call is refused when less than 25 cents remain under either ceiling. Voice, speech, model calls, research, and background tasks share one ledger. The monthly total survives the day change. `JARVIS_DAILY_SPEND_CENTS` and `JARVIS_MONTHLY_SPEND_CENTS` may set a lower cap. A higher or invalid value is ignored and reported. It cannot raise the ceiling.

## What is actually true

- Work Now runs a business pass when the owner is signed in. Drafts are not sent mail.
- Memory survives a new process when the store directory or Supabase `jarvis_state` is the same. A local disk store does not survive a production restart.
- GitHub Actions `jarvis-autonomy-tick` is owned by `cursor[bot]` and has one recorded success: 2 Dec 2026 at 12:02 PM ET. The human-owned proposal schedule also does not deliver every 15 minutes. The hosted clock is the Vercel Schedule `jarvis-priorities` at `*/15 * * * *`, on production since the budgetos deploy at 1:46 PM ET on 3 Dec 2026. An unsigned call returned 401 at 1:53 PM ET. A cron or OIDC tick ignores `nextTickAt`. A finished 15-minute slot is not run twice. An unfinished slot is recovered. Each finish is kept in `hostedResults` and `lastHostedResult`. A scanned listing is not a successful research result. No new production `lastHostedTick` after 2 Dec had been read by 2:04 PM ET.
- Outreach, Buxme publishing, DriveNest publishing, and phone calls stay blocked until the owner completes Guided setup.
- Trading remains paper-only. Real money is forced off.

## Owner steps

1. [Vercel env vars](https://vercel.com/cgoller99s-projects/budgetos/settings/environment-variables) — confirm Production `CRON_SECRET` exists and AI Gateway / OIDC is linked. Do not paste either value into chat. Leave `JARVIS_ENABLE_NEURAL_SPEECH`, `JARVIS_DAILY_SPEND_CENTS`, and `JARVIS_MONTHLY_SPEND_CENTS` unset. A stored spend value above 300 or 3000 is ignored.
2. #225 through #229 are on production. The budgetos deploy of `445f366` finished at 2:47 PM ET. At 2:49 PM ET `https://buxme.co/jarvis` returned 200 and the unsigned worker route returned 401. Three consecutive `hostedResults` rows after 2:18 PM ET are the reliability proof. They were not readable from this environment. One GitHub run is not that proof.
3. Guided setup inside Jarvis Settings: postal address, inbox or [Composio](https://app.composio.dev/auth_apps), Shopify admin token for `unungx-1m`, the delivered cost and shipping already paid, a public supplier page, and a Buxme footage or screenshot URL if one already exists. Twilio only if that account already exists. Do not buy a publisher.
4. Sign in on production, send one chat, and open Preview voice. The diagnostics panel must show playback Finished, or the exact error.

Buy nothing. Do not contact Atlanta Auto Diesel or Reynolds and Sons Automotive.

## Claude audit, 8 Dec 2026 (verified from a fresh clone at `890c504`; no Vercel, Supabase or production access)

**Access.** Claude can read and clone `cgoller99/budgetos`. A push check at attach time was refused ("Claude GitHub App not installed for this org"). Work is committed on `claude/store-injected-clock-20261208`; it is not on GitHub until the owner installs the Claude GitHub App or someone pushes the branch.

**Baseline.** `node --test` on each of the 36 files in `apps/jarvis/test`: 31 passed, 5 failed.
- `breadth-forward`, `dashboard-client` (missing `acorn`) and `github-oidc` (missing `jose`) fail only because `npm install` is blocked in the Claude sandbox. They are not code failures. CI runs `npm ci`. Unverified here.
- `realtime-voice` and `voice-memory` failed on a real defect in test setup: `store.mjs` normalized spend with the real clock while the app and tests inject a clock. Tests that mock 1–2 Dec stopped passing once the real date moved on. Production uses one clock, so the $3/$30 meter is not affected. Fixed on the branch; 33 of 36 pass afterwards, the remaining 3 being the missing-package ones.
- Not run: the root `test:*` calculation suite and `next build` (no `node_modules`, no install). CI covers them. Unverified here.

**Hotfix `fede44c`.** Not found. `git cat-file`, a fetch by SHA, `GET /repos/cgoller99/budgetos/commits/fede44c` (422) and the branch list all fail to find it. It may live in another repo, an unpushed branch or a Vercel-only deploy. Nothing here can preserve or verify it until the owner says where it is.

**Load on the Buxme project (read from code, not measured).**
1. Vercel Schedule `jarvis-priorities` runs every 15 minutes: 96 calls a day, each `maxDuration = 60`. Each call runs an inbox check plus `runDayTick` inside the same Vercel project and plan as Buxme.
2. GitHub Actions `jarvis-autonomy-tick` calls the same URL at :05, :20, :35 and :50: another 96 requests a day. Each pays for auth and a token exchange before the slot check can skip it. A slot is skipped only after a finish is stored.
3. The open dashboard also posts `/api/work/tick` and polls about every 15 seconds.
4. `npm run build` runs three AI paper-study scripts before `next build`. They only act on a production build and skip when the study version is already recorded, but they add network calls and time to every production build, and each may spend up to 200 cents of the shared ledger.
5. The 9 Dec restriction. Claude cannot read the Vercel dashboard. The cause is unknown. Items 1–4 are the likely candidates, not a diagnosis. The owner should paste the exact Vercel notice and the usage graph.

**Not changed.** Cron schedule, `package.json` build script, deployment settings and anything touching payments, auth or customer data. Those need approval.
