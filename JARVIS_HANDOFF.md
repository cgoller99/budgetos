# JARVIS handoff

ChatGPT coordinates direction. Cursor implements in this repository. Claude may read these four files before editing. If a fact here disagrees with `public.jarvis_state` or the production response, the record wins. Update the status file after a hosted run instead of adding a second status document.

## Rules that stay in force

- Do not invent customers, emails sent, calls, revenue, supplier cost, downloads, or agent activity.
- Do not contact Atlanta Auto Diesel or Reynolds and Sons Automotive. Honor opt-outs. One recipient per email, with a postal address and STOP.
- Do not buy inventory, ads, subscriptions, or new infrastructure. Do not change banking or payment credentials.
- Phone calls go only to `JARVIS_VERIFIED_PHONE_NUMBER`, from 8 AM to 9 PM ET, after an approved deal is accepted.
- The approved ceilings are $3 per day and $30 per month. Target $1 per day. Monthly alerts are $15, $25, and $28. Do not set `JARVIS_DAILY_SPEND_CENTS` above 300 or `JARVIS_MONTHLY_SPEND_CENTS` above 3000. Higher values are ignored. The budget is for model calls only.
- Do not put secret values in git, chat, or these files.
- #198 through #208 are on main once this trading record is merged. The historical simulation does not reset the $1,000 paper books. Do not open a second trading implementation. Real money stays off.

## Where to edit

- Research and retry: `apps/jarvis/lib/discover.mjs`, `places.mjs`, and the research block in `app.mjs`.
- Accounts: `apps/jarvis/lib/vault.mjs` and Settings → Guided setup. Production env wins over a saved vault value.
- Phone and desktop UI: `apps/jarvis/public/app.js`, `app.css`, `hologram.mjs`.
- Tools / memory / personality: `apps/jarvis/lib/tools.mjs`, `brain.mjs`, `webSearch.mjs`. `routeJarvisTurn` in `routing.mjs` picks Sol for conversation, Astra for a hard decision while the day is under the $1 target, Opus 5.5 for research and coding until that target, and Luna for routine background notes. GPT-4o remains the fallback. Do not raise the daily ceiling above $3 or the monthly ceiling above $30. Live voice is `openai/gpt-realtime-2` with semantic turn detection. Segments renew and keep the transcript. Do not remove that meter.
- Neural voice: `apps/jarvis/lib/app.mjs` `/api/speech` (default voice `fable`, speed from the slider). The client reuses one audio element unlocked on Talk or Send. `/api/voice/diagnostics` reports the last result and does not spend the cap. A failed provider response releases the reserved request.
- The hosted tick is the Vercel Schedule `jarvis-priorities` at `*/15 * * * *`. Do not make that interval shorter than 15 minutes, and do not add a paid scheduler.

## Verification

Run the Jarvis tests under `apps/jarvis/test` that cover the files you change. For a phone change, sign in on a local server and check 390×844: no horizontal scroll, Close stays visible, and all five dock sections open. Desktop: sidebar navigation, hologram states, model router, agent panel, business cards, bottom activity. Production proof is a hosted check whose saved row matches the report.

## Current gap

The $3 daily and $30 monthly ceilings are on main. Routing can select Sol, Astra, Opus 5.5, and Luna, with GPT-4o and GPT-4o-mini as fallbacks. The free tier has completed GPT-4o-mini and refused GPT-6 Luna. Purchased AI Gateway credits are required before a stronger model can take a trading decision. The historical simulation lost $43.74 across five books and $127.66 on the separate $10,000 book. The tick workflow accepts `CRON_SECRET` or a GitHub OIDC token. The schedule's first success was 2 Dec 2026 at 12:02 PM ET, `status=200 via=github-oidc`. Guided setup supplies postal, inbox, Shopify, and Twilio. Mail send, owner calls, and DriveNest publish stay gated until those values exist. Neural playback on production is unproven until a signed-in Preview voice shows Finished playback. Track D revenue workflows continue without fabricated results.
