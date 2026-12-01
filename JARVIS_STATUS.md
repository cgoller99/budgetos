# JARVIS status

PR #192 (`c8a3c28`) is on production. Unauthenticated shell assets return 200 with correct types; HTML `/jarvis` redirects to login; APIs stay 401 without Buxme admin. Client includes research-aware Work now notices, supplier cost field, and Guided setup auto-advance. Physical iPhone confirmation is still required from the owner.

Autonomy: daily Vercel cron plus GitHub Actions `jarvis-autonomy-tick` (~15 min) when Actions secret `CRON_SECRET` matches Vercel. No Actions tick runs are visible yet — owner must set `CRON_SECRET` and may need to enable the workflow once. Durable `tickLockUntil` prevents overlapping ticks. Work now / hosted ticks run a bounded research slice, fulfill research/qualify titles, and persist unsent drafts. Guided setup save/test writes `settings.sources`. AI uses API key or Vercel OIDC; $5 ceiling enforced. Supabase `jarvis_state`: 406 examined, Phoenix retry, Sacramento next; tasks/drafts still empty until a hosted tick or Work now runs against production.

Connected: Resend, Stripe, Supabase. Missing via Guided setup: postal; Composio/inbox + From; Shopify `unungx-1m`; four Twilio values. Buy nothing.
