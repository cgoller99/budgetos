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
