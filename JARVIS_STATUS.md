# JARVIS status

PR #191 (`7183f5b`) is on production with durable `tickLockUntil`. Unauthenticated shell assets still return 200 with correct types; HTML `/jarvis` redirects to login; APIs stay 401 without Buxme admin. Physical iPhone confirmation is still required from the owner.

Autonomy: daily Vercel cron plus GitHub Actions `jarvis-autonomy-tick` (~15 min) when Actions secret `CRON_SECRET` matches Vercel. This agent cannot write Actions secrets (403). Work now / hosted ticks now run a bounded research slice, fulfill research/qualify task titles with real local work, and persist unsent Buxme/DriveNest/agency drafts. Guided setup save/test writes `settings.sources`. Owner can record DriveNest supplier cost for margin from facts only. AI uses API key or Vercel OIDC; $5 ceiling enforced. Supabase `jarvis_state` holds research (406 examined, Phoenix retry, Sacramento next).

Connected: Resend, Stripe, Supabase. Missing via Guided setup: postal; Composio/inbox + From; Shopify `unungx-1m`; four Twilio values. Buy nothing.
