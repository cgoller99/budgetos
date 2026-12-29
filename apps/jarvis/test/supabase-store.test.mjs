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
  let writes = 0;
  const fetchImpl = async (url, options = {}) => {
    assert.equal(String(url).includes(key), false);
    const address = new URL(String(url));
    const method = options.method ?? "GET";
    if (method === "GET") {
      reads += 1;
      const row = rows.get("current");
      return { ok: true, status: 200, json: async () => (row ? [{ document: structuredClone(row.document), version: row.version }] : []) };
    }
    writes++;
    assert.equal(address.searchParams.get("select"), "version", "write responses return version only");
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
  return { fetchImpl, bump() { conflicts += 1; }, readCount() { return reads; }, writeCount() { return writes; } };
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

test("dashboard projection selects only requested JSON paths and never downloads full saved memory", async () => {
  const original = {
    tasks: [{ id: "task-one", status: "approved" }],
    usage: { requests: 12 },
    settings: { gates: { requireApproval: true }, enormousHistory: "x".repeat(500_000) },
    memory: [{ text: "preserve this private memory" }],
  };
  let projectedUrl = null;
  const fetchImpl = async (url, options) => {
    assert.equal(options.method, "GET");
    projectedUrl = new URL(String(url));
    const selector = projectedUrl.searchParams.get("select");
    const row = {};
    for (const item of selector.split(",")) {
      const [alias, expression] = item.split(":");
      assert.match(expression, /^document->/);
      row[alias] = expression.slice("document->".length).split("->").reduce((value, key) => value?.[key], original) ?? null;
    }
    assert.ok(JSON.stringify(row).length < 1_000);
    return { ok: true, status: 200, json: async () => [row] };
  };
  const store = createSupabaseStore({ url: "https://example.supabase.co", key, fetchImpl });
  const selected = await store.readSelected(day, ["tasks", "usage", "settings.gates"]);
  assert.deepEqual(selected, {
    tasks: original.tasks, usage: original.usage, settings: { gates: original.settings.gates },
  });
  assert.equal("memory" in selected, false);
  assert.equal("enormousHistory" in selected.settings, false);
  assert.match(projectedUrl.searchParams.get("select"), /document->settings->gates/);
  await assert.rejects(store.readSelected(day, ["settings.gates,document"]), /Invalid Jarvis dashboard projection/);
});

test("projected Supabase state serves dashboard endpoints without full document fetches", async () => {
  const { emptyState } = await import("../lib/store.mjs");
  const original = emptyState(day);
  original.tasks.push({ id: "one", title: "Draft quote", status: "proposed", business: "website-agency" });
  original.logs.push({ id: "log-one", message: "Quote drafted", at: "2026-11-30T12:00:00Z" });
  original.messages.push({ id: "msg-one", content: "Status?", role: "user" });
  original.settings.aiPaperStudy = { history: "x".repeat(450_000) };
  let fullReads = 0;
  let projectedReads = 0;
  const fetchImpl = async (url, options) => {
    if (options.method !== "GET") throw new Error("Unexpected write in dashboard check");
    const query = new URL(String(url)).searchParams.get("select");
    if (query === "document,version") {
      fullReads++;
      return { ok: true, status: 200, json: async () => [{ document: original, version: 1 }] };
    }
    projectedReads++;
    const projected = {};
    for (const expression of query.split(",")) {
      const [alias, access] = expression.split(":");
      projected[alias] = access.slice("document->".length).split("->").reduce((value, key) => value?.[key], original) ?? null;
    }
    return { ok: true, status: 200, json: async () => [projected] };
  };
  const app = createApp({
    env: { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: key },
    fetchImpl,
  });
  for (const path of ["/api/tasks", "/api/chat", "/api/logs", "/api/settings", "/api/status", "/api/desk", "/api/businesses", "/api/integrations"]) {
    const response = await app.handle(new Request("https://example.com" + path), { buxme: "required", userId: "user-1" });
    assert.equal(response.status, 200, path + ": " + await response.clone().text());
    assert.equal(JSON.stringify(await response.json()).includes("x".repeat(100)), false, path);
  }
  assert.equal(fullReads, 0, "dashboard must not retrieve the entire persisted document");
  assert.equal(projectedReads, 8);
});

test("main state above the old limit preserves paper history and accepts chat writes", async () => {
  const db = database();
  const store = createSupabaseStore({ url: "https://example.supabase.co", key, fetchImpl: db.fetchImpl });
  const legacy = "x".repeat(899_000);
  await store.update(day, state => { state.settings.aiPaperStudy = { history: legacy }; });
  await store.update(day, state => { state.messages.push({ role: "user", content: "hello".repeat(500) }); });
  const saved = await store.read(day);
  assert.ok(JSON.stringify(saved).length > 900_000);
  assert.equal(saved.settings.aiPaperStudy.history, legacy);
  assert.equal(saved.messages.length, 1);
  await assert.rejects(store.update(day, state => { state.settings.aiPaperStudy.history += "x".repeat(400_000); }), { status: 503 });
  assert.equal((await store.read(day)).settings.aiPaperStudy.history, legacy);
});

test("no-op update reads fresh but avoids writing a large document", async () => {
  const db = database();
  const store = createSupabaseStore({url:"https://example.supabase.co",key,fetchImpl:db.fetchImpl});
  await store.update(day, s=>{s.settings.foo="existing"});
  const reads=db.readCount(),writes=db.writeCount();
  await store.update(day,s=>{s.settings.foo="existing"});
  assert.equal(db.readCount(),reads+1);
  assert.equal(db.writeCount(),writes);
  await store.update(day,s=>{s.settings.foo="changed"});
  assert.equal(db.writeCount(),writes+1);
});
