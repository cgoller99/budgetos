# JARVIS status

PR #195 is on production: public HTML shell, soft session, boot diagnostics, and the `app.js` phone-dock parse fix. Owner confirmed the interface loads. Soft session returns `{authenticated:false}` without private data; protected APIs stay 401 without Buxme admin.

This branch reintroduces closed PR #194 on top of that load fix: autonomy health on `/api/status`, iPhone one-field Guided setup, spoken reply shortening, owner alerts, and exact Actions `CRON_SECRET` instructions.

## Activation blockers (owner only)

This agent cannot write GitHub Actions secrets or dispatch workflows (API 403). Workflow `Jarvis autonomy tick` is already **active**. Exact steps:

1. Open https://vercel.com/cgoller99s-projects/budgetos/settings/environment-variables → reveal Production `CRON_SECRET` (do not paste into chat).
2. Open https://github.com/cgoller99/budgetos/settings/secrets/actions → New repository secret named `CRON_SECRET` with that value.
3. Optional: Actions secret `JARVIS_TICK_URL` = `https://buxme.co/api/cron/jarvis-priorities`.
4. Open https://github.com/cgoller99/budgetos/actions/workflows/jarvis-autonomy-tick.yml → Run workflow → Branch `main` → Run workflow.
5. Confirm the run log shows `status=200`. Schedule: minutes 5, 20, 35, 50.

Supabase `jarvis_state` still holds research memory. No hosted `nextTickAt`/`lastAutonomy` until Actions secret + first run, or until you tap Work now while signed in. Prove a chat after login under the $5 ceiling.

Connected: Resend, Stripe, Supabase. Missing via Guided setup: postal; Composio/inbox + From; Shopify `unungx-1m`; four Twilio values. Buy nothing.
