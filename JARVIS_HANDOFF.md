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

Updated 3 Dec 2026 in the afternoon, ET. ChatGPT and Dot can review this file, `JARVIS_STATUS.md`, `JARVIS_TASKS.md`, and `JARVIS_ARCHITECTURE.md` without changing production. Cursor is the only writer. Do not paste secrets into chat.

- Active branch: `cursor/jarvis-tick-evidence-f8a2`, from `origin/main` at `f21410f` (merge of #224).
- Production at the start of this branch: `f21410f` (merge of #224) deployed to budgetos at 2:03 PM ET. `lastHostedResult` is live. The slot history in this branch is not. `https://buxme.co/jarvis` returned 200 at 1:53 PM ET. Unsigned `GET /api/cron/jarvis-priorities` returned 401.
- Completed on main: #222 `d2f1ba6` moved the hosted tick to Vercel `*/15`. #223 `61de8a3` lets approved tasks search public pages, counts Shopify open orders without customer details or a fulfillment call, and lists failed, rejected, and completed tasks. #224 `f21410f` stores `lastHostedResult` when a tick returns.
- This branch lets a cron or OIDC tick ignore `nextTickAt`, skips a 15-minute slot that already finished, reruns a slot that started and did not finish, and appends each finish to `settings.hostedResults`. Research is not successful from a scanned count. DriveNest needs a verified public supplier page, delivered cost, and shipping. Vexora needs a public listing and a checked website finding. Buxme needs a live subscription count, an owner-recorded source URL, and an authorized publisher. No publisher is connected, so Buxme stays unsuccessful. Local tests `hosted ticks ignore the cooldown` and `research is successful only when a business has usable evidence` passed. Three consecutive production finishes are not yet observed.
- Paper books stay frozen. No fill is recorded for an incomplete session. The Dec 3 bar is complete only after 4:00 PM ET.
- Outstanding blockers: Production `CRON_SECRET` and AI Gateway OIDC must already exist on Vercel. A new `lastHostedTick` after 2 Dec is not yet observed. Mail, calls, Shopify publish, and video publish stay off. There is no video or social publisher in this repository. Neural playback is unproven until a signed-in Preview voice shows Finished. Supplier availability, shipping, and a Buxme source URL are not invented.

## Current gap

The $3 daily and $30 monthly ceilings are on main. Routing can select Sol, Astra, Opus 5.5, and Luna, with GPT-4o and GPT-4o-mini as fallbacks. Purchased AI Gateway credits are required before a stronger model can answer in production. The historical simulation lost $43.74 across five books and $127.66 on the separate $10,000 book. Those losses stay. The hosted tick accepts `CRON_SECRET` or a GitHub OIDC token. Guided setup supplies postal, inbox, Shopify, and Twilio. Mail send, owner calls, and DriveNest publish stay gated until those values exist. Neural playback on production is unproven until a signed-in Preview voice shows Finished playback. Revenue work continues as unsent drafts until an authorized send exists.
