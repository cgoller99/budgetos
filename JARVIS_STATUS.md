# JARVIS status

PR #192 (`c8a3c28`) is on production with research-aware Work now, unsent drafts, Guided source memory, and supplier cost. Docs #193 recorded that. This activation branch adds autonomy health on `/api/status`, iPhone one-field Guided setup, spoken reply shortening, and owner alerts.

## Activation blockers (owner only)

This agent cannot write GitHub Actions secrets or dispatch workflows (API 403). Workflow `Jarvis autonomy tick` is already **active**. Exact steps:

1. Open https://vercel.com/cgoller99s-projects/budgetos/settings/environment-variables → reveal Production `CRON_SECRET` (do not paste into chat).
2. Open https://github.com/cgoller99/budgetos/settings/secrets/actions → New repository secret named `CRON_SECRET` with that value.
3. Optional: Actions secret `JARVIS_TICK_URL` = `https://buxme.co/api/cron/jarvis-priorities`.
4. Open https://github.com/cgoller99/budgetos/actions/workflows/jarvis-autonomy-tick.yml → Run workflow → Branch `main` → Run workflow.
5. Confirm the run log shows `status=200`. Schedule: minutes 5, 20, 35, 50.

Shell assets remain 200 unauthenticated; HTML/APIs stay gated. Supabase `jarvis_state` still holds research (406 examined, Phoenix retry, Sacramento next). No hosted `nextTickAt`/`lastAutonomy` until Actions secret + first run, or until you tap Work now while signed in. AI usage day is stale (0 requests on 2026-11-30); prove a chat after login under the $5 ceiling.

Connected: Resend, Stripe, Supabase. Missing via Guided setup: postal; Composio/inbox + From; Shopify `unungx-1m`; four Twilio values. Buy nothing.
