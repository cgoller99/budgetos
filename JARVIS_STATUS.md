# JARVIS status

Production (`https://buxme.co/jarvis`) currently runs through the load-fix + tool-agent line (#195–#197). Trading Intelligence remains on PR #198 and must not merge without explicit approval.

## This branch: command-center redesign + intelligence glue

Track A–C progress on `cursor/jarvis-command-center-f8a2`:

- Desktop OS shell with permanent left sidebar (Command Center through Settings).
- Canvas holographic core with idle/listening/thinking/speaking/researching/executing/waiting/offline states driven by real orb/system activity.
- Mobile Command-first layout preserved (Command / Activity / Businesses / Inbox / Settings) with hologram + composer.
- Live metrics, model router, and agent panels read from desk/status/services — unavailable when disconnected (no hardcoded reference numbers).
- Polling slowed to 15s; hologram rebinds without blocking; button `:active` feedback under 100ms intent.
- Neural speech defaults to authorized **fable** British TTS voice (override via `JARVIS_SPEECH_VOICE`); browser fallback prefers `en-GB` male voices. Rate/volume adjustable in Settings.
- Tool surface extended with durable `remember_fact` / `recall_memory` against shared `state.memory`.
- Personality prompt tightened for composed British ops assistant behavior; still must call tools and never invent results.

## Owner blockers (unchanged)

1. Actions `CRON_SECRET` + one `jarvis-autonomy-tick` run for hosted 24/7 autonomy.
2. Guided setup: postal, inbox/Composio, Shopify + cost, Twilio ×4.
3. `JARVIS_ENABLE_NEURAL_SPEECH=1` on production for neural British voice (uses existing AI Gateway + $5 cap).
4. Prove acceptance commands after deploy with tool-backed answers.

Buy nothing. Do not merge trading without approval.
