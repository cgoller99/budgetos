# JARVIS status

PR #190 (`946a62b`) is on production. Unauthenticated shell assets return 200 with correct types (`app.js` javascript, `app.css` css, `voice-commands.mjs` javascript, `silence.wav` audio/wav). HTML `/jarvis` still redirects to login. APIs stay 401 without Buxme admin session. Browser simulation at 390×844 confirmed asset/content-type behavior; physical iPhone confirmation is still required from the owner.

Autonomy: daily Vercel cron plus GitHub Actions `jarvis-autonomy-tick` (~15 min) when Actions secret `CRON_SECRET` matches Vercel. This agent cannot write GitHub Actions secrets (403). Durable `tickLockUntil` prevents overlapping ticks. AI uses API key or Vercel OIDC; $5 ceiling enforced in routing. Supabase `jarvis_state` holds research (406 examined, Phoenix retry, Sacramento next).

Connected: Resend, Stripe, Supabase. Missing via Guided setup: postal; Composio/inbox + From; Shopify `unungx-1m`; four Twilio values. Buy nothing.
