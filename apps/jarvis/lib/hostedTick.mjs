export const HOSTED_SLOT_MS = 15 * 60 * 1000;
export const HOSTED_BREADTH_BUDGET_MS = 8000;

export function hostedSlot(now) {
  const time = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(time)) return "";
  return new Date(Math.floor(time / HOSTED_SLOT_MS) * HOSTED_SLOT_MS).toISOString();
}

export function isHostedTrigger(trigger) {
  return trigger === "cron-secret" || trigger === "github-oidc";
}

export function hostedDecision({ now, trigger = "", force = false, settings = {} } = {}) {
  const time = now instanceof Date ? now.getTime() : Number(now);
  const lockUntil = Date.parse(settings?.tickLockUntil || "");
  if (Number.isFinite(lockUntil) && lockUntil > time) {
    return { action: "skip", note: "Autonomy tick already running.", duplicate: false, slot: hostedSlot(time), hosted: isHostedTrigger(trigger), missed: 0, recoverUnfinished: false };
  }
  const hosted = isHostedTrigger(trigger);
  const slot = hostedSlot(time);
  const priorSlot = settings?.lastHostedSlot || "";
  const priorResult = settings?.lastHostedResult;
  const priorStart = settings?.lastHostedTick;
  const startedAt = Date.parse(priorStart?.at || "");
  const finishedAt = Date.parse(priorResult?.at || "");
  const finishedThisSlot = hosted
    && priorSlot === slot
    && priorResult?.finished === true
    && Number.isFinite(startedAt)
    && Number.isFinite(finishedAt)
    && finishedAt >= startedAt;
  if (hosted && !force && finishedThisSlot) {
    return { action: "skip", note: "This 15-minute slot already finished.", duplicate: true, slot, hosted, missed: 0, recoverUnfinished: false };
  }
  const due = !settings?.nextTickAt || Date.parse(settings.nextTickAt) <= time;
  if (!hosted && !due && !force) {
    return { action: "skip", note: "Next tick is not due yet.", duplicate: false, slot, hosted, missed: 0, recoverUnfinished: false };
  }
  const anchor = priorResult?.finished === true && Number.isFinite(finishedAt) ? finishedAt : startedAt;
  let missed = 0;
  if (hosted && Number.isFinite(anchor)) {
    const slots = Math.floor((time - anchor) / HOSTED_SLOT_MS);
    missed = Math.max(0, Math.min(8, priorResult?.finished === true ? slots - 1 : slots));
  }
  const recoverUnfinished = hosted && priorSlot === slot && priorResult?.finished !== true && Number.isFinite(startedAt);
  return { action: "run", note: "", duplicate: false, slot, hosted, missed, recoverUnfinished };
}
