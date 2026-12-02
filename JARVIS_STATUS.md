# JARVIS status

`main` includes #197 through #202. JARVIS is not complete. This branch changes the conversation brain and is not on production until it is merged and deployed.

## Merged on main

- **#197** tool agent and load path
- **#198** paper-only crypto Trading Intelligence
- **#199** command center, hologram, British voice default, memory tools
- **#200** public hologram module so the command center can boot
- **#201** separate $1,000 US stock and ETF paper book
- **#202** voice playback path, Memory tab, Testing diagnostics

## Conversation brain (this branch)

Checked against the public AI Gateway catalog on 2 Dec 2026. The listed prices below match that catalog. This is not a finished intelligence overhaul. A live chat call from this machine, which has no gateway key and no Vercel login, returned HTTP 401. No GPT-6.2, Opus, or Claude reply was produced here. Production's ledger for 2 Dec 2026 shows one successful `openai/gpt-4o-mini` call and 2 cents of spend, so the deployed app can reach the gateway. This branch's Sol, Astra, and Opus routing is not what that call used.

- Conversation defaults to `openai/gpt-6.2-sol` ($2 / $10 per million tokens). A hard decision uses `openai/gpt-6.2-astra` ($8 / $40) when at least $1 of the daily ceiling remains. Research and coding start on `anthropic/claude-opus-5.5` ($4 / $20), then `anthropic/claude-sonnet-5.5`. Routine background notes use `openai/gpt-6-luna`. `openai/gpt-4o` is the fallback, then `openai/gpt-4o-mini`.
- GPT-6.2, Claude Opus 5.5, and Claude Sonnet 5.5 do not accept temperature. Those requests omit it.
- Typed replies may run to 1,400 tokens. Spoken replies follow the subject instead of a fixed sentence count, up to 700 tokens. The speech voice is still `fable`.
- Corrections are kept ahead of ordinary notes. The last 24 typed turns stay in context. No embedding service.
- `search_web` reads Wikipedia, DuckDuckGo, and up to two public pages through a reader proxy. `read_page` refuses private addresses. Nothing is contacted.
- Live speech-to-speech uses `openai/gpt-realtime-2` with semantic turn detection (`semantic-vad`, low eagerness, interrupt on barge-in). Typed replies still use fable. Each segment reserves up to 60 cents, renews automatically before the client secret expires, and carries the prior transcript into the next segment. The conversation ends when the owner stops it or the daily ceiling cannot hold another segment. The browser may open only `wss://ai-gateway.vercel.sh`.
- Gateway chat and speech send `ai-gateway-auth-method` so an OIDC bearer is not mistaken for an API key. The Jarvis route requests a fresh OIDC token on each call.
- The AI ceiling is $10 per day. Alerts are recorded at $5, $8, and $9. A new model call is refused when less than 25 cents remain. `JARVIS_DAILY_SPEND_CENTS` may set a lower cap, never a higher one. Astra is skipped when less than $1 remains.

## What is actually true

- Work Now runs a business pass when the owner is signed in. Drafts are not sent mail.
- Memory survives a new process when the store directory or Supabase `jarvis_state` is the same. A local disk store does not survive a production restart.
- The 15-minute GitHub Actions worker is active on main and has never recorded a run. Checked 2 Dec 2026, about 9:30 AM ET: zero workflow runs, and this environment cannot dispatch it or read Actions secrets. Production `nextTickAt` was still 8:52 AM ET and had not moved, so nothing was calling the tick then. The workflow now sends the production cron secret when it exists, and otherwise a GitHub OIDC token limited to this repository's tick workflow. The route accepts that token only after this branch is deployed. A fork or pull-request token is rejected.
- Outreach, Buxme publishing, DriveNest publishing, and phone calls stay blocked until the owner completes Guided setup.
- Trading remains paper-only. Real money is forced off.

## Owner steps

1. [Vercel env vars](https://vercel.com/cgoller99s-projects/budgetos/settings/environment-variables) — confirm AI Gateway / OIDC for Production. Leave `JARVIS_ENABLE_NEURAL_SPEECH` unset. Leave `JARVIS_DAILY_SPEND_CENTS` unset so the $10 ceiling applies. A value of 500 would keep the old $5 cap. Do not set it above 1000.
2. After this branch is deployed, [Run jarvis-autonomy-tick](https://github.com/cgoller99/budgetos/actions/workflows/jarvis-autonomy-tick.yml) once. The run can authenticate with the repository's GitHub token. `CRON_SECRET` in Actions remains valid and is no longer the only path. A log line `status=200` is the proof. The schedule has never fired on its own.
3. Guided setup inside Jarvis Settings: postal address, inbox or Composio, Shopify token plus supplier cost, Twilio SID, token, from-number, and verified phone.
4. Sign in on production and use Preview voice. The diagnostics panel must show playback Finished, or the exact error.

Buy nothing. Do not contact Atlanta Auto Diesel or Reynolds and Sons Automotive.
