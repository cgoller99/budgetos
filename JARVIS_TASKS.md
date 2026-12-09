# JARVIS tasks

## Now

1. Autonomy: hosted ticks ignore the cooldown, skip a finished slot, recover an unfinished slot, and keep each finish. The 15-minute route no longer runs the long listing search before that tick, and the hosted breadth check is capped at 8 seconds. #229 is on production as of 2:47 PM ET. Production proof is still three consecutive stored finishes after 2:18 PM ET.
2. Customer acquisition uses the stored Vexora evidence flag. A DriveNest result does not mark that row as usable evidence.
3. Voice: neural audio plays on the element unlocked by the tap, with device British speech as the fallback. Finished is recorded only when playback reports the end. A device timeout stays Unconfirmed and does not open the microphone. Production proof still needs a signed-in Preview session that shows Finished.
4. Intelligence: conversation routes to `openai/gpt-6.2-sol` when the gateway answers. The next-action line says a saved research pass is not successful unless usable evidence is stored. A production reply has not been captured in this session because that would spend the shared ceiling.
5. Revenue: a research pass is successful only with usable evidence. An unsent Vexora offer requires that evidence. DriveNest shows the stored open-order count and still does not fulfill. Buxme stays "No video posted" until a publisher exists. Offers stay unsent.
6. The four frozen $10,000 paper books stay as they are. Do not refit them. A session on 3 Dec 2026 is complete only after 4:00 PM ET.

## Blocked until an existing credential is confirmed

Outreach send, reply inbox, phone calls, DriveNest publish, production neural playback, and a live stronger-model transcript. Confirm Production `CRON_SECRET` and AI Gateway OIDC on Vercel. Do not buy a plan, a mailbox, Twilio, inventory, or ads.

## Do not redo

#179–#200. Do not merge the older November Jarvis PRs (#127–#176, #114, #116, #131–#148, #158, #160). The hosted tick is a Vercel Schedule every 15 minutes. Do not make it more frequent, and do not buy infrastructure or enable real-money trading.

### Claude update, 8 Dec 2026 evening

- C1 -> PR #236. C5 (early return) was done by Claude in PR #237 so Dot is not blocked on it; Dot reviews instead.
- C8 (Dot): add `node --test apps/jarvis/test` to `.github/workflows/ci.yml` so Jarvis tests gate merges. Check the three package-dependent tests pass under `npm ci` first.
- C9 (ChatGPT can take): write the acceptance checklist for "autonomous around the clock" (three stored hosted ticks in a row, a signed-in voice Preview showing Finished, one evidence-backed Vexora prospect), and draft the Vercel usage questions for the owner.
- C10 (Claude, next): intelligence and voice review on a separate branch. Claude will read `brain.mjs`, `tools.mjs`, `routing.mjs` and the voice client for real defects before changing anything.
