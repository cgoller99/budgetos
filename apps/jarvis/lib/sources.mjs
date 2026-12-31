import { randomUUID, createHash } from "node:crypto";
import { agencyIdentity } from "./agency-followup.mjs";
import { etDay, EXCLUSIONS } from "./operator.mjs";
import { publicPageUrl } from "./webSearch.mjs";

import {driveNestHost as STORE,driveNestApi,validShop} from './drivenest-shop.mjs';
const CITY = /^[\p{L}\p{N}\s,.'-]{2,80}$/u;
export const DAILY_RESEARCH_TARGET = 1000;

function clip(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 400);
}

export function agencyArea(settings, env = {}) {
  const saved = String(settings?.discoveryArea ?? "").trim();
  if (CITY.test(saved)) return saved;
  const configured = String(env.JARVIS_AGENCY_CITY ?? "").trim();
  return CITY.test(configured) ? configured : "";
}

export function parseMoney(value) {
  const text = String(value ?? "").trim();
  return /^\d+(\.\d{1,2})?$/.test(text) ? Number(text) : null;
}

export function usableProspect(item) {
  const name = String(item?.name || "").trim();
  const sourceUrl = String(item?.sourceUrl || "");
  const evidence = String(item?.evidence || "").trim();
  if (name.length < 2 || evidence.length < 20) return false;
  if (!/^https:\/\/www\.openstreetmap\.org\/(node|way)\/\d+$/.test(sourceUrl)) return false;
  const finding = /matches the name and (phone|address)|No website matched|outdated|unfinished|for sale/i.test(evidence);
  const reach = Boolean(item?.email) || /\bphone\b|\baddress\b|No website matched/i.test(evidence);
  return finding && reach;
}

export function assessResearch({ prospects = [], shop = {}, buxme = {}, env = {} } = {}) {
  const usable = (Array.isArray(prospects) ? prospects : []).filter(usableProspect);
  const vexora = {
    ok: usable.length > 0,
    usable: usable.length,
    reason: usable.length
      ? `${usable.length} Vexora prospect${usable.length === 1 ? "" : "s"} have a public listing and a checked website finding. Nothing was contacted.`
      : "No usable Vexora evidence. A scanned listing without a checked website finding is not a result. Nothing was contacted.",
  };
  const supplier = shop?.supplierVerified === true;
  const delivered = parseMoney(shop?.cost ?? env.JARVIS_DRIVENEST_COST);
  const shipping = parseMoney(shop?.shipping ?? env.JARVIS_DRIVENEST_SHIPPING);
  const drivenestMissing = [
    !supplier && "verified supplier availability",
    delivered == null && "delivered cost",
    shipping == null && "shipping",
  ].filter(Boolean);
  const drivenest = {
    ok: drivenestMissing.length === 0,
    supplier,
    deliveredCost: delivered,
    shipping,
    reason: drivenestMissing.length
      ? `DriveNest research is not successful. Missing ${drivenestMissing.join(", ")}. Nothing was purchased or published.`
      : `Supplier availability, delivered cost ${delivered.toFixed(2)}, and shipping ${shipping.toFixed(2)} are on file. Nothing was purchased or published.`,
  };
  const audience = buxme?.connected === true && Number.isInteger(buxme.subscriptions);
  const source = publicPageUrl(env.JARVIS_BUXME_SOURCE).startsWith("https://");
  const buxmeMissing = [
    !audience && "a live subscription count",
    !source && "an owner-recorded footage or screenshot URL",
    "an authorized publishing destination",
  ].filter(Boolean);
  const buxmeReport = {
    ok: false,
    audience: audience ? buxme.subscriptions : null,
    source,
    publisher: false,
    reason: `Buxme research is not successful. Missing ${buxmeMissing.join(", ")}. No video was posted.`,
  };
  return {
    successful: vexora.ok || drivenest.ok || buxmeReport.ok,
    vexora,
    drivenest,
    buxme: buxmeReport,
  };
}

export function researchNote(examined, places = [], next = "", evidence = null) {
  const count = Number.isInteger(examined) && examined >= 0 ? examined : 0;
  const where = places.length ? ` This pass covered ${places.join(", ")}.` : "";
  const follow = next ? ` Next is ${next}.` : "";
  const verdict = evidence?.successful === true
    ? "Usable evidence is recorded."
    : "This pass is not a successful research result.";
  return `${verdict} Examined ${count} public listing${count === 1 ? "" : "s"} today.${where}${follow} The daily research target is ${DAILY_RESEARCH_TARGET}. The route covers the United States, starting in Georgia, and is not limited to one city. No prospect was invented.`;
}

export function outreachStatus(env = {}) {
  const missing = [
    !env.RESEND_API_KEY?.trim() && "RESEND_API_KEY",
    !(env.RESEND_FROM_EMAIL?.trim() || env.JARVIS_OUTREACH_FROM?.trim()) && "RESEND_FROM_EMAIL",
    !env.JARVIS_POSTAL_ADDRESS?.trim() && "JARVIS_POSTAL_ADDRESS",
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.JARVIS_VEXORA_REPLY_TO?.trim() || "") && "JARVIS_VEXORA_REPLY_TO",
  ].filter(Boolean);
  if (missing.length) {
    return { ready: false, reason: `Outreach is not sent. Set ${missing.join(", ")} on the budgetos project. Every email needs a postal address, one recipient, and an opt-out. Nothing was sent.` };
  }
  return { ready: true, reason: "One outreach email can be sent to a verified public contact after the exclusion list and opt-out check. Nothing was sent in this check." };
}

export async function readSupplierAvailability(env = {}, fetchImpl = fetch) {
  const url = publicPageUrl(env.JARVIS_DRIVENEST_SUPPLIER_URL);
  if (!url.startsWith("https://")) return { verified: false, reason: "No public supplier page is saved." };
  try {
    const response = await fetchImpl(url, {
      headers: { Accept: "text/html", "User-Agent": "JarvisOps/1.0 (https://buxme.co)" },
      signal: AbortSignal.timeout(8000),
    });
    if (!response?.ok || typeof response.text !== "function") return { verified: false, reason: "The supplier page did not respond." };
    const text = String(await response.text()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 4000);
    const verified = /in stock|available|ships|shipping/i.test(text);
    return { verified, reason: verified ? "The supplier page says the item is available." : "The supplier page did not show availability." };
  } catch {
    return { verified: false, reason: "The supplier page did not respond." };
  }
}

// Only aggregate tracked Shopify inventory. Availability here is not supplier fulfillment.
function productInventory(raw,partial) {
 if(!Array.isArray(raw))return {status:"unavailable",activeProducts:null,stockedProducts:null,outOfStockDeniedProducts:null,oversellRiskProducts:null,unverifiedProducts:null};
 const r={status:partial?"partial":"complete",activeProducts:0,stockedProducts:0,outOfStockDeniedProducts:0,oversellRiskProducts:0,unverifiedProducts:0};
 for(const p of raw.slice(0,20)){
  if(!p||!["active","draft","archived"].includes(p.status)){r.status="partial";continue}
  if(p.status!=="active")continue;
  r.activeProducts++;
  const vs=Array.isArray(p.variants)?p.variants:[];
  const known=v=>v&&typeof v.inventory_management==="string"&&!!v.inventory_management.trim()&&Number.isSafeInteger(v.inventory_quantity)&&["deny","continue"].includes(v.inventory_policy);
  if(vs.some(v=>known(v)&&v.inventory_quantity>0))r.stockedProducts++;
  if(vs.length&&vs.every(v=>known(v)&&v.inventory_quantity<=0&&v.inventory_policy==="deny"))r.outOfStockDeniedProducts++;
  if(vs.some(v=>v?.inventory_policy==="continue"&&(!known(v)||v.inventory_quantity<=0)))r.oversellRiskProducts++;
  if(!vs.length||vs.some(v=>!known(v)))r.unverifiedProducts++;
 }
 return r;
}
function countInventory(snapshot) {
 const item=snapshot?.inventory;
 if(!item||!["complete","partial"].includes(item.status)||!Number.isSafeInteger(item.activeProducts)||item.activeProducts<0||item.activeProducts>20)return productInventory(null,false);
 const keys=["stockedProducts","outOfStockDeniedProducts","oversellRiskProducts","unverifiedProducts"];
 if(keys.some(k=>!Number.isSafeInteger(item[k])||item[k]<0||item[k]>item.activeProducts))return productInventory(null,false);
 return Object.fromEntries([["status",item.status],["activeProducts",item.activeProducts],...keys.map(k=>[k,item[k]])]);
}
const awaitingFulfillment=o=>["unfulfilled","partial"].includes(o.fulfillment);

export async function readShopify(env = {}, fetchImpl = fetch) {
  const shop = String(env.SHOPIFY_STORE_DOMAIN || STORE).trim().toLowerCase();
  if (!validShop(shop)) {
    return { connected: false, shop, products: [], reason: "The Shopify store domain is not an approved DriveNest host. No product or margin was invented." };
  }
  const token = env.SHOPIFY_ADMIN_TOKEN?.trim() || "";
  if (!token) {
    return { connected: false, shop, products: [], reason: `The DriveNest store is ${shop}. Set SHOPIFY_ADMIN_TOKEN on the budgetos project. The red V410 supplier cost is unknown, so margin is unknown. Nothing was published.` };
  }
  let response;
  try {
    response = await fetchImpl(`https://${shop}/admin/api/${driveNestApi}/products.json?limit=20&fields=title,status,variants`, {
      redirect: "error", headers: { "X-Shopify-Access-Token": token, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return { connected: false, shop, products: [], reason: "Shopify did not respond. No product or margin was invented." };
  }
  if (!response?.ok || typeof response.json !== "function") {
    return { connected: false, shop, products: [], reason: `Shopify returned ${response?.status || "no status"}. No product or margin was invented.` };
  }
  let body;try{body=await response.json()}catch{return {connected:false,shop,products:[],reason:"Shopify product response unreadable. Inventory and margin unknown."}}
  if(!Array.isArray(body?.products))return {connected:false,shop,products:[],reason:"Shopify product response unreadable. Inventory and margin unknown."};
  const inventory=productInventory(body.products,body.products.length>=20||!!response.headers?.get?.("link"));
  const products = body.products.slice(0, 20).map(product => ({
    title: clip(product?.title).slice(0, 140),
    status: clip(product?.status).slice(0, 20),
    price: clip(product?.variants?.[0]?.price).slice(0, 20),
  })).filter(product => product.title);
  const scanner = products.find(product => /v410/i.test(product.title));
  const costRaw = String(env.JARVIS_DRIVENEST_COST ?? "").trim();
  const cost = parseMoney(costRaw);
  const shippingRaw = String(env.JARVIS_DRIVENEST_SHIPPING ?? "").trim();
  const shipping = parseMoney(shippingRaw);
  const price = scanner?.price && /^\d+(\.\d{1,2})?$/.test(scanner.price) ? Number(scanner.price) : null;
  const supplier = {verified:false, reason:"No authenticated supplier receipt for this item and destination."};
  let openOrders = [];
  let orderReadStatus = "unavailable";
  let ordersNote = "Open orders were not read. Nothing was purchased or fulfilled.";
  try {
    const ordersResponse = await fetchImpl(`https://${shop}/admin/api/${driveNestApi}/orders.json?status=open&limit=20&fields=name,financial_status,fulfillment_status`, {
      redirect: "error", headers: { "X-Shopify-Access-Token": token, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (ordersResponse?.ok && typeof ordersResponse.json === "function") {
      const orderBody = await ordersResponse.json();
      if(!Array.isArray(orderBody?.orders)||orderBody.orders.some(o=>!o||typeof o.name!=="string"||!o.name.trim()||!(o.fulfillment_status===null||["unfulfilled","partial","fulfilled","restocked"].includes(o.fulfillment_status)))) throw Error("Unreadable order response");
      orderReadStatus=(orderBody.orders.length>=20||ordersResponse.headers?.get?.("link"))?"partial":"complete";
      openOrders = orderBody.orders.slice(0, 20).map(order => ({
        name: clip(order?.name).slice(0, 20),
        financial: clip(order?.financial_status).slice(0, 20),
        fulfillment: clip(order?.fulfillment_status || "unfulfilled").slice(0, 20),
      })).filter(order => order.name);
      const waiting = openOrders.filter(awaitingFulfillment).length;
      ordersNote = openOrders.length
        ? `${openOrders.length} open order${openOrders.length === 1 ? "" : "s"} on file, ${waiting} unfulfilled. Customer details were not stored. Nothing was purchased or fulfilled.`
        : orderReadStatus==="complete" ? "Shopify returned no open orders. Nothing was purchased or fulfilled." : "Shopify returned no orders on this page; total unknown.";
      if(orderReadStatus==="partial")ordersNote+=" Partial page only; total unknown.";
    } else {
      ordersNote = `Open orders were not readable (${ordersResponse?.status || "no status"}). Nothing was purchased or fulfilled.`;
    }
  } catch {
    ordersNote = "Open orders did not respond. Nothing was purchased or fulfilled.";
  }
  let reason;
  if (scanner && price != null && cost != null) {
    const margin = Math.round((price - cost) * 100) / 100;
    reason = `${scanner.title} is listed at ${scanner.price}. Owner-recorded delivered cost is ${costRaw}. Computed margin before fees is ${margin.toFixed(2)}. Nothing was published.`;
  } else if (scanner) {
    reason = `${scanner.title} is listed${scanner.price ? ` at ${scanner.price}` : ""}. ${cost != null ? "Listing price is missing, so margin stays unknown." : "Supplier delivered cost is not recorded, so margin is unknown."} Nothing was published.`;
  } else {
    reason = `Shopify returned ${products.length} product${products.length === 1 ? "" : "s"}. The red V410 supplier cost ${cost != null ? `is recorded as ${costRaw}, but the listing was not found` : "is not recorded"}, so margin is unknown. Nothing was published.`;
  }
  const unfulfilled = openOrders.filter(awaitingFulfillment).length;
  const paidAwaitingFulfillment=openOrders.filter(o=>awaitingFulfillment(o)&&o.financial==="paid").length;
  const financialKnown=openOrders.every(o=>["pending","authorized","partially_paid","paid","partially_refunded","refunded","voided","expired"].includes(o.financial));
  const active = products.some(product => product.status === "active");
  const successful = active && supplier.verified && cost != null && shipping != null;
  const evidenceNote = successful
    ? `Supplier availability, delivered cost ${cost.toFixed(2)}, and shipping ${shipping.toFixed(2)} are on file.`
    : `${supplier.reason} ${shipping == null ? "Shipping is not recorded." : `Owner-recorded shipping is ${shipping.toFixed(2)}.`} This is not a successful sourcing result.`;
  return {
    connected: true,
    shop,
    products,
    inventory,
    cost,
    shipping,
    supplierVerified: supplier.verified,
    successful,
    price,
    orderReadStatus,
    openOrders: orderReadStatus==="complete" ? openOrders.length : null,
    unfulfilled: orderReadStatus==="complete" ? unfulfilled : null,
    paidAwaitingFulfillment: orderReadStatus==="complete"&&financialKnown ? paidAwaitingFulfillment : null,
    reason: `${reason} ${ordersNote} ${evidenceNote}`,
  };
}

export async function readBuxme(env = {}, fetchImpl = fetch) {
  const key = env.STRIPE_SECRET_KEY?.trim() || "";
  if (!key) {
    return { connected: false, subscriptions: null, reason: "Buxme subscriptions are not connected. Set STRIPE_SECRET_KEY on the budgetos project to read the active subscription count. App Store downloads are separate. No count was invented and no second video was posted." };
  }
  let response;
  try {
    response = await fetchImpl("https://api.stripe.com/v1/subscriptions?status=active&limit=100", {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return { connected: false, subscriptions: null, reason: "Stripe did not respond. No signup count was invented." };
  }
  if (!response?.ok || typeof response.json !== "function") {
    return { connected: false, subscriptions: null, reason: `Stripe returned ${response?.status || "no status"}. No signup count was invented.` };
  }
  const body = await response.json();
  const count = Array.isArray(body?.data) ? body.data.length : 0;
  const more = body?.has_more === true;
  return {
    connected: true,
    subscriptions: count,
    reason: more
      ? `Stripe shows at least ${count} active subscriptions. No customer record was saved. App Store downloads are not in Stripe. The daily video was not posted again.`
      : `Stripe shows ${count} active subscription${count === 1 ? "" : "s"}. No customer record was saved. App Store downloads are not in Stripe. The daily video was not posted again.`,
  };
}

export function rememberSources(state, snapshot, now = new Date()) {
  state.settings ??= {};
  state.reports ??= [];
  const sources = {
    buxme: { connected: snapshot.buxme?.connected === true, subscriptions: Number.isInteger(snapshot.buxme?.subscriptions) ? snapshot.buxme.subscriptions : null, reason: clip(snapshot.buxme?.reason) },
    drivenest: {
      connected: snapshot.drivenest?.connected === true,
      successful: snapshot.drivenest?.successful === true,
      supplierVerified: snapshot.drivenest?.supplierVerified === true,
      inventory: countInventory(snapshot.drivenest),
      shipping: parseMoney(snapshot.drivenest?.shipping),
      cost: parseMoney(snapshot.drivenest?.cost),
      orderReadStatus: ["complete","partial"].includes(snapshot.drivenest?.orderReadStatus) ? snapshot.drivenest.orderReadStatus : "unavailable",
      openOrders: snapshot.drivenest?.orderReadStatus==="complete" && Number.isSafeInteger(snapshot.drivenest?.openOrders) && snapshot.drivenest.openOrders>=0 ? snapshot.drivenest.openOrders : null,
      unfulfilled: snapshot.drivenest?.orderReadStatus==="complete" && Number.isSafeInteger(snapshot.drivenest?.unfulfilled) && snapshot.drivenest.unfulfilled>=0 ? snapshot.drivenest.unfulfilled : null,
      paidAwaitingFulfillment: snapshot.drivenest?.orderReadStatus==="complete" && Number.isSafeInteger(snapshot.drivenest?.paidAwaitingFulfillment) && snapshot.drivenest.paidAwaitingFulfillment>=0 && Number.isSafeInteger(snapshot.drivenest?.unfulfilled) && snapshot.drivenest.paidAwaitingFulfillment<=snapshot.drivenest.unfulfilled ? snapshot.drivenest.paidAwaitingFulfillment : null,
      reason: clip(snapshot.drivenest?.reason),
    },
    outreach: { ready: snapshot.outreach?.ready === true, reason: clip(snapshot.outreach?.reason) },
    research: {
      day: /^\d{4}-\d{2}-\d{2}$/.test(snapshot.research?.day) ? snapshot.research.day : "",
      target: DAILY_RESEARCH_TARGET,
      examined: Number.isInteger(snapshot.research?.examined) ? snapshot.research.examined : 0,
      prospects: Number.isInteger(snapshot.research?.prospects) ? snapshot.research.prospects : 0,
      discovered: Number.isInteger(snapshot.research?.discovered) ? snapshot.research.discovered : 0,
      successful: snapshot.research?.successful === true,
      vexora: snapshot.research?.vexora === true,
      note: clip(snapshot.research?.note),
    },
  };
  state.settings.sources = sources;
  state.settings.proactiveSourcesAt = new Date(now).toISOString();
  const live = item => ({ configured: item?.configured === true, connected: item?.connected === true, reason: clip(item?.reason) });
  state.settings.connections = {
    gmail: live(snapshot.gmail),
    redis: live(snapshot.redis),
    resend: live(snapshot.resend),
    twilio: live(snapshot.twilio),
    shopify: live(snapshot.shopify),
    stripe: live(snapshot.stripe),
  };
  const day = etDay(now);
  const report = [...state.reports].reverse().find(item => etDay(item.at) === day);
  if (!report) return sources;
  report.blocked ??= [];
  for (const line of [sources.buxme.reason, sources.drivenest.reason, sources.outreach.reason, sources.research.note, ...Object.values(state.settings.connections).map(item => item.reason)]) {
    if (line && !report.blocked.includes(line)) report.blocked.push(line);
  }
  return sources;
}

async function ask(fetchImpl, url, options) {
  const response = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(8000) });
  return { ok: response?.ok === true, status: response?.status || 0 };
}

export async function probeRedis(env = {}, fetchImpl = fetch) {
  const url = String(env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || "").trim();
  const token = String(env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || "").trim();
  if (!url || !token) return { configured: false, connected: false, reason: "Redis is not configured. Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, or the existing KV pair." };
  try {
    const response = await fetchImpl(url.replace(/\/$/, ""), { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(["PING"]), signal: AbortSignal.timeout(8000) });
    const body = response?.ok && typeof response.json === "function" ? await response.json() : {};
    const ok = response?.ok === true && body?.result === "PONG";
    return { configured: true, connected: ok, reason: ok ? "Redis answered PONG." : `Redis returned ${response?.status || "no status"}.` };
  } catch {
    return { configured: true, connected: false, reason: "Redis did not respond." };
  }
}

export async function probeTwilio(env = {}, fetchImpl = fetch) {
  const sid = String(env.TWILIO_ACCOUNT_SID || "").trim();
  const token = String(env.TWILIO_AUTH_TOKEN || "").trim();
  const from = String(env.TWILIO_PHONE_NUMBER || "").trim();
  const verified = String(env.JARVIS_VERIFIED_PHONE_NUMBER || "").trim();
  const missing = [!sid && "TWILIO_ACCOUNT_SID", !token && "TWILIO_AUTH_TOKEN", !from && "TWILIO_PHONE_NUMBER", !verified && "JARVIS_VERIFIED_PHONE_NUMBER"].filter(Boolean);
  if (missing.length) return { configured: false, connected: false, reason: `Twilio is not fully configured. Missing ${missing.join(", ")}. Prospect numbers are not dialed. An approved deal calls only the verified owner number.` };
  if (!/^AC[0-9a-f]{32}$/i.test(sid)) return { configured: true, connected: false, reason: "Twilio account SID is not usable. No call was placed." };
  try {
    const auth = Buffer.from(`${sid}:${token}`).toString("base64");
    const result = await ask(fetchImpl, `https://api.twilio.com/2010-04-01/Accounts/${sid}.json`, { headers: { Authorization: `Basic ${auth}`, Accept: "application/json" } });
    return { configured: true, connected: result.ok, reason: result.ok ? "Twilio accepted the account. No call was placed. Prospect numbers are not dialed." : `Twilio returned ${result.status}. No call was placed.` };
  } catch {
    return { configured: true, connected: false, reason: "Twilio did not respond. No call was placed." };
  }
}

export async function probeResend(env = {}, fetchImpl = fetch) {
  const key = env.RESEND_API_KEY?.trim() || "";
  if (!key) return { configured: false, connected: false, reason: "Resend is not configured. No email was sent." };
  try {
    const result = await ask(fetchImpl, "https://api.resend.com/domains", { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } });
    return { configured: true, connected: result.ok, reason: result.ok ? "Resend accepted the key. No email was sent by this check." : `Resend returned ${result.status}. No email was sent.` };
  } catch {
    return { configured: true, connected: false, reason: "Resend did not respond. No email was sent." };
  }
}

export async function deliverOutreach(state, env = {}, fetchImpl = fetch, now = new Date()) {
  const status = outreachStatus(env);
  state.settings ??= {};
  if (!status.ready) {
    state.settings.lastOutreach = { sent: false, reason: status.reason };
    return state.settings.lastOutreach;
  }
  const lead = (state.leads ?? []).find(item => {
    const email = String(item.email || "").toLowerCase();
    if (item.business !== "website-agency" || item.stage !== "discovered" || item.contacted === true || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return false;
    if (!usableProspect(item) || !/No website matched/i.test(item.evidence || "")) return false;
    if ((state.leads ?? []).filter(l => String(l.email || "").toLowerCase() === email).length !== 1) return false;
    if (state.settings.autoOutreachAttempts?.[agencyIdentity(email)]) return false;
    if (EXCLUSIONS.some(rule => rule.test.test(item.name) || rule.test.test(email))) return false;
    if ((state.previews ?? []).some(p => p.leadId === item.id && p.salesConceptApprovedAt) || Object.values(state.salesOutreach ?? {}).some(r => String(r.email || '').toLowerCase() === email)) return false;
    return !(state.inbox ?? []).some(message => {
      const opted = message.optOut === true || /\b(unsubscribe|stop emailing|remove me|do not contact|opt out)\b/i.test(message.text || "");
      const haystack = `${message.from || ""} ${message.text || ""}`.toLowerCase();
      return (opted || message.excluded === true) && (haystack.includes(email) || message.senderKey === agencyIdentity(email) || agencyIdentity(message.from) === agencyIdentity(email));
    });
  });
  if (!lead) {
    state.settings.lastOutreach = { sent: false, reason: "No qualified prospect has a public email. Nothing was sent." };
    return state.settings.lastOutreach;
  }
  const from = (env.RESEND_FROM_EMAIL || env.JARVIS_OUTREACH_FROM).trim();
  const postal = env.JARVIS_POSTAL_ADDRESS.trim();
  const replyTo = env.JARVIS_VEXORA_REPLY_TO.trim();
  const text = `Hi, Christian from Vexora Digital here. I came across ${lead.name} and couldn't find a matching website in the public listing. If you're interested, I can prepare a mobile-friendly website concept and written quote by email, without a call. No obligation.\nListing: ${lead.sourceUrl}\nChristian | Vexora Digital\nReply STOP to opt out.\n${postal}`;
  const identity = agencyIdentity(lead.email);
  state.settings.autoOutreachAttempts ??= {};
  const key = createHash("sha256").update("jarvis-vexora-first-contact:"+identity).digest("hex");
  state.settings.autoOutreachAttempts[identity] = { status: "sending", at: new Date(now).toISOString() };
  let response;
  try {
    response = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY.trim()}`, "Content-Type": "application/json", "Idempotency-Key": key },
      signal: AbortSignal.timeout(12000),
      body: JSON.stringify({ from, to: [lead.email], reply_to: replyTo, subject: `Website for ${lead.name}`.slice(0, 120), text: text.slice(0, 2000) }),
    });
  } catch {
    response = null;
  }
  if (!response?.ok) {
    state.settings.autoOutreachAttempts[identity].status = "unconfirmed";
    state.settings.lastOutreach = { sent: false, reason: `Resend outcome ${response?.status || "unknown"}; no verified acceptance. Manual reconciliation required before retry.` };
    return state.settings.lastOutreach;
  }
  state.settings.autoOutreachAttempts[identity].status = "accepted";
  lead.contacted = true;
  lead.stage = "contacted";
  const at = new Date(now).toISOString();
  state.logs ??= [];
  state.logs.push({ id: randomUUID(), at, level: "info", message: `Mail provider accepted one offer for ${lead.name}. Delivery and revenue are unconfirmed.`, taskId: null });
  state.settings.lastOutreach = { sent: true, reason: `Mail provider accepted one offer for ${lead.name}. Delivery and revenue are unconfirmed.` };
  return state.settings.lastOutreach;
}
