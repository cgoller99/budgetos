import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../lib/app.mjs";
import { createSupabaseStore } from "../lib/supabaseStore.mjs";

const key = "service-role-secret";
const day = "2026-11-30";

function database() {
  const rows = new Map();
  let conflicts = 0;
  const fetchImpl = async (url, options = {}) => {
    assert.equal(String(url).includes(key), false);
    const address = new URL(String(url));
    const method = options.method ?? "GET";
    if (method === "GET") {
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
  return { fetchImpl, bump() { conflicts += 1; } };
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
