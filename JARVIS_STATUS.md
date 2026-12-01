# JARVIS status

Production load fix is in flight after iPhone reports that `/jarvis` stayed blank following PRs #187–#189. Root cause: shell assets (`app.js` / `app.css` / `voice-commands.mjs` / `silence.wav`) required the Buxme admin session; a delayed or missing cookie in iOS WebView turned those script requests into login HTML and the module failed to start.

Fix: public shell assets without auth; OIDC injected from the Next route; client boot shows Close + Retry with fetch timeouts and deferred autonomy ticks. Hosted autonomy adds GitHub Actions calls to the existing `jarvis-priorities` cron every ~15 minutes when `CRON_SECRET` is present in Actions secrets (no new paid scheduler; `vercel.json` stays daily).

Keep the $5 ceiling. Memory prefers Supabase. Connected: Resend, Stripe, Supabase. Missing via Guided setup: postal; Composio/inbox + From; Shopify `unungx-1m`; four Twilio values. Buy nothing.
