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

- Active branch: `cursor/jarvis-vexora-row-f8a2`, from `origin/main` at `445f366` (merge of #229).
- Production: #229 `445f366` deployed to budgetos at 2:47 PM ET. At 2:49 PM ET `https://buxme.co/jarvis` returned 200 and an unsigned worker call returned 401. The hosted time-budget change is server-side, so it is not in the public script. Three consecutive production finishes after 2:18 PM ET are not yet observed from this environment.
- Completed on main: #222 `d2f1ba6` moved the hosted tick to Vercel `*/15`. #223 `61de8a3` lets approved tasks search public pages, counts Shopify open orders without customer details or a fulfillment call, and lists failed, rejected, and completed tasks. #224 `f21410f` stores `lastHostedResult` when a tick returns.
- #225 `f5aed01` lets a cron or OIDC tick ignore `nextTickAt`, skips a finished 15-minute slot, reruns an unfinished slot, and appends each finish to `settings.hostedResults`. Research is not successful from a scanned count.
- #226 `b63ac6e` keeps an unsent Vexora offer only when the prospect has a public listing and a checked website finding. DriveNest stores the open-order count, including zero. Marketing stays "No video posted".
- #227 `b28883c` shows the stored open-order count as Open orders. Device speech is Finished only when the browser reports the end. A timeout is Unconfirmed and does not start the microphone. That copy is on production. Neural playback is still unproven until a signed-in Preview voice shows Finished.
- #228 `cf56a5c` tells the next-action line that a saved research pass is not successful unless usable evidence was stored. The subscription count is labeled Subscriptions. That deploy is live.
- #229 keeps the 15-minute route from running the long listing search and the day tick's listing search in the same invocation. The hosted paper check uses an 8 second breadth budget so the finish can be stored inside the 60 second function limit. The frozen books and the 80 percent coverage rule are unchanged.
- This branch stores Vexora evidence separately. Customer acquisition says Usable evidence only when that Vexora flag is true. A DriveNest sourcing result no longer lights that row.
- Paper books stay frozen. No fill is recorded for an incomplete session. The Dec 3 bar is complete only after 4:00 PM ET.
- Outstanding blockers: Production `CRON_SECRET` and AI Gateway OIDC must already exist on Vercel. A new `lastHostedTick` after 2 Dec is not yet observed. Mail, calls, Shopify publish, and video publish stay off. There is no video or social publisher in this repository. Neural playback is unproven until a signed-in Preview voice shows Finished. Supplier availability, shipping, and a Buxme source URL are not invented.

## Current gap

The $3 daily and $30 monthly ceilings are on main. Routing can select Sol, Astra, Opus 5.5, and Luna, with GPT-4o and GPT-4o-mini as fallbacks. Purchased AI Gateway credits are required before a stronger model can answer in production. The historical simulation lost $43.74 across five books and $127.66 on the separate $10,000 book. Those losses stay. The hosted tick accepts `CRON_SECRET` or a GitHub OIDC token. Guided setup supplies postal, inbox, Shopify, and Twilio. Mail send, owner calls, and DriveNest publish stay gated until those values exist. Neural playback on production is unproven until a signed-in Preview voice shows Finished playback. Revenue work continues as unsent drafts until an authorized send exists.

## Claude handoff, 8 Dec 2026

- Branch `claude/store-injected-clock-20261208` (commit pending push, see STATUS) contains the only code change. Review the `store.mjs` and `app.mjs` diff.
- Claude cannot push yet. If the owner installs the Claude GitHub App, Claude will push and open the PR. Otherwise Dot can pull the patch from the owner's copy.
- Claude has no production, Vercel, Supabase or Stripe access. Treat every production statement as unverified until a signed-in check records it.
- Next for Claude: review Dot's C5 and C6, then draft the C3/C4 proposals with numbers once the owner supplies the Vercel usage data.
- Stage 2 trading stays locked. The 20 Dec frozen forward test is untouched. Nothing in this branch touches trading, payments, auth or customer data.
