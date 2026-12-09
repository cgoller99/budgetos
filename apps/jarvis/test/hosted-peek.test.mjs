import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../lib/app.mjs";

const DAY = "2026-12-03";

test("peekHostedTick skips a finished slot without writing, and lets a new slot run", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "jarvis-peek-"));
  let clock = Date.parse("2026-12-03T18:05:00.000Z");
  const app = createApp({ dataDir, env: {}, now: () => clock, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }) });

  const first = await app.peekHostedTick({ trigger: "cron-secret" });
  assert.equal(first.action, "run");

  await app.runDayTick({ trigger: "cron-secret" });
  const before = JSON.stringify((await app.store.read(DAY)).settings);

  clock = Date.parse("2026-12-03T18:09:00.000Z");
  const duplicate = await app.peekHostedTick({ trigger: "github-oidc" });
  assert.equal(duplicate.action, "skip");
  assert.equal(duplicate.duplicate, true);
  assert.equal(JSON.stringify((await app.store.read(DAY)).settings), before, "peek must not write");

  clock = Date.parse("2026-12-03T18:16:00.000Z");
  const next = await app.peekHostedTick({ trigger: "cron-secret" });
  assert.equal(next.action, "run");
});

test("peekHostedTick does not skip a dashboard trigger that is simply not hosted", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "jarvis-peek2-"));
  const app = createApp({ dataDir, env: {}, now: () => Date.parse("2026-12-03T18:05:00.000Z"), fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }) });
  const decision = await app.peekHostedTick({ trigger: "" });
  assert.equal(decision.hosted, false);
});
