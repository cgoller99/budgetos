import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../lib/app.mjs";
import { applyVault, connectionGuide, ownerChecklist, publicIntegrations, saveVault } from "../lib/vault.mjs";

const access = { buxme: "required", userId: "demo-admin" };
const secret = "shpat-should-never-leak";
const headers = { "content-type": "application/json", "x-jarvis-client": "dashboard" };

test("saved account values fill missing production settings and stay off the page", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-vault-"));
  const app = createApp({ dataDir: dir, env: { RESEND_API_KEY: "re_test" }, now: () => Date.parse("2026-12-01T16:00:00Z") });
  const save = await app.handle(new Request("http://127.0.0.1/api/integrations", {
    method: "POST", headers, body: JSON.stringify({ postal: "1 Main Street, Decatur, GA 30030", shopifyToken: secret, twilioSid: "short" }),
  }), access);
  assert.equal(save.status, 400);
  const kept = await app.handle(new Request("http://127.0.0.1/api/integrations", {
    method: "POST", headers, body: JSON.stringify({ postal: "1 Main Street, Decatur, GA 30030", shopifyToken: secret }),
  }), access);
  assert.equal(kept.status, 200);
  const body = await kept.json();
  assert.equal(body.ready.postal, true);
  assert.equal(body.ready.shopify, true);
  assert.equal(JSON.stringify(body).includes(secret), false);
  const view = await app.handle(new Request("http://127.0.0.1/api/integrations"), access);
  const shown = await view.json();
  assert.equal(JSON.stringify(shown).includes(secret), false);
  assert.match(shown.postal, /Decatur/);
  const status = await app.handle(new Request("http://127.0.0.1/api/status"), access);
  assert.equal(JSON.stringify(await status.json()).includes(secret), false);
  const live = applyVault({ RESEND_API_KEY: "re_test" }, saveVault({}, { postal: "1 Main Street, Decatur, GA 30030", shopifyToken: secret }));
  assert.equal(live.SHOPIFY_ADMIN_TOKEN, secret);
  assert.equal(publicIntegrations(live, {}).ready.shopify, true);
});

test("guided setup lists authorize links and missing reasons without secrets", () => {
  const guide = connectionGuide({}, {});
  assert.match(guide.activation.steps.join(" "), /AI Gateway/);
  assert.match(guide.activation.steps.join(" "), /JARVIS_ENABLE_NEURAL_SPEECH/);
  assert.equal(guide.steps.length, 4);
  assert.match(guide.steps.find(step => step.id === "gmail").authUrl, /composio/);
  assert.match(guide.steps.find(step => step.id === "shopify").authUrl, /unungx-1m/);
  assert.deepEqual(guide.steps.find(step => step.id === "shopify").fields, ["shopifyToken", "supplierCost", "shippingCost", "supplierUrl", "buxmeSource"]);
  assert.match(guide.missing.find(item => item.id === "postal").missing, /street address/i);
  assert.match(guide.activation.actionsSecrets, /secrets\/actions/);
  assert.match(guide.activation.workflow, /jarvis-autonomy-tick/);
  const shown = publicIntegrations({}, {});
  assert.equal(shown.guide.missing.length, 4);
  assert.equal(shown.activation.steps.length >= 4, true);
  assert.equal(JSON.stringify(shown).includes("shpat"), false);
  const list = ownerChecklist();
  assert.equal(list[0].id, "postal");
  assert.match(list.map(item => item.url).join(" "), /environment-variables/);
  assert.match(list.map(item => item.url).join(" "), /unungx-1m/);
  assert.match(list.map(item => item.instruction).join(" "), /JARVIS_DAILY_SPEND_CENTS/);
  assert.match(list.map(item => item.instruction).join(" "), /budgetos-lskx/);
  assert.equal(JSON.stringify(list).includes("sk-"), false);
});

test("saving integrations remembers source probes without leaking secrets", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-vault-sources-"));
  const app = createApp({
    dataDir: dir,
    env: { STRIPE_SECRET_KEY: "sk_test_demo" },
    now: () => Date.parse("2026-12-01T16:00:00Z"),
    fetchImpl: async (url) => {
      if (String(url).includes("stripe.com")) return { ok: true, json: async () => ({ has_more: false, data: [{ id: "sub_1" }] }) };
      return { ok: false, status: 503, json: async () => ({}) };
    },
  });
  const saved = await app.handle(new Request("http://127.0.0.1/api/integrations", {
    method: "POST", headers, body: JSON.stringify({ postal: "1 Main Street, Decatur, GA 30030", supplierCost: "49.00" }),
  }), access);
  assert.equal(saved.status, 200);
  const body = await saved.json();
  assert.equal(body.ready.postal, true);
  assert.equal(JSON.stringify(body).includes("sk_test_demo"), false);
  const state = await app.store.read("2026-12-01");
  assert.equal(state.settings.sources.buxme.connected, true);
  assert.match(state.settings.sources.buxme.reason, /1 active subscription/);
  assert.equal(state.vault.supplierCost, "49.00");
  const bad = await app.handle(new Request("http://127.0.0.1/api/integrations", {
    method: "POST", headers, body: JSON.stringify({ supplierCost: "forty" }),
  }), access);
  assert.equal(bad.status, 400);
  const evidence = await app.handle(new Request("http://127.0.0.1/api/integrations", {
    method: "POST", headers, body: JSON.stringify({ shippingCost: "8.50", supplierUrl: "https://supplier.example/v410", buxmeSource: "https://cdn.example/frame.png" }),
  }), access);
  assert.equal(evidence.status, 200);
  const stored = await app.store.read("2026-12-01");
  assert.equal(stored.vault.shippingCost, "8.50");
  assert.equal(stored.vault.supplierUrl, "https://supplier.example/v410");
  const rejected = await app.handle(new Request("http://127.0.0.1/api/integrations", {
    method: "POST", headers, body: JSON.stringify({ supplierUrl: "http://127.0.0.1/secret" }),
  }), access);
  assert.equal(rejected.status, 400);
  assert.equal((await app.store.read("2026-12-01")).vault.supplierUrl, "https://supplier.example/v410");
});
