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

- Unset chat, research, business, and coding routes now start at `openai/gpt-4o`. `openai/gpt-4o-mini` remains the fallback after a failure, and the model for background notes that already pass `model: "notes"`.
- Typed replies allow up to 1,400 tokens. Voice turns stay at 280 tokens and two or three spoken sentences. The speech voice is still `fable`.
- Up to eight relevant memories are placed in every model turn. Keyword match plus the latest notes. No embedding service.
- `search_web` reads Wikipedia and DuckDuckGo instant answers. It does not contact businesses. An empty result must be said plainly.
- The $5 daily ceiling and the request cap are unchanged. A typed conversation spends the cap faster because the model and the reply are larger.

## What is actually true

- Work Now runs a business pass when the owner is signed in. Drafts are not sent mail.
- Memory survives a new process when the store directory or Supabase `jarvis_state` is the same. A local disk store does not survive a production restart.
- The 15-minute GitHub Actions worker has not recorded a successful hosted run. It returns 403 until `CRON_SECRET` is copied into Actions.
- Outreach, Buxme publishing, DriveNest publishing, and phone calls stay blocked until the owner completes Guided setup.
- Trading remains paper-only. Real money is forced off.

## Owner steps

1. [Vercel env vars](https://vercel.com/cgoller99s-projects/budgetos/settings/environment-variables) — confirm AI Gateway / OIDC for Production. Leave `JARVIS_ENABLE_NEURAL_SPEECH` unset. Do not raise the $5 ceiling.
2. [GitHub Actions secrets](https://github.com/cgoller99/budgetos/settings/secrets/actions) — set `CRON_SECRET` to the Production value, then [Run jarvis-autonomy-tick](https://github.com/cgoller99/budgetos/actions/workflows/jarvis-autonomy-tick.yml) once. A log line `status=200` is the proof.
3. Guided setup inside Jarvis Settings: postal address, inbox or Composio, Shopify token plus supplier cost, Twilio SID, token, from-number, and verified phone.
4. Sign in on production and use Preview voice. The diagnostics panel must show playback Finished, or the exact error.

Buy nothing. Do not contact Atlanta Auto Diesel or Reynolds and Sons Automotive.
