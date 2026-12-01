# JARVIS status

## Critical load fix (this branch)

Root cause: `/jarvis` HTML required Buxme admin auth before any shell could paint. Cookie lag, auth timeouts, or non-admin sessions produced a login redirect or opaque failure instead of a usable UI. Assets alone returning 200 did not prove the app worked.

Fix: serve the HTML shell publicly (like `app.js`/`app.css`). Soft-check `/api/session` and `/api/health` without blocking the shell. Boot shows Shell → Session → Live data → Ready diagnostics. Live data loads per-endpoint so one failed API cannot prevent startup. Sensitive APIs stay admin-gated. Integrations (CRON_SECRET, Shopify, Twilio) are not required to open Jarvis.

## Production (pre-fix)

`main` still has #192/#193. Unauthenticated `/jarvis` still 303s to login until this fix deploys. Supabase `jarvis_state` memory remains. Buy nothing.
