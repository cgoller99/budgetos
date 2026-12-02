# JARVIS handoff

ChatGPT coordinates direction. Cursor implements in this repository. Claude may read these four files before editing. If a fact here disagrees with `public.jarvis_state` or the production response, the record wins. Update the status file after a hosted run instead of adding a second status document.

## Rules that stay in force

- Do not invent customers, emails sent, calls, revenue, supplier cost, downloads, or agent activity.
- Do not contact Atlanta Auto Diesel or Reynolds and Sons Automotive. Honor opt-outs. One recipient per email, with a postal address and STOP.
- Do not buy inventory, ads, subscriptions, or new infrastructure. Do not change banking or payment credentials.
- Phone calls go only to `JARVIS_VERIFIED_PHONE_NUMBER`, from 8 AM to 9 PM ET, after an approved deal is accepted.
- Keep the $5 daily model ceiling.
- Do not put secret values in git, chat, or these files.
- #198 through #202 are on main. Do not open a second trading implementation. Keep the $10,000 simulation branch separate from this conversation work.

## Where to edit

- Research and retry: `apps/jarvis/lib/discover.mjs`, `places.mjs`, and the research block in `app.mjs`.
- Accounts: `apps/jarvis/lib/vault.mjs` and Settings → Guided setup. Production env wins over a saved vault value.
- Phone and desktop UI: `apps/jarvis/public/app.js`, `app.css`, `hologram.mjs`.
- Tools / memory / personality: `apps/jarvis/lib/tools.mjs`, `brain.mjs`, `webSearch.mjs`. `routeJarvisTurn` in `routing.mjs` picks Sol, Astra, Claude Sonnet 5.5, or Luna. GPT-4o remains the fallback. Do not raise the $5 ceiling. Live voice is `openai/gpt-realtime-2` with semantic turn detection, a 20 cent reserve, and a 45 second cap. Do not remove that meter.
- Neural voice: `apps/jarvis/lib/app.mjs` `/api/speech` (default voice `fable`, speed from the slider). The client reuses one audio element unlocked on Talk or Send. `/api/voice/diagnostics` reports the last result and does not spend the cap. A failed provider response releases the reserved request.
- Do not edit `vercel.json` to make the cron hourly.

## Verification

Run the Jarvis tests under `apps/jarvis/test` that cover the files you change. For a phone change, sign in on a local server and check 390×844: no horizontal scroll, Close stays visible, and all five dock sections open. Desktop: sidebar navigation, hologram states, model router, agent panel, business cards, bottom activity. Production proof is a hosted check whose saved row matches the report.

## Current gap

#198–#202 are on main. The open conversation work routes Sol, Astra, Claude, and Luna by task and remaining budget, keeps GPT-4o as fallback, reads public pages, and lets a spoken reply run as long as the subject needs. Metered speech-to-speech is implemented and unproven against the live gateway: this machine got HTTP 401, and production is still on the older model. The tick workflow accepts `CRON_SECRET` or a GitHub OIDC token after deploy; it has never recorded a run, and this environment cannot dispatch it. Guided setup supplies postal/inbox/Shopify/Twilio. Mail send, owner calls, and DriveNest publish stay gated until those values exist. Neural playback on production is unproven until a signed-in Preview voice shows Finished playback. The $5 ceiling still pauses model calls. Track D revenue workflows continue without fabricated results.
