# JARVIS handoff

ChatGPT coordinates direction. Cursor implements in this repository. Claude may read these four files before editing. If a fact here disagrees with `public.jarvis_state` or the production response, the record wins. Update the status file after a hosted run instead of adding a second status document.

## Rules that stay in force

- Do not invent customers, emails sent, calls, revenue, supplier cost, or downloads.
- Do not contact Atlanta Auto Diesel or Reynolds and Sons Automotive. Honor opt-outs. One recipient per email, with a postal address and STOP.
- Do not buy inventory, ads, subscriptions, or new infrastructure. Do not change banking or payment credentials.
- Phone calls go only to `JARVIS_VERIFIED_PHONE_NUMBER`, from 8 AM to 9 PM ET, after an approved deal is accepted.
- Keep the $5 daily model ceiling.
- Do not put secret values in git, chat, or these files.

## Where to edit

- Research and retry: `apps/jarvis/lib/discover.mjs`, `places.mjs`, and the research block in `app.mjs`.
- Accounts: `apps/jarvis/lib/vault.mjs` and Settings → Accounts. Production env wins over a saved vault value.
- Phone and desktop UI: `apps/jarvis/public/app.js` and `app.css`.
- Do not edit `vercel.json` to make the cron hourly.

## Verification

Run the Jarvis tests under `apps/jarvis/test` that cover the files you change. For a phone change, sign in on a local server and check 390×844: no horizontal scroll, Close stays visible, and all five dock sections open. Production proof is a hosted check whose saved row matches the report.

## Current gap

Activation stage: owner must copy Production `CRON_SECRET` into GitHub Actions secrets and Run `jarvis-autonomy-tick` once (workflow is already active; this agent gets 403 on secret write/dispatch). Guided setup on the phone is one field at a time with authorize links. Work now can research and leave unsent drafts without Actions. Mail, replies, owner calls, and DriveNest publish still wait on Guided values in `JARVIS_STATUS.md`.
