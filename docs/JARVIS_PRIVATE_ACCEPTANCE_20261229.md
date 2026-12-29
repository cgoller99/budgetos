# JARVIS private execution and memory acceptance — 2026-12-29 ET

Baseline: production reliability commit 3475314, deployment dpl_4Tw2Nv39EA54UC4famJrgxNY1jjp. Hosted scheduler tick observed at 14:00:42.900Z. Production current state 510311 characters; active paper book untouched.

New explicit voice/text commands:
- Run private task: Prepare a private Buxme campaign (equivalent Execute objective). Exact bounded campaign/checklist templates for Buxme, Vexora, DriveNest bypass the model; queue still checks owner, pairing, pause, scope, duplicate authorization, and signed completion.
- Check objective: <same exact objective> checks existing status without spending, dispatching, or approving.
- Recall memory: <search terms> retrieves only matching owner-bound approved notes and shows the signed Obsidian acknowledgement status; does not read other owners or legacy unbound records, call a model, or write state.

Tests: 23 targeted regression tests passed; 1 isolated acceptance test passed on Windows with real approved-notes21.mjs, temporary Markdown/SQLite vault, signed ack, wrong-owner and tamper rejection, idempotent save, visibility reconciliation, and cloud store restart. Synthetic owner/key/note only; no production memory modification. Run with JARVIS_APPROVED_NOTES_MODULE set to the installed worker module and JARVIS_TEST_ROOT to a temporary-safe directory for the full Windows round trip.

Live owner-bound notes still zero at initial inspection. Owner can use Remember that I prefer concise morning business reports in Glass, then Recall memory: morning after the Windows worker sync interval. Real physical voice and interruption still not user-verified. External send and publish controls unchanged. Native Shopify credentials and dedicated Vexora sender remain missing; existing Marketing draft requires exact owner approval. Internal usage estimate 1 cent today, 250 cents month; provider metrics API denied, installed CLI did not support requested metrics output. No provider AI generation performed during testing.
