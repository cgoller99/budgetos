# JARVIS status

PR #187 (`fbdf445`) is on production. CI and Vercel Production – budgetos succeeded at 3:18 PM ET on December 1, 2026. Hosted at https://buxme.co/jarvis (`public.jarvis_state` id `current`). Cron stays `15 7 * * *` UTC and now also runs the Jarvis autonomy tick (queue + worker) without an hourly schedule.

Follow-up branch enables real AI Gateway auth via `AI_GATEWAY_API_KEY` or Vercel OIDC (`@vercel/oidc` / `VERCEL_OIDC_TOKEN`), keeps the $5 ceiling, prefers Supabase over Redis for durable memory, reassesses the day plan when the queue is idle across hour buckets, and upgrades the phone composer, orb states, conversation history, and accurate AI online status.

Connected: Resend, Stripe, Supabase. Missing via Guided setup only: postal address; Composio Gmail OAuth or agency inbox + From email; Shopify admin token for `unungx-1m`; four Twilio values. Buy nothing. Drafts and research are not sales or published content.

Memory prefers Supabase `jarvis_state`, then Redis, then local disk. Autonomy uses daily cron `runDayTick()` plus client `/api/work/tick` (~15 min). AI auth: API key or Vercel OIDC. Do not edit vercel.json for hourly cron.
