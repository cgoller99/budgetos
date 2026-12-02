# JARVIS status

Production (`https://buxme.co/jarvis`) currently runs through the load-fix + tool-agent line (#195–#197).

## Open PRs

- **#198** Trading Intelligence (paper-only) — owner approved prepare-for-merge; CI/Vercel green; security/isolation confirmed.
- **#199** Command-center redesign — includes Trading Intelligence nav (branch already contains #198). Prefer merging #198 then #199, or #199 alone if it supersedes.

## Command-center + trading (this line)

- Desktop OS shell + enlarged canvas hologram + mobile Command dock
- Trading Intelligence sidebar section (paper-only APIs; full desk `/jarvis/trading`)
- British **fable** neural TTS default-on when AI Gateway is connected (`JARVIS_ENABLE_NEURAL_SPEECH=0` forces device voice)
- Work Now / `run_work_tick` force a business pass (metrics, research, worker, demos, paper tick)
- 15s polling; memory + trading status tools; metrics/router/agents from live data or Unavailable

## Owner blockers (personal authorization only)

1. [Vercel env vars](https://vercel.com/cgoller99s-projects/budgetos/settings/environment-variables) — confirm AI Gateway / OIDC on Production (chat + neural voice). Optional `JARVIS_DAILY_REQUEST_CAP`. Keep $5 ceiling. Do not buy a plan.
2. [GitHub Actions secrets](https://github.com/cgoller99/budgetos/settings/secrets/actions) — set `CRON_SECRET` to the Production Vercel value, then [Run jarvis-autonomy-tick](https://github.com/cgoller99/budgetos/actions/workflows/jarvis-autonomy-tick.yml) once.
3. Guided setup inside Jarvis Settings: postal, inbox/Composio, Shopify + supplier cost, Twilio ×4.
4. Prove acceptance chat + tool commands on production after #199 deploy (signed-in owner session).
5. No real-money trading / leverage / paid market data without a new explicit request.

Buy nothing.
