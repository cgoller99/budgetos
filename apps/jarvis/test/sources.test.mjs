import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../lib/app.mjs";
import { nextResearch } from "../lib/places.mjs";
import { agencyArea, assessResearch, DAILY_RESEARCH_TARGET, deliverOutreach, outreachStatus, probeRedis, probeTwilio, readBuxme, readShopify, rememberSources, researchCandidates, researchNote } from "../lib/sources.mjs";
import { answerFromRecords, businessDesk } from "../lib/operator.mjs";

const secret = "token-should-stay-out-of-urls";

test("a missing city and missing connectors invent nothing", async () => {
  assert.equal(agencyArea({}, {}), "");
  assert.equal(agencyArea({ discoveryArea: "Decatur, Georgia" }, { JARVIS_AGENCY_CITY: "Atlanta" }), "Decatur, Georgia");
  assert.equal(agencyArea({}, { JARVIS_AGENCY_CITY: "Decatur, Georgia" }), "Decatur, Georgia");
  assert.equal(DAILY_RESEARCH_TARGET, 1000);
  assert.match(researchNote(0), /0 public listings/);
  assert.match(researchNote(0), /1000/);
  assert.match(researchNote(0), /not a successful research result/);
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

test("shopify open orders are counted without customer details or a fulfillment call", async () => {
  const urls = [];
  const shop = await readShopify({ SHOPIFY_ADMIN_TOKEN: secret, JARVIS_DRIVENEST_COST: "12.00" }, async (url) => {
    urls.push(String(url));
    if (String(url).includes("/orders.json")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          orders: [{ id: 9, name: "#1001", email: "buyer@example.com", financial_status: "paid", fulfillment_status: null }],
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ products: [{ title: "Red V410 Scanner", status: "active", variants: [{ price: "40.00" }] }] }),
    };
  });
  assert.equal(shop.connected, true);
  assert.equal(shop.openOrders, 1);
  assert.equal(shop.unfulfilled, 1);
  assert.match(shop.reason, /28\.00/);
  assert.equal(shop.successful, false);
  assert.match(shop.reason, /not a successful sourcing result/);
  assert.match(shop.reason, /1 open order/);
  assert.match(shop.reason, /Nothing was purchased or fulfilled/);
  assert.equal(JSON.stringify(shop).includes("buyer@example.com"), false);
  assert.equal(urls.some(url => url.includes("/orders.json")), true);
  assert.equal(urls.some(url => url.includes("/fulfillments")), false);
  assert.equal(urls.some(url => url.includes(secret)), false);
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
  assert.equal(report.checks.shopify.configured, true);
  assert.equal(report.checks.outreach.sent, false);
  assert.match(report.checks.research.note, /No prospect was invented/);
  assert.equal(JSON.stringify(report.checks).includes(secret), false);
  const saved = await app.store.read("2026-11-25");
  assert.equal(saved.settings.sources.research.target, 1000);
  assert.match(saved.settings.sources.research.note, /No prospect was invented/);
  assert.match(saved.settings.sources.drivenest.reason, /margin is unknown/);
  assert.equal(saved.settings.sources.drivenest.openOrders, 0);
  assert.equal(saved.settings.sources.research.successful, false);
  assert.equal(saved.settings.sources.outreach.ready, false);
  assert.equal(saved.leads.length, 0);
  assert.equal(urls.some(url => url.includes("nominatim")), true);
  assert.equal(urls.some(url => url.includes(secret)), false);
  const desk = businessDesk(saved);
  assert.match(desk.drivenest.answer, /margin is unknown/);
  assert.match(answerFromRecords("what is the scanner margin", saved), /margin is unknown/);
  assert.match(saved.reports.at(-1).blocked.join(" "), /No campaign was ranked|not connected|No count was invented/);
});

test("provider probes and outreach use live calls without leaking secrets", async () => {
  const route = nextResearch({});
  assert.match(route.places[0], /Georgia$/);
  assert.match(route.places[1], /Georgia$/);
  assert.notEqual(route.places[0], route.places[1]);
  const redis = await probeRedis({ UPSTASH_REDIS_REST_URL: "https://example.upstash.io", UPSTASH_REDIS_REST_TOKEN: secret }, async (url, options) => {
    assert.equal(String(url).includes(secret), false);
    assert.equal(options.body, JSON.stringify(["PING"]));
    return { ok: true, json: async () => ({ result: "PONG" }) };
  });
  assert.equal(redis.connected, true);
  const sid = `AC${"a".repeat(32)}`;
  const phone = await probeTwilio({
    TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: secret, TWILIO_PHONE_NUMBER: "+15555550100", JARVIS_VERIFIED_PHONE_NUMBER: "+15555550101",
  }, async (url) => {
    assert.equal(String(url).includes("Calls.json"), false);
    assert.equal(String(url).includes(secret), false);
    return { ok: true, status: 200 };
  });
  assert.match(phone.reason, /not dialed/);
  const incomplete = await probeTwilio({ TWILIO_ACCOUNT_SID: sid }, async () => { throw new Error("should not call"); });
  assert.match(incomplete.reason, /TWILIO_AUTH_TOKEN/);
  assert.match(incomplete.reason, /JARVIS_VERIFIED_PHONE_NUMBER/);
  assert.equal(incomplete.connected, false);
  const env = { RESEND_API_KEY: secret, RESEND_FROM_EMAIL: "agency@buxme.co", JARVIS_POSTAL_ADDRESS: "1 Main Street, Decatur, GA 30030" };
  const base = {
    leads: [
      { business: "website-agency", stage: "discovered", contacted: false, name: "Reynolds and Sons Automotive", email: "shop@example.com", sourceUrl: "https://www.openstreetmap.org/node/1" },
      { business: "website-agency", stage: "discovered", contacted: false, name: "Gap Dental", email: "hello@gapdental.example", sourceUrl: "https://www.openstreetmap.org/node/9" },
    ],
    inbox: [{ optOut: true, from: "Gap Dental", text: "stop emailing hello@gapdental.example" }],
    logs: [],
    settings: {},
  };
  const blocked = await deliverOutreach(structuredClone(base), env, async () => { throw new Error("should not send"); });
  assert.equal(blocked.sent, false);
  const open = structuredClone(base);
  open.inbox = [];
  let posted = null;
  const sent = await deliverOutreach(open, env, async (url, options) => {
    posted = JSON.parse(options.body);
    assert.equal(String(url).includes(secret), false);
    return { ok: true, status: 200 };
  });
  assert.equal(sent.sent, true);
  assert.equal(posted.to[0], "hello@gapdental.example");
  assert.match(posted.text, /STOP/);
  assert.match(posted.text, /1 Main Street/);
  assert.doesNotMatch(posted.text, /\$\s?\d/);
  assert.equal(open.leads[0].contacted, false);
  const repeat = await deliverOutreach(open, env, async () => { throw new Error("second send"); });
  assert.equal(repeat.sent, false);
});

test("research is successful only when a business has usable evidence", async () => {
  const scanned = assessResearch({
    prospects: [{ name: "Northline Dental", sourceUrl: "https://example.com/listing", evidence: "A public listing was scanned." }],
    shop: { connected: true, products: [{ title: "Red V410 Scanner", status: "active" }], cost: "12.00" },
    buxme: { connected: true, subscriptions: 3 },
    env: {},
  });
  assert.equal(scanned.successful, false);
  assert.equal(scanned.vexora.ok, false);
  assert.equal(scanned.drivenest.ok, false);
  assert.equal(scanned.buxme.ok, false);
  assert.match(scanned.buxme.reason, /No video was posted/);
  assert.match(scanned.drivenest.reason, /verified supplier availability/);
  const usable = assessResearch({
    prospects: [{
      name: "Northline Dental",
      sourceUrl: "https://www.openstreetmap.org/node/123",
      evidence: "No website matched Northline Dental at 12 Main Street.",
    }],
  });
  assert.equal(usable.vexora.ok, true);
  assert.equal(usable.successful, true);
  const request = assessResearch({
    prospects: [{
      name: "Northside Bakehouse",
      source: "public-request",
      sourceUrl: "https://northside.example/hire",
      evidence: "The public page asks for a website. We are looking for a web designer.",
    }],
  });
  assert.equal(request.vexora.ok, true);
  assert.match(request.vexora.reason, /asked for a website/);
  const article = assessResearch({
    prospects: [{
      name: "How to hire a web designer",
      source: "public-request",
      sourceUrl: "https://en.wikipedia.org/wiki/Web_design",
      evidence: "The public page asks for a website.",
    }],
  });
  assert.equal(article.vexora.ok, false);
  const saved = researchCandidates({
    leads: [
      { business: "website-agency", stage: "checked", name: "Current Site", sourceId: "node/1", contacted: false },
      { business: "website-agency", stage: "discovered", name: "Northline Dental", sourceId: "node/2", sourceUrl: "https://www.openstreetmap.org/node/2", evidence: "The page says it is unfinished or for sale. The page matches the name and phone.", contacted: false },
    ],
  }, [{ name: "Northline Dental", sourceId: "node/2", sourceUrl: "https://www.openstreetmap.org/node/2", evidence: "The page says it is unfinished or for sale. The page matches the name and phone." }]);
  assert.equal(saved.length, 1);
  assert.equal(assessResearch({ prospects: saved }).vexora.ok, true);
  assert.match(researchNote(1, ["Decatur, Georgia"], "", usable), /Usable evidence is recorded/);
  const urls = [];
  const shop = await readShopify({
    SHOPIFY_ADMIN_TOKEN: secret,
    JARVIS_DRIVENEST_COST: "12.00",
    JARVIS_DRIVENEST_SHIPPING: "8.50",
    JARVIS_DRIVENEST_SUPPLIER_URL: "https://supplier.example/v410",
  }, async (url) => {
    urls.push(String(url));
    if (String(url).includes("supplier.example")) return { ok: true, status: 200, text: async () => "Red V410 is in stock and ships tomorrow." };
    if (String(url).includes("/orders.json")) return { ok: true, status: 200, json: async () => ({ orders: [] }) };
    return { ok: true, status: 200, json: async () => ({ products: [{ title: "Red V410 Scanner", status: "active", variants: [{ price: "40.00" }] }] }) };
  });
  assert.equal(shop.successful, true);
  assert.equal(shop.supplierVerified, true);
  assert.equal(shop.shipping, 8.5);
  const sourced = assessResearch({ shop, buxme: { connected: true, subscriptions: 0 }, env: { JARVIS_BUXME_SOURCE: "https://cdn.example/frame.png" } });
  assert.equal(sourced.drivenest.ok, true);
  assert.equal(sourced.vexora.ok, false);
  assert.equal(sourced.successful, true);
  assert.equal(sourced.buxme.ok, false);
  const state = { settings: {}, reports: [] };
  rememberSources(state, {
    research: { day: "2026-12-03", examined: 1, prospects: 0, discovered: 0, successful: true, vexora: false, note: "DriveNest only." },
  }, new Date("2026-12-03T18:00:00.000Z"));
  assert.equal(state.settings.sources.research.successful, true);
  assert.equal(state.settings.sources.research.vexora, false);
  assert.match(sourced.buxme.reason, /authorized publishing destination/);
  assert.equal(urls.some(url => url.includes("/fulfillments")), false);
  const hidden = [];
  const privatePage = await readShopify({
    SHOPIFY_ADMIN_TOKEN: secret,
    JARVIS_DRIVENEST_COST: "12.00",
    JARVIS_DRIVENEST_SHIPPING: "8.50",
    JARVIS_DRIVENEST_SUPPLIER_URL: "http://127.0.0.1/secret",
  }, async (url) => {
    hidden.push(String(url));
    return { ok: true, status: 200, json: async () => ({ products: [], orders: [] }) };
  });
  assert.equal(privatePage.successful, false);
  assert.equal(hidden.some(url => url.includes("127.0.0.1")), false);
});
