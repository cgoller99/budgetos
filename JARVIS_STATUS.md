# JARVIS status

PR #188 (`bf18657`) is on production. CI and Vercel Production – budgetos succeeded at 3:50 PM ET on December 1, 2026. Hosted at https://buxme.co/jarvis (`public.jarvis_state` id `current`). Cron stays `15 7 * * *` UTC and runs `runDayTick()` (queue + worker). Open dashboard posts `/api/work/tick` about every 15 minutes.

AI Gateway auth: `AI_GATEWAY_API_KEY` or Vercel OIDC (`@vercel/oidc` / `VERCEL_OIDC_TOKEN`). Keep the $5 daily ceiling. Memory prefers Supabase, then Redis, then local disk. Durable research is in Supabase (406 listings examined today, 11 leads, route toward Sacramento; Phoenix retry queued).

Connected: Resend, Stripe, Supabase. Missing via Guided setup only: postal address; Composio Gmail OAuth or agency inbox + From email; Shopify admin token for `unungx-1m`; four Twilio values. Buy nothing. Drafts and research are not sales or published content.

Owner proof still needed in the signed-in UI: Settings should show AI auth (oidc or api-key) and persistence `supabase`, then a real chat reply and a Work now tick across Agency / Buxme / DriveNest.
