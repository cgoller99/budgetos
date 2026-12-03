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
- The hosted tick is the Vercel Schedule `jarvis-priorities` at `*/15 * * * *`. Do not make that interval shorter than 15 minutes, and do not add a paid scheduler. Do not edit `.github/workflows/jarvis-proposals.yml`. That schedule's actor is the owner.

## Verification

Run the Jarvis tests under `apps/jarvis/test` that cover the files you change. For a phone change, sign in on a local server and check 390×844: no horizontal scroll, Close stays visible, and all five dock sections open. Desktop: sidebar navigation, hologram states, model router, agent panel, business cards, bottom activity. Production proof is a hosted check whose saved row matches the report.

## Review sheet

Updated 3 Dec 2026 at 1:56 PM ET. ChatGPT can review this file, `JARVIS_STATUS.md`, `JARVIS_TASKS.md`, and `JARVIS_ARCHITECTURE.md` without changing production. Cursor is the only writer. Do not paste secrets into chat.

- Active branch: `cursor/jarvis-handoff-ops-f8a2`, from `origin/main` at `61de8a3`.
- Production before this branch: `61de8a3` (merge of #223) deployed to budgetos at 1:50 PM ET. `https://buxme.co/jarvis` returned 200. `https://buxme.co/jarvis/app.js` contained the recorded-results copy. Unsigned `GET /api/cron/jarvis-priorities` returned 401.
- Completed on main: #222 `d2f1ba6` moved the hosted tick to Vercel `*/15`. #223 `61de8a3` lets approved tasks search public pages, counts Shopify open orders without customer details or a fulfillment call, and lists failed, rejected, and completed tasks.
- This branch stores `settings.lastHostedResult` when a tick returns. The dashboard says the pass finished, or that a start has no stored finish. Tests: `status exposes autonomy health` and `the dashboard client keeps voice` passed on 3 Dec 2026.
- Paper books stay frozen. No fill is recorded for an incomplete session. The Dec 3 bar is complete only after 4:00 PM ET.
- Outstanding blockers: Production `CRON_SECRET` and AI Gateway OIDC must already exist on Vercel. A new `lastHostedTick` after 2 Dec is not yet observed. Mail, calls, Shopify publish, and video publish stay off until Guided setup has the postal address, inbox, Shopify token, and an already-authorized publisher. There is no video or social publisher in this repository. Neural playback is unproven until a signed-in Preview voice shows Finished.

## Current gap

The $3 daily and $30 monthly ceilings are on main. Routing can select Sol, Astra, Opus 5.5, and Luna, with GPT-4o and GPT-4o-mini as fallbacks. Purchased AI Gateway credits are required before a stronger model can answer in production. The historical simulation lost $43.74 across five books and $127.66 on the separate $10,000 book. Those losses stay. The hosted tick accepts `CRON_SECRET` or a GitHub OIDC token. Guided setup supplies postal, inbox, Shopify, and Twilio. Mail send, owner calls, and DriveNest publish stay gated until those values exist. Neural playback on production is unproven until a signed-in Preview voice shows Finished playback. Revenue work continues as unsent drafts until an authorized send exists.
