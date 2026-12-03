import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../lib/app.mjs";
import { chooseNext } from "../lib/planner.mjs";
import { createTask, reviewTask } from "../lib/worker.mjs";

test("a reply waits on Christian before any approved work runs", () => {
  const choice = chooseNext({
    drafts: [{ status: "needs-christian", title: "Reply to Northline Dental" }],
    tasks: [{ status: "approved", risk: "low", title: "Prepare notes" }],
    issues: [{ status: "open", title: "Late shipment" }],
  }, new Date("2026-11-26T12:00:00Z"));
  assert.equal(choice.action, "reply");
  assert.match(choice.summary, /Nothing will be sent/);
  const route = chooseNext({ settings: { researchCursor: 7 } }, new Date("2026-12-01T13:00:00Z"));
  assert.equal(route.action, "check-inbox");
  assert.match(route.summary, /Marietta, Georgia/);
  assert.match(route.summary, /Nothing will be sent/);
});

test("the daily check completes approved work and does not repeat it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-next-"));
  const app = createApp({ dataDir: dir, env: {}, now: () => Date.parse("2026-12-01T16:00:00Z") });
  await app.store.update("2026-12-01", state => {
    const task = createTask(state, { title: "Prepare scanner notes", business: "drivenest", detail: "Red V410. Supplier cost is unknown." }, {});
    reviewTask(state, task.id, "approved");
  });
  const first = await app.collectInbox();
  const second = await app.collectInbox();
  assert.equal(first.run.action, "approved");
  assert.equal(first.sent, false);
  assert.ok(first.worker.completed.length >= 1);
  assert.ok((first.checks?.autonomy?.created ?? 0) >= 1);
  assert.equal(second.checks?.autonomy?.created ?? 0, 0);
  const saved = await app.store.read("2026-12-01");
  const scanner = saved.tasks.find(task => task.title === "Prepare scanner notes");
  assert.equal(scanner.status, "completed");
  assert.deepEqual(scanner.externalSideEffects, []);
  assert.ok(saved.tasks.filter(task => task.status === "completed").length >= 1);
  assert.ok((saved.notifications ?? []).some(item => item.kind === "blocked"));
  assert.ok((saved.memory ?? []).length >= 1);
});

test("a high-risk approval is blocked once and does not purchase anything", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-risk-"));
  const app = createApp({ dataDir: dir, env: {}, now: () => Date.parse("2026-12-01T16:00:00Z") });
  await app.store.update("2026-12-01", state => {
    const task = createTask(state, { title: "Purchase a scanner", business: "drivenest", detail: "Do not buy it." }, {});
    reviewTask(state, task.id, "approved");
  });
  const first = await app.collectInbox();
  const second = await app.collectInbox();
  assert.equal(first.worker.blocked.length, 1);
  assert.equal(second.worker.blocked.length, 0);
  const saved = await app.store.read("2026-12-01");
  const purchase = saved.tasks.find(task => task.title === "Purchase a scanner");
  assert.equal(purchase.status, "blocked");
  assert.deepEqual(purchase.externalSideEffects, []);
});

test("neural British speech defaults on when the AI Gateway is connected", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-neural-"));
  const access = { buxme: "required", userId: "demo-admin" };
  const withGateway = createApp({
    dataDir: dir,
    env: { AI_GATEWAY_API_KEY: "test-key", JARVIS_DAILY_REQUEST_CAP: "20" },
    now: () => Date.parse("2026-12-01T16:00:00Z"),
  });
  const on = await (await withGateway.handle(new Request("http://127.0.0.1/api/services"), access)).json();
  assert.equal(on.services.speech.neural, true);
  assert.match(on.services.speech.note, /fable|Neural British/i);
  const forcedOff = createApp({
    dataDir: dir,
    env: { AI_GATEWAY_API_KEY: "test-key", JARVIS_DAILY_REQUEST_CAP: "20", JARVIS_ENABLE_NEURAL_SPEECH: "0" },
    now: () => Date.parse("2026-12-01T16:00:00Z"),
  });
  const off = await (await forcedOff.handle(new Request("http://127.0.0.1/api/services"), access)).json();
  assert.equal(off.services.speech.neural, false);
});

test("forced Work now bypasses nextTickAt and records lastForcedTickAt", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-force-tick-"));
  let now = Date.parse("2026-12-01T16:00:00Z");
  const app = createApp({
    dataDir: dir,
    env: {},
    now: () => now,
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });
  await app.store.update("2026-12-01", state => {
    state.settings.nextTickAt = new Date(now + 60 * 60 * 1000).toISOString();
  });
  const skipped = await app.runDayTick();
  assert.equal(skipped.skipped, true);
  assert.match(skipped.note, /not due/i);
  const forced = await app.runDayTick({ force: true });
  assert.equal(forced.skipped, false);
  assert.equal(forced.forced, true);
  assert.ok(forced.research);
  assert.ok(forced.metrics);
  const saved = await app.store.read("2026-12-01");
  assert.ok(saved.settings.lastForcedTickAt);
  assert.ok(Date.parse(saved.settings.nextTickAt) > now);
});

test("overlapping autonomy ticks honor the durable tick lock", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-tick-"));
  let now = Date.parse("2026-12-01T17:00:00Z");
  const app = createApp({ dataDir: dir, env: {}, now: () => now });
  await app.store.update("2026-12-01", state => {
    state.settings.tickLockUntil = new Date(now + 60_000).toISOString();
    state.settings.nextTickAt = new Date(now - 1_000).toISOString();
  });
  const locked = await app.runDayTick();
  assert.equal(locked.skipped, true);
  assert.equal(locked.locked, true);
  assert.match(locked.note, /already running/i);
  now = Date.parse("2026-12-01T17:05:00Z");
  const open = await app.runDayTick();
  assert.equal(open.skipped, false);
  assert.equal(open.persistence, "file");
  const saved = await app.store.read("2026-12-01");
  assert.equal(saved.settings.tickLockUntil, null);
  assert.ok(Date.parse(saved.settings.nextTickAt) > now);
});

test("completed marketing and DriveNest tasks leave unsent drafts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-drafts-"));
  const app = createApp({
    dataDir: dir,
    env: {},
    now: () => Date.parse("2026-12-01T18:00:00Z"),
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });
  await app.store.update("2026-12-01", state => {
    const market = createTask(state, { title: "Draft Buxme marketing notes for later review", business: "buxme", detail: "Product facts only." }, {});
    reviewTask(state, market.id, "approved");
    const nest = createTask(state, { title: "Research DriveNest red V410 notes without inventing cost", business: "drivenest", detail: "Cost unknown." }, {});
    reviewTask(state, nest.id, "approved");
  });
  const report = await app.collectInbox();
  assert.equal(report.sent, false);
  assert.ok(report.worker.completed.length >= 2);
  const saved = await app.store.read("2026-12-01");
  assert.ok(saved.drafts.some(draft => draft.business === "buxme" && draft.kind === "marketing" && draft.status === "draft"));
  assert.ok(saved.drafts.some(draft => draft.business === "drivenest" && draft.kind === "research" && draft.status === "draft"));
  assert.equal(saved.drafts.every(draft => draft.externalAction === "not_performed"), true);
});

test("Work now research tick records examined listings without sending", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-tick-research-"));
  const app = createApp({
    dataDir: dir,
    env: {},
    now: () => Date.parse("2026-12-01T14:00:00Z"),
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });
  const tick = await app.runDayTick();
  assert.equal(tick.skipped, false);
  assert.equal(tick.sent, false);
  assert.ok(tick.research);
  assert.ok(Number.isInteger(tick.research.examined));
  const saved = await app.store.read("2026-12-01");
  assert.match(saved.settings.sources.research.note, /Examined/);
  assert.ok((saved.tasks ?? []).some(task => /research|Buxme|DriveNest|Qualify/i.test(task.title)));
});

test("status exposes autonomy health and an independent tick completes tasks", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-status-auto-"));
  const access = { buxme: "required", userId: "demo-admin" };
  const app = createApp({
    dataDir: dir,
    env: {},
    now: () => Date.parse("2026-12-01T15:00:00Z"),
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });
  const before = await (await app.handle(new Request("http://127.0.0.1/api/status"), access)).json();
  assert.equal(before.autonomy.hostedSeen, false);
  assert.match(before.autonomy.note, /CRON_SECRET/);
  const tick = await app.runDayTick();
  assert.equal(tick.skipped, false);
  assert.ok((tick.worker?.completed?.length || 0) + (tick.research?.examined != null ? 1 : 0) >= 1);
  const after = await (await app.handle(new Request("http://127.0.0.1/api/status"), access)).json();
  assert.equal(after.autonomy.hostedSeen, true);
  assert.equal(after.autonomy.hostedWorker, null);
  assert.equal(after.autonomy.hostedResult.finished, true);
  assert.equal(after.autonomy.hostedResult.sent, false);
  assert.equal(after.autonomy.hostedResult.via, "dashboard");
  assert.equal(Number.isFinite(after.autonomy.hostedResult.durationMs), true);
  assert.match(after.autonomy.nextTickLabel, /not itself a completed run/);
  assert.match(after.autonomy.schedule, /Planned, not a recorded run/);
  assert.ok(after.autonomy.nextTickAt);
  assert.ok(after.counts.tasks >= 1);
});
