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
- The GitHub Actions schedule for `jarvis-autonomy-tick` is owned by `cursor[bot]` and has one recorded success: 2 Dec 2026 at 12:02 PM ET. The human-owned proposal schedule also does not deliver every 15 minutes on this public repository. The hosted tick is now a Vercel Schedule, `jarvis-priorities`, at `*/15 * * * *`, using the same GET route and `CRON_SECRET`. Paychecks stay once a day at 06:00 UTC. A run is recorded only after `lastHostedTick` is stored.
- Outreach, Buxme publishing, DriveNest publishing, and phone calls stay blocked until the owner completes Guided setup.
- Trading remains paper-only. Real money is forced off.

## Owner steps

1. [Vercel env vars](https://vercel.com/cgoller99s-projects/budgetos/settings/environment-variables) — confirm AI Gateway / OIDC for Production. Leave `JARVIS_ENABLE_NEURAL_SPEECH` unset. Leave `JARVIS_DAILY_SPEND_CENTS` and `JARVIS_MONTHLY_SPEND_CENTS` unset. A stored value above 300 or 3000 is ignored. It does not raise the ceiling.
2. [Run jarvis-autonomy-tick](https://github.com/cgoller99/budgetos/actions/workflows/jarvis-autonomy-tick.yml) from the Actions page. The repository token can authenticate. A log line `status=200` is the proof. The schedule fired once, on 2 Dec 2026 at 12:02 PM ET, and had not fired again by 12:06 PM ET on 3 Dec 2026.
3. Guided setup inside Jarvis Settings: postal address, inbox or Composio, Shopify token plus supplier cost, Twilio SID, token, from-number, and verified phone.
4. Sign in on production and use Preview voice. The diagnostics panel must show playback Finished, or the exact error.

Buy nothing. Do not contact Atlanta Auto Diesel or Reynolds and Sons Automotive.
