import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../lib/app.mjs";
import { applyDiscovery, chooseWork, industryFor, intentName, intentQuote, pageEvidence, pipeline, prepareUnsentOffers, publicHttpUrl, releaseCopyrightOnly, rememberRetry, searchBusinesses, searchRoute } from "../lib/discover.mjs";
import { advanceAutonomy } from "../lib/planner.mjs";
import { createTask, reviewTask } from "../lib/worker.mjs";
const now = new Date("2026-11-25T15:00:00Z");
const day = "2026-11-25";
const access = { buxme: "required", userId: "demo-admin" };
function town() {
  return { ok: true, json: async () => [
    { type: "administrative", addresstype: "county", display_name: "Decatur County, Georgia, United States", boundingbox: ["30.69", "31.07", "-84.87", "-84.37"] },
    { type: "administrative", addresstype: "town", display_name: "Decatur, Georgia, United States", boundingbox: ["33.75", "33.79", "-84.32", "-84.27"] },
  ] };
}
function elementsFor(industry) {
  const tag = { [industry.key]: industry.value };
  const place = (housenumber, street) => ({ "addr:housenumber": housenumber, "addr:street": street, "addr:city": "Decatur" });
  return [
    { type: "node", id: 567189376, tags: { name: "Decatur Family Dental", ...tag, ...place("814", "Church Street") } },
    { type: "node", id: 4, tags: { name: "Reynolds and Sons Automotive", ...tag, ...place("1", "Oak Street") } },
    { type: "node", id: 8, tags: { name: "Blank Map Dental", ...tag } },
    { type: "node", id: 9, tags: { name: "Gap Dental", ...tag, ...place("20", "Peachtree Street") } },
  ];
}
function mapFetch(elements) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const address = String(url);
    calls.push({ address, body: options.body ?? "" });
    if (address.includes("nominatim")) return town();
    if (address.includes("overpass")) return { ok: true, json: async () => ({ elements }) };
    if (address.includes("duckduckgo.com")) {
      const query = decodeURIComponent(address.split("q=")[1] || "");
      const link = query.includes("Decatur Family Dental") ? `result__a&uddg=${encodeURIComponent("https://www.decfamilydental.com/")}` : "result__a";
      return { ok: true, text: async () => link };
    }
    if (address.includes("decfamilydental.com")) return { ok: true, url: address, headers: { get: () => "text/html" }, text: async () => "Decatur Family Dental 814 Church Street Decatur GA 30030" };
    if (address.startsWith("https://stale.example")) return { ok: true, url: address, headers: { get: () => "text/html" }, text: async () => "Stale Page Dental 9 Oak Road This domain is parked Copyright 2012 <a href=\"mailto:shop@stale.example\">shop</a> <a href=\"mailto:noreply@example.com\">skip</a>" };
    throw new Error(`unexpected ${address}`);
  };
  return { calls, fetchImpl };
}
test("revenue counts only a contacted deposit or sale", () => {
  const discovered = { business: "website-agency", source: "openstreetmap", stage: "discovered", contacted: false, depositCents: 50000 };
  assert.equal(pipeline({ leads: [discovered], drafts: [] }).revenueCents, 0);
  assert.equal(pipeline({ leads: [discovered], drafts: [] }).discovered, 1);
  assert.equal(pipeline({ leads: [{ ...discovered, stage: "sold" }], drafts: [] }).revenueCents, 0);
  const paid = { business: "website-agency", stage: "deposit", contacted: true, depositCents: 50000 };
  assert.equal(pipeline({ leads: [paid], drafts: [] }).revenueCents, 50000);
  assert.equal(pipeline({ leads: [paid], drafts: [] }).deposits, 1);
  assert.equal(pipeline({ leads: [{ ...paid, stage: "sold", depositCents: 10000 }], drafts: [] }).completed, 1);
  const blank = { business: "website-agency", title: "Offer for Example Dental", body: "Price: blank until you set it." };
  const priced = { ...blank, body: "Price: $2,400" };
  assert.equal(pipeline({ leads: [], drafts: [blank] }).quotes, 0);
  assert.equal(pipeline({ leads: [], drafts: [priced] }).quotes, 1);
});
test("an approval outranks an unpriced offer", () => {
  const offer = chooseWork({ drafts: [{ kind: "offer", status: "draft", title: "Offer for Example Dental", business: "website-agency" }], settings: { discoveryArea: "Decatur, Georgia" } });
  assert.match(offer.reason, /needs a price/);
  assert.match(offer.reason, /not revenue/);
  const waiting = chooseWork({ drafts: [{ status: "needs-christian", title: "Reply to Northline Dental", business: "website-agency" }, { kind: "offer", status: "draft", title: "Offer for Example Dental" }] });
  assert.match(waiting.reason, /Reply to Northline Dental/);
  assert.match(chooseWork({}).reason, /No prospect was invented/);
  assert.match(chooseWork({}).reason, /not a successful research result/);
  assert.doesNotMatch(chooseWork({ settings: { sources: { research: { successful: true } } } }).reason, /not a successful research result/);
  assert.match(chooseWork({}).reason, /not limited to one city/);
  assert.match(chooseWork({}).reason, /Georgia/);
  const asked = {
    id: "ask", business: "website-agency", source: "public-request", stage: "discovered", contacted: false,
    name: "Northside Bakehouse", email: "owner@northside.example",
    sourceUrl: "https://northside.example/hire",
    evidence: "The public page asks for a website. We are looking for a web designer.",
  };
  assert.equal(pipeline({ leads: [asked], drafts: [] }).discovered, 1);
  const picked = chooseWork({
    leads: [
      { id: "chain", name: "Pep Boys", email: "", source: "openstreetmap", sourceUrl: "https://www.openstreetmap.org/node/1", evidence: "The page says it is unfinished or for sale. The page matches the name and phone." },
      asked,
    ],
    drafts: [
      { kind: "offer", status: "draft", leadId: "chain", title: "Offer for Pep Boys" },
      { kind: "offer", status: "draft", leadId: "ask", title: "Offer for Northside Bakehouse" },
    ],
    settings: { sources: { outreach: { reason: "Outreach is not sent. Set JARVIS_POSTAL_ADDRESS on the budgetos project." } } },
  });
  assert.match(picked.reason, /Northside Bakehouse/);
  assert.match(picked.reason, /postal address/);
  assert.match(picked.reason, /public email is saved/);
  assert.doesNotMatch(picked.reason, /owner@northside.example/);
});
test("page evidence and private urls stay factual", () => {
  assert.match(pageEvidence("This domain is parked", now), /unfinished or for sale/);
  assert.equal(pageEvidence("Copyright 2014", now), "");
  assert.equal(pageEvidence("© 2014 copyright 2024", now), "");
  assert.equal(publicHttpUrl("http://127.0.0.1/secret"), "");
  assert.equal(publicHttpUrl("http://10.0.0.8/cost"), "");
  assert.equal(publicHttpUrl("https://user:pass@healthy.example"), "");
  assert.equal(industryFor(new Date("2026-01-01T15:00:00Z")).id, "dental");
});
test("a saved city stores only evidenced businesses and an unpriced offer", async () => {
  const industry = industryFor(now);
  const map = mapFetch(elementsFor(industry));
  const dir = await mkdtemp(join(tmpdir(), "jarvis-find-"));
  const app = createApp({ dataDir: dir, env: {}, fetchImpl: map.fetchImpl, now: () => now.getTime() });
  await app.store.update(day, state => {
    state.settings.discoveryArea = "Decatur, Georgia";
    state.leads.push({ id: "bad-decatur", business: "website-agency", name: "Decatur Family Dental", url: "", note: "OpenStreetMap lists no website.", stage: "discovered", source: "openstreetmap", sourceId: "node/567189376", sourceUrl: "https://www.openstreetmap.org/node/567189376", industry: "dental", evidence: "OpenStreetMap lists no website.", contacted: false, createdAt: now.toISOString() });
    state.drafts.push({ id: "bad-offer", business: "website-agency", leadId: "bad-decatur", kind: "offer", status: "draft", title: "Offer for Decatur Family Dental", body: "Price: blank until you set it.", externalAction: "not_performed", createdAt: now.toISOString() });
    reviewTask(state, createTask(state, { title: "Prepare scanner notes", business: "drivenest", detail: "Supplier cost is unknown." }, {}).id, "approved");
  });
  const first = await app.collectInbox();
  const second = await app.collectInbox();
  assert.equal(first.sent, false);
  assert.equal(first.run.action, "approved");
  assert.ok(first.worker.completed.length >= 1);
  assert.equal(second.sent, false);
  assert.equal(map.calls.filter(call => call.address.includes("overpass")).length >= 2, true);
  assert.match(map.calls.find(call => call.address.includes("overpass")).body, /33\.75/);
  assert.doesNotMatch(map.calls.find(call => call.address.includes("overpass")).body, /30\.69/);
  const saved = await app.store.read(day);
  assert.equal(saved.settings.researchCursor > 0, true);
  const decatur = saved.leads.find(lead => lead.name === "Decatur Family Dental");
  const gap = saved.leads.find(lead => lead.name === "Gap Dental");
  assert.equal(decatur.stage, "checked");
  assert.equal(decatur.url, "https://www.decfamilydental.com/");
  assert.match(decatur.evidence, /address/);
  assert.doesNotMatch(decatur.evidence, /lists no website/);
  assert.equal(gap.stage, "discovered");
  assert.match(gap.evidence, /No website matched Gap Dental at 20 Peachtree Street/);
  assert.equal(saved.leads.some(lead => lead.name === "Blank Map Dental" || lead.name === "Reynolds and Sons Automotive"), false);
  assert.equal(saved.reports.at(-1).pipeline.revenueCents, 0);
  assert.equal(saved.reports.at(-1).pipeline.discovered, 1);
  const offers = saved.drafts.filter(draft => draft.kind === "offer");
  assert.equal(offers.length, 1);
  assert.match(offers[0].title, /Gap Dental/);
  assert.equal(saved.drafts.every(draft => draft.status === "draft" && draft.externalAction === "not_performed"), true);
  assert.doesNotMatch(saved.drafts.map(draft => draft.title).join(" "), /Decatur/);
  assert.match(offers[0].body, /not been contacted/);
  assert.match(offers[0].body, /not revenue/);
  assert.doesNotMatch(offers[0].body, /\$\s?\d/);
  assert.match(saved.logs.map(entry => entry.message).join(" "), /exclusion list/);
  assert.match(saved.reports.at(-1).blocked.join(" "), /No campaign was ranked/);
  assert.match(saved.reports.at(-1).blocked.join(" "), /No DriveNest product was recommended/);
  assert.match(saved.reports.at(-1).choice, /Offer for Gap Dental/);
  assert.match(saved.reports.map(report => (report.accomplished || []).join(" ")).join(" "), /decfamilydental\.com/);
});
test("an outdated page is evidence and a failed lookup invents nothing", async () => {
  const industry = industryFor(now);
  const stale = [{ type: "node", id: 9, tags: { name: "Stale Page Dental", [industry.key]: industry.value, website: "https://stale.example", "addr:housenumber": "9", "addr:street": "Oak Road", "addr:city": "Decatur" } }];
  const found = await searchBusinesses({ area: "Decatur, Georgia", now, fetchImpl: mapFetch(stale).fetchImpl });
  assert.equal(found.prospects.length, 1);
  assert.match(found.prospects[0].evidence, /unfinished or for sale/);
  assert.equal(found.prospects[0].email, "shop@stale.example");
  assert.doesNotMatch(found.prospects[0].evidence, /shop@stale/);
  const huge = mapFetch([]);
  huge.fetchImpl = async (url) => {
    if (String(url).includes("nominatim")) return { ok: true, json: async () => [{ type: "city", addresstype: "city", display_name: "Georgia, United States", boundingbox: ["30.0", "35.0", "-86.0", "-80.0"] }] };
    throw new Error("overpass should not run");
  };
  const tooBig = await searchBusinesses({ area: "Georgia", now, fetchImpl: huge.fetchImpl });
  assert.equal(tooBig.prospects.length, 0);
  assert.match(tooBig.error, /too large/);
  const missing = await searchBusinesses({ area: "Nowhereville, Georgia", now, fetchImpl: async (url) => String(url).includes("nominatim") ? { ok: true, json: async () => [] } : { ok: false, status: 500 } });
  assert.match(missing.error, /not found/);
  assert.equal(missing.prospects.length, 0);
});
test("the daily check searches the national route and invents nothing when lookup fails", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-quiet-"));
  const calls = [];
  const app = createApp({
    dataDir: dir,
    env: {},
    fetchImpl: async (url) => { calls.push(String(url)); return { ok: false, status: 503, json: async () => ({}) }; },
    now: () => now.getTime(),
  });
  await app.collectInbox();
  const saved = await app.store.read(day);
  assert.equal(saved.leads.length, 0);
  assert.match(saved.reports[0].accomplished.join(" "), /No prospects were invented/);
  assert.match(calls.find(url => url.includes("nominatim")) || "", /Georgia/);
  assert.match(saved.settings.sources.research.note, /not limited to one city/);
  assert.match(saved.settings.connections.redis.reason, /not configured/);
  assert.match(saved.settings.connections.twilio.reason, /not dialed/);
  assert.equal(saved.settings.lastOutreach.sent, false);
});
test("the city route refuses a blank city and does not contact anyone", async () => {
  const industry = industryFor(now);
  const map = mapFetch(elementsFor(industry));
  const dir = await mkdtemp(join(tmpdir(), "jarvis-city-"));
  const app = createApp({ dataDir: dir, env: {}, fetchImpl: map.fetchImpl, now: () => now.getTime() });
  const post = (area) => app.handle(new Request("http://127.0.0.1/api/discovery", {
    method: "POST", headers: { "content-type": "application/json", "x-jarvis-client": "dashboard" }, body: JSON.stringify({ area }),
  }), access);
  const bad = await post(" ");
  assert.equal(bad.status, 400);
  const response = await post("Decatur, Georgia");
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.equal(body.sent, false);
  assert.equal(body.contacted, false);
  assert.equal(body.report.pipeline.revenueCents, 0);
  const repeat = await post("Decatur, Georgia");
  assert.equal(repeat.status, 200);
  assert.equal(map.calls.filter(call => call.address.includes("nominatim")).length, 1);
});
test("a later city timeout keeps the businesses already found", async () => {
  const industry = industryFor(now);
  let overpass = 0;
  const fetchImpl = async (url) => {
    const address = String(url);
    if (address.includes("nominatim")) return town();
    if (address.includes("overpass")) {
      overpass += 1;
      if (overpass > 1) throw new Error("timeout");
      return { ok: true, json: async () => ({ elements: elementsFor(industry) }) };
    }
    if (address.includes("duckduckgo.com")) return { ok: true, text: async () => "result__a" };
    throw new Error(`unexpected ${address}`);
  };
  const found = await searchRoute({ areas: ["Decatur, Georgia", "Savannah, Georgia"], now, fetchImpl, deadline: Date.now() + 20000 });
  assert.deepEqual(found.areas, ["Decatur, Georgia"]);
  assert.deepEqual(found.retry, ["Savannah, Georgia"]);
  assert.equal(found.advanced, 2);
  assert.match(found.error, /did not respond/);
  assert.equal(found.prospects.some(item => item.name === "Gap Dental"), true);
  const state = { leads: [], drafts: [], logs: [], settings: {} };
  const report = applyDiscovery(state, found, { area: found.areas.join(", "), now });
  assert.equal(state.leads.some(lead => lead.name === "Gap Dental" && lead.stage === "discovered" && lead.contacted === false), true);
  assert.match(report.accomplished.join(" "), /None were contacted/);
  assert.match(report.accomplished.join(" "), /did not respond/);
  assert.equal(report.pipeline.revenueCents, 0);
  const queued = { settings: {} };
  rememberRetry(queued, "Huntsville, Alabama", now);
  const firstWait = Date.parse(queued.settings.researchRetries[0].nextAt) - now.getTime();
  rememberRetry(queued, "Huntsville, Alabama", now);
  const secondWait = Date.parse(queued.settings.researchRetries[0].nextAt) - now.getTime();
  assert.equal(queued.settings.researchRetries.length, 1);
  assert.equal(queued.settings.researchRetries[0].attempts, 2);
  assert.equal(secondWait > firstWait, true);
  const held = { leads: [{ id: "old", business: "website-agency", name: "Kelly Example", stage: "discovered", evidence: "The page copyright is 2009. The page matches the name and phone.", note: "The page copyright is 2009.", contacted: false }], drafts: [{ id: "offer", leadId: "old", kind: "offer", status: "draft", title: "Offer for Kelly Example" }] };
  assert.deepEqual(releaseCopyrightOnly(held), ["Kelly Example"]);
  assert.equal(held.leads[0].stage, "checked");
  assert.equal(held.drafts.length, 0);
  assert.match(held.leads[0].evidence, /not a website problem/);
});

test("saved prospects become separate unsent offers and listing search pauses at the daily target", () => {
  const state = {
    leads: [
      { id: "a", business: "website-agency", source: "openstreetmap", name: "Gap Dental", stage: "discovered", industry: "dental", evidence: "No website matched Gap Dental.", sourceUrl: "https://www.openstreetmap.org/node/1", contacted: false },
      { id: "b", business: "website-agency", source: "openstreetmap", name: "Second Dental", stage: "discovered", industry: "dental", evidence: "The page says it is unfinished or for sale. The page matches the name and address.", sourceUrl: "https://www.openstreetmap.org/node/2", contacted: false },
      { id: "thin", business: "website-agency", source: "openstreetmap", name: "Scanned Only", stage: "discovered", industry: "dental", evidence: "A public listing was scanned.", sourceUrl: "https://example.com/listing", contacted: false },
      { id: "c", business: "website-agency", source: "openstreetmap", name: "Atlanta Auto Diesel", stage: "discovered", industry: "automotive", evidence: "No website matched.", sourceUrl: "https://www.openstreetmap.org/node/3", contacted: false },
      { id: "d", business: "website-agency", source: "openstreetmap", name: "Has A Site", stage: "checked", industry: "dental", evidence: "The page matches the name and address.", contacted: false },
    ],
    drafts: [],
    tasks: [],
    settings: { sources: { research: { day: "2026-12-02", examined: 1082 } } },
  };
  const names = prepareUnsentOffers(state, new Date("2026-12-02T21:00:00Z"), 3);
  assert.deepEqual(names, ["Gap Dental", "Second Dental"]);
  assert.equal(state.drafts.some(draft => draft.leadId === "thin"), false);
  assert.equal(state.drafts.length, 2);
  assert.equal(state.drafts.every(draft => draft.status === "draft" && draft.externalAction === "not_performed" && /Nothing was sent/.test(draft.body)), true);
  assert.equal(prepareUnsentOffers(state, new Date("2026-12-02T21:00:00Z"), 3).length, 0);
  const plan = advanceAutonomy(state, { now: new Date("2026-12-02T22:30:00Z"), ready: {} });
  assert.equal(state.tasks.some(task => /Continue United States research/.test(task.title)), false);
  assert.equal(state.tasks.some(task => task.title === "Qualify saved prospects into unsent offers"), true);
  assert.equal(plan.created.length >= 1, true);
});

test("a failed map lookup keeps a named public website request", async () => {
  assert.equal(intentQuote("Copyright 2014. All rights reserved."), "");
  assert.equal(intentName("How to hire a web designer"), "");
  const found = await searchRoute({
    areas: ["Decatur, Georgia"],
    now: new Date("2026-12-03T18:00:00Z"),
    deadline: Date.now() + 5000,
    fetchImpl: async (url) => {
      const target = String(url);
      if (target.includes("nominatim") || target.includes("overpass")) throw new Error("down");
      if (target.includes("duckduckgo")) {
        return { ok: true, text: async () => "[Northside Bakehouse](https://northside.example/hire)\n[How to hire a web designer](https://guide.example/how)\n[Reynolds and Sons Automotive](https://reynolds.example/shop)" };
      }
      if (target.includes("northside.example")) return { ok: true, text: async () => "We are looking for a web designer for the shop. mailto:owner@northside.example" };
      if (target.includes("guide.example")) return { ok: true, text: async () => "Looking for a web designer? Read this guide." };
      if (target.includes("reynolds.example")) return { ok: true, text: async () => "Reynolds and Sons Automotive is looking for a web designer." };
      throw new Error(target);
    },
  });
  assert.equal(found.retry[0], "Decatur, Georgia");
  assert.equal(found.prospects.length, 1);
  assert.equal(found.prospects[0].name, "Northside Bakehouse");
  assert.equal(found.prospects[0].source, "public-request");
  assert.equal(found.prospects[0].email, "owner@northside.example");
  assert.match(found.prospects[0].evidence, /asks for a website/);
  const state = { leads: [], drafts: [], logs: [], tasks: [], reports: [], approvals: [], previews: [], settings: {} };
  applyDiscovery(state, found, { area: "Decatur, Georgia", now: new Date("2026-12-03T18:00:00Z") });
  assert.equal(state.leads[0].stage, "discovered");
  assert.equal(state.leads[0].source, "public-request");
  assert.equal(state.drafts.length, 1);
  assert.match(state.drafts[0].body, /public page/);
  assert.doesNotMatch(state.drafts[0].body, /\$\s?\d/);
  state.leads.unshift({ id: "map", business: "website-agency", source: "openstreetmap", name: "Gap Dental", stage: "discovered", industry: "dental", evidence: "No website matched Gap Dental.", sourceUrl: "https://www.openstreetmap.org/node/1", contacted: false });
  state.drafts = [];
  assert.deepEqual(prepareUnsentOffers(state, new Date("2026-12-03T18:00:00Z"), 1), ["Northside Bakehouse"]);
});
