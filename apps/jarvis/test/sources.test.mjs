import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../lib/app.mjs";
import { agencyArea, DAILY_RESEARCH_TARGET, outreachStatus, readBuxme, readShopify, researchNote } from "../lib/sources.mjs";
import { answerFromRecords, businessDesk } from "../lib/operator.mjs";

const secret = "token-should-stay-out-of-urls";

test("a missing city and missing connectors invent nothing", async () => {
  assert.equal(agencyArea({}, {}), "");
  assert.equal(agencyArea({ discoveryArea: "Decatur, Georgia" }, { JARVIS_AGENCY_CITY: "Atlanta" }), "Decatur, Georgia");
  assert.equal(agencyArea({}, { JARVIS_AGENCY_CITY: "Decatur, Georgia" }), "Decatur, Georgia");
  assert.equal(DAILY_RESEARCH_TARGET, 1000);
  assert.match(researchNote(0), /0 public listings/);
  assert.match(researchNote(0), /1000/);
  const mail = outreachStatus({});
  assert.equal(mail.ready, false);
  assert.match(mail.reason, /JARVIS_POSTAL_ADDRESS/);
  assert.match(mail.reason, /Nothing was sent/);
  const shop = await readShopify({}, async () => { throw new Error("should not fetch"); });
  assert.equal(shop.connected, false);
  assert.match(shop.reason, /V410/);
  assert.match(shop.reason, /margin is unknown/);
  const growth = await readBuxme({}, async () => { throw new Error("should not fetch"); });
  assert.equal(growth.subscriptions, null);
  assert.match(growth.reason, /No count was invented/);
  assert.match(growth.reason, /no second video/);
});

test("store and subscription reads keep secrets and customer records out", async () => {
  const calls = [];
  const shop = await readShopify({ SHOPIFY_ADMIN_TOKEN: secret }, async (url, options) => {
    calls.push({ url: String(url), token: options.headers["X-Shopify-Access-Token"] });
    return { ok: true, status: 200, json: async () => ({ products: [{ title: "Cabin Air Filter", status: "active", variants: [{ price: "29.99" }] }] }) };
  });
  assert.equal(shop.connected, true);
  assert.equal(shop.products[0].title, "Cabin Air Filter");
  assert.match(shop.reason, /margin is unknown/);
  assert.equal(calls[0].token, secret);
  assert.doesNotMatch(calls[0].url, /token-should-stay/);
  assert.doesNotMatch(shop.reason, /token-should-stay/);
  const growth = await readBuxme({ STRIPE_SECRET_KEY: secret }, async (url, options) => {
    calls.push({ url: String(url), auth: options.headers.Authorization });
    return { ok: true, json: async () => ({ has_more: false, data: [{ id: "sub_1", customer: "cus_1", email: "private@example.com" }, { id: "sub_2" }] }) };
  });
  assert.equal(growth.subscriptions, 2);
  assert.match(growth.reason, /2 active subscriptions/);
  assert.doesNotMatch(growth.reason, /private@example.com/);
  assert.doesNotMatch(growth.reason, /cus_1/);
  assert.doesNotMatch(calls.at(-1).url, /token-should-stay/);
});

test("the hosted check records the city, the store, and the research target without sending", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "jarvis-sources-"));
  const urls = [];
  const app = createApp({
    dataDir,
    now: () => Date.parse("2026-11-25T16:00:00Z"),
    env: { JARVIS_AGENCY_CITY: "Decatur, Georgia", SHOPIFY_ADMIN_TOKEN: secret },
    fetchImpl: async (url) => {
      urls.push(String(url));
      if (String(url).includes("myshopify.com")) return { ok: true, json: async () => ({ products: [] }) };
      return { ok: false, status: 503, json: async () => ({}) };
    },
  });
  const report = await app.collectInbox("schedule");
  assert.equal(report.sent, false);
  const saved = await app.store.read("2026-11-25");
  assert.equal(saved.settings.sources.research.target, 1000);
  assert.match(saved.settings.sources.research.note, /No prospect was invented/);
  assert.match(saved.settings.sources.drivenest.reason, /margin is unknown/);
  assert.equal(saved.settings.sources.outreach.ready, false);
  assert.equal(saved.leads.length, 0);
  assert.equal(urls.some(url => url.includes("nominatim")), true);
  assert.equal(urls.some(url => url.includes(secret)), false);
  const desk = businessDesk(saved);
  assert.match(desk.drivenest.answer, /margin is unknown/);
  assert.match(answerFromRecords("what is the scanner margin", saved), /margin is unknown/);
  assert.match(saved.reports.at(-1).blocked.join(" "), /No campaign was ranked|not connected|No count was invented/);
});
