# JARVIS status

Production (`https://buxme.co/jarvis`) currently runs through the load-fix + tool-agent line (#195–#197).

## Open PRs

- **#198** Trading Intelligence (paper-only) — owner approved prepare-for-merge; security/isolation/AI-spend isolation confirmed; expanded multi-TF research.
- **#199** Command-center redesign — includes Trading Intelligence nav (merged from #198). Prefer merging #198 then #199, or #199 alone if it supersedes.

## Command-center + trading (this line)

- Desktop OS shell + hologram + mobile Command dock
- Trading Intelligence sidebar section (paper-only APIs; full desk `/jarvis/trading`)
- British **fable** TTS path; 15s polling; memory + trading status tools
- Metrics/router/agents from live data or Unavailable

## Owner blockers (unchanged)

1. Actions `CRON_SECRET` + one `jarvis-autonomy-tick` run for hosted 24/7 autonomy.
2. Guided setup: postal, inbox/Composio, Shopify + cost, Twilio ×4.
3. `JARVIS_ENABLE_NEURAL_SPEECH=1` for neural British voice.
4. Prove acceptance commands + #197 tool chat on production after deploy.
5. No real-money trading / leverage / paid market data without a new explicit request.

Buy nothing.
