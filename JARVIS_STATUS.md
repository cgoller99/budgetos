# JARVIS status

PR #195 load fix and PR #196 activation restore are on production/main. ChatGPT live testing showed the model answering without operational tools (“cannot check integrations / business status”).

## This branch: tool-enabled agent

Jarvis chat/voice now uses structured tool calling against live handlers:

- System health, integrations, business desk
- Buxme/DriveNest authorized metrics (Stripe/Shopify reads)
- List/propose/review tasks, save unsent drafts, suggest workload
- Research customers (bounded OSM slice), review inbox, run work tick

The model is instructed to call tools before answering ops questions. It must not invent metrics or claim external actions completed.

## Owner blockers (unchanged)

1. Actions `CRON_SECRET` + one `jarvis-autonomy-tick` run for hosted autonomy.
2. Guided setup: postal, inbox/Composio, Shopify + cost, Twilio ×4.
3. Prove chat under the $5 ceiling with tool-backed answers after this deploys.

Buy nothing.
