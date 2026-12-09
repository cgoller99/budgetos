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

### Claude Stage 1, 8 Dec 2026

- C10 done in part: dates, clock, memory follow-ups, tool-result reporting (branch `claude/stage1-intelligence-20261208`). Not done: voice, planning, entity tracking beyond recent-turn retrieval.
- C11 (Dot): merge order is #235, then #236, #237 and Stage 1. All three of mine append to these files, so expect a trivial text conflict at the end of each.
- C12 (owner or Dot): identify `fede44c`. If it is `1264a52` (#235), say so and the item closes.
- C13 (Dot): surface `toolResults` in the dashboard so failed tool calls show as failed.
- C14 (ChatGPT): write 20 unseen multi-turn scripts (deadlines, corrections, follow-ups, a tool that fails) for a live-model run once the owner approves spend. Claude can score them against the expected facts.

- C15 (owner, on a phone): after Stage 1 is deployed, say something to Jarvis, then talk over his answer. Expect silence from the old reply immediately and no stale burst. Report what you hear, including any clipped start to his next reply.
- C16 (Claude, open): trim carried-over transcript to what was actually played; measure first-audio latency once a signed-in session is available.
