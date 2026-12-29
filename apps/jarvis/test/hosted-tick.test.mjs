import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../lib/app.mjs";
import { HOSTED_BREADTH_BUDGET_MS, hostedDecision, hostedSlot } from "../lib/hostedTick.mjs";

const DAY = "2026-12-03";

test("hosted ticks ignore the cooldown, skip a finished slot, and keep every finish", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "jarvis-hosted-"));
  let clock = Date.parse("2026-12-03T18:05:00.000Z");
  const app = createApp({
    dataDir,
    env: {},
    now: () => clock,
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });
  await app.store.update(DAY, state => {
    state.settings.lastHostedTick = { at: "2026-12-03T18:00:00.000Z", via: "cron-secret", slot: "2026-12-03T18:00:00.000Z" };
    state.settings.lastHostedSlot = "2026-12-03T18:00:00.000Z";
    state.settings.nextTickAt = "2026-12-03T18:20:00.000Z";
    state.settings.tickLockUntil = null;
  });
  const recovered = await app.runDayTick({ trigger: "cron-secret" });
  assert.equal(recovered.skipped, false);
  assert.equal(recovered.recoveredUnfinished, true);
  assert.equal(recovered.sent, false);
  assert.equal(recovered.research.successful, false);

  clock = Date.parse("2026-12-03T18:10:00.000Z");
  const duplicate = await app.runDayTick({ trigger: "cron-secret" });
  assert.equal(duplicate.skipped, true);
  assert.equal(duplicate.duplicate, true);
  assert.match(duplicate.note, /already finished/);
  const dashboard = await app.runDayTick();
  assert.equal(dashboard.skipped, true);
  assert.match(dashboard.note, /not due yet/);

  clock = Date.parse("2026-12-03T18:15:00.000Z");
  const second = await app.runDayTick({ trigger: "github-oidc" });
  assert.equal(second.skipped, false);
  assert.equal(second.sent, false);

  clock = Date.parse("2026-12-03T18:45:00.000Z");
  const third = await app.runDayTick({ trigger: "cron-secret" });
  assert.equal(third.skipped, false);
  assert.equal(third.recoveredMissed, 1);
  assert.equal(third.sent, false);

  await app.store.update(DAY, state => {
    state.settings.tickLockUntil = new Date(clock + 60_000).toISOString();
  });
  const locked = await app.runDayTick({ trigger: "cron-secret" });
  assert.equal(locked.skipped, true);
  assert.equal(locked.locked, true);

  const fresh = createApp({
    dataDir,
    env: {},
    now: () => clock,
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });
  const saved = await fresh.store.read(DAY);
  assert.equal(saved.settings.hostedResults.length, 3);
  assert.deepEqual(saved.settings.hostedResults.map(item => item.finished), [true, true, true]);
  assert.equal(saved.settings.hostedResults.every(item => item.sent === false), true);
  assert.equal(saved.settings.lastHostedResult.finished, true);
  assert.equal(saved.settings.lastHostedResult.at, saved.settings.hostedResults.at(-1).at);
  assert.equal(saved.settings.lastHostedResult.slot, hostedSlot(clock));
  assert.equal(saved.settings.lastHostedResult.recoveredMissed, 1);
  const status = await (await fresh.handle(new Request("http://127.0.0.1/api/status"), { buxme: "required", userId: "owner" })).json();
  assert.equal(status.autonomy.hostedResults.length, 3);
  assert.equal(status.autonomy.hostedResult.finished, true);
  assert.equal(status.autonomy.research.successful, false);
});

test("a hosted inbox check leaves the long listing search to the day tick", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "jarvis-hosted-inbox-"));
  const urls = [];
  const app = createApp({
    dataDir,
    env: {},
    now: () => Date.parse("2026-12-03T18:00:00.000Z"),
    fetchImpl: async (url) => {
      urls.push(String(url));
      return { ok: false, status: 503, json: async () => ({}) };
    },
  });
  const report = await app.collectInbox("hosted");
  assert.equal(report.sent, false);
  assert.equal(urls.some(url => /nominatim|overpass/i.test(url)), false);
  assert.equal(HOSTED_BREADTH_BUDGET_MS < 15000, true);
});

test("a hosted trigger is not blocked by nextTickAt", () => {
  const now = new Date("2026-12-03T18:16:00.000Z");
  const settings = { nextTickAt: "2026-12-03T19:00:00.000Z" };
  const hosted = hostedDecision({ now, trigger: "cron-secret", settings });
  const dashboard = hostedDecision({ now, trigger: "", settings });
  assert.equal(hosted.action, "run");
  assert.equal(dashboard.action, "skip");
  assert.match(dashboard.note, /not due yet/);
  const again = hostedDecision({
    now,
    trigger: "cron-secret",
    settings: {
      nextTickAt: "2026-12-03T19:00:00.000Z",
      lastHostedSlot: hostedSlot(now),
      lastHostedTick: { at: "2026-12-03T18:15:00.000Z", via: "cron-secret" },
      lastHostedResult: { at: "2026-12-03T18:15:30.000Z", finished: true },
    },
  });
  assert.equal(again.action, "skip");
  assert.equal(again.duplicate, true);
  const forced = hostedDecision({
    now,
    trigger: "cron-secret",
    force: true,
    settings: {
      lastHostedSlot: hostedSlot(now),
      lastHostedTick: { at: "2026-12-03T18:15:00.000Z" },
      lastHostedResult: { at: "2026-12-03T18:15:30.000Z", finished: true },
    },
  });
  assert.equal(forced.action, "run");
});


test("core failure records an incomplete cycle and allows recovery in the same slot", async () => {
 const dataDir=await mkdtemp(join(tmpdir(),"jarvis-cycle-"));
 const clock=Date.parse("2026-12-03T18:05:00Z");
 let app=createApp({dataDir,env:{},now:()=>clock,fetchImpl:async()=>({ok:false,status:503,json:async()=>({})})});
 const original=app.store.update.bind(app.store);let n=0;
 app.store.update=async (...args)=>{if(++n===2)throw Error("synthetic persistence failure");return original(...args)};
 await assert.rejects(app.runDayTick({trigger:"cron-secret"}),/synthetic persistence failure/);
 const state=await app.store.read(DAY);assert.equal(state.settings.tickLockUntil,null);assert.equal(state.settings.lastHostedResult.finished,false);
 app.store.update=original;
 const result=await app.runDayTick({trigger:"cron-secret"});assert.equal(result.recoveredUnfinished,true);assert.equal((await app.store.read(DAY)).settings.lastHostedResult.finished,true);
});
