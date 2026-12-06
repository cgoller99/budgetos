import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../lib/app.mjs";
import { createSupabaseStore } from "../lib/supabaseStore.mjs";

const key = "service-role-secret";
const day = "2026-11-30";

function database() {
  const rows = new Map();
  let conflicts = 0;
  let reads = 0;
  const fetchImpl = async (url, options = {}) => {
    assert.equal(String(url).includes(key), false);
    const address = new URL(String(url));
    const method = options.method ?? "GET";
    if (method === "GET") {
      reads += 1;
      const row = rows.get("current");
      return { ok: true, status: 200, json: async () => (row ? [{ document: structuredClone(row.document), version: row.version }] : []) };
    }
    const body = JSON.parse(options.body);
    if (method === "POST") {
      if (rows.has("current")) return { ok: false, status: 409, json: async () => ({}) };
      rows.set("current", { document: body.document, version: body.version });
      return { ok: true, status: 201, json: async () => [{ document: body.document, version: body.version }] };
    }
    const expected = Number(String(address.searchParams.get("version") ?? "").replace("eq.", ""));
    const row = rows.get("current");
    if (!row || row.version !== expected) return { ok: true, status: 200, json: async () => [] };
    if (conflicts > 0) {
      conflicts -= 1;
      row.version += 1;
      return { ok: true, status: 200, json: async () => [] };
    }
    row.document = body.document;
    row.version = body.version;
    return { ok: true, status: 200, json: async () => [{ document: row.document, version: row.version }] };
  };
  return { fetchImpl, bump() { conflicts += 1; }, readCount() { return reads; } };
}

test("the existing database keeps research after a new server starts", async () => {
  const db = database();
  const env = { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: key };
  const first = createApp({ env, fetchImpl: db.fetchImpl, dataDir: "/tmp/jarvis-should-not-write" });
  assert.equal(first.store.mode, "supabase");
  await first.store.update(day, state => {
    state.leads.push({ business: "website-agency", name: "Gap Dental", stage: "discovered" });
    state.settings.researchCursor = 2;
  });
  const second = createSupabaseStore({ url: env.NEXT_PUBLIC_SUPABASE_URL, key, fetchImpl: db.fetchImpl });
  const saved = await second.read(day);
  assert.equal(saved.leads[0].name, "Gap Dental");
  assert.equal(saved.settings.researchCursor, 2);
  db.bump();
  await second.update(day, state => {
    state.settings.researchCursor = 4;
  });
  assert.equal((await second.read(day)).settings.researchCursor, 4);
});

test("dashboard reads reuse a short cache while every write reads fresh", async () => {
  const db = database();
  let time = 1_000;
  const store = createSupabaseStore({
    url: "https://example.supabase.co", key,
    fetchImpl: db.fetchImpl, readCacheMs: 10_000, now: () => time,
  });
  await store.update(day, state => { state.settings.researchCursor = 1; });
  const before = db.readCount();
  const first = await store.read(day);
  const second = await store.read(day);
  assert.equal(db.readCount() - before, 1, "consecutive dashboard reads share one remote fetch");
  assert.equal(first.settings.researchCursor, 1);
  assert.equal(second.settings.researchCursor, 1);
  time += 10_001;
  await store.read(day);
  assert.equal(db.readCount() - before, 2, "cache expires to show external changes");
  await store.update(day, state => { state.settings.researchCursor = 2; });
  assert.equal(db.readCount() - before, 3, "writes bypass read cache for version safety");
  assert.equal((await store.read(day)).settings.researchCursor, 2);
  assert.equal(db.readCount() - before, 4, "successful writes invalidate cached reads");
});
