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

## Claude, Stage 1 intelligence, 8 Dec 2026 (branch `claude/stage1-intelligence-20261208`)

**Verified (hosted-model-free, deterministic tests only).**
- Production is running commit `1264a52`, the head of open PR #235 (fail closed on unreadable paper state, remove idle Trading polling). It was deployed to Production from that branch and is NOT on `main`. Deploying `main` without #235 would roll that change back. Merge #235 before #236, #237 or this branch.
- `fede44c` is not in the repository, its branches, tags, GitHub deployments or commit search. `1264a52` and the 6 Dec commits (`686405a` Supabase egress cache, `87b5f55`, `890c504`) are the nearest candidates for the approved hotfix. Unconfirmed. The owner or Dot must name it.
- New `calculate_date` tool and `datemath.mjs`: exact Eastern-time day counts, weekdays, business days, next weekday. Refuses impossible dates. Holidays are skipped only when listed.
- The model prompt now states the current date and time. Before this it had no clock, so every deadline answer was a model guess.
- Memory retrieval ignores filler words and uses the last three owner turns, so "and when is that due?" finds the note named earlier. Ranking cost: 0.62 ms vs 0.66 ms per call at 2,000 notes (local micro-benchmark, not production).
- `think()` now returns `toolResults` (tool name and whether it returned ok), for accurate completed/failed reporting. Nothing in the UI reads it yet.
- 10 new tests in `stage1-intelligence.test.mjs`, expected values worked out by hand. Mutation-checked: removing the clock, ignoring recent turns, or always reporting ok each fails the intended test. `tools.test.mjs` now lists `calculate_date` in its exact tool list. Jarvis suite: 32 of 37 files pass; the 5 failures are the pre-existing ones (2 fixed by #236, 3 need `acorn` and `jose`).

**Not measured, and why.** No live model call was made, so reasoning quality against any ChatGPT-level bar is untested. A call spends the shared $3/$30 ceiling and needs approval. There is no CPU inference in this stack: inference runs through the AI Gateway, so "CPU" here means Vercel function CPU, covered by PR #237. Voice latency and interruption behaviour were not measured (needs a signed-in device).

**Voice, same branch (verified by unit tests with a fake socket and audio context only; NOT heard on a device).**
- Defect: when the owner talked over Jarvis, queued audio was stopped but chunks of the cancelled reply still in flight were played afterwards. Fix: audio is dropped for 700 ms after `speech-started` (`INTERRUPT_GUARD_MS`). A real new reply cannot start before the owner finishes speaking, so this should not clip one.
- Defect: the audio player kept every chunk it had ever played for the whole segment. Finished chunks are now released.
- Not done: the transcript carried into the next segment can include words the owner never heard because they were cut off. Latency was not measured. Neither the British voice nor the personality was changed. A signed-in device test is still the acceptance proof.
