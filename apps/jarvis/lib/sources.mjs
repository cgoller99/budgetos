import { etDay } from "./operator.mjs";

const STORE = "unungx-1m.myshopify.com";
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

export function researchNote(examined) {
  const count = Number.isInteger(examined) && examined >= 0 ? examined : 0;
  return `Examined ${count} public listing${count === 1 ? "" : "s"} this run. The daily research target is ${DAILY_RESEARCH_TARGET}. The hosted run continues on the next check. No prospect was invented.`;
}

export function outreachStatus(env = {}) {
  const missing = [
    !env.RESEND_API_KEY?.trim() && "RESEND_API_KEY",
    !(env.RESEND_FROM_EMAIL?.trim() || env.JARVIS_OUTREACH_FROM?.trim()) && "RESEND_FROM_EMAIL",
    !env.JARVIS_POSTAL_ADDRESS?.trim() && "JARVIS_POSTAL_ADDRESS",
  ].filter(Boolean);
  if (missing.length) {
    return { ready: false, reason: `Outreach is not sent. Set ${missing.join(", ")} on the budgetos project. Every email needs a postal address, one recipient, and an opt-out. Nothing was sent.` };
  }
  return { ready: true, reason: "One outreach email can be sent to a verified public contact after the exclusion list and opt-out check. Nothing was sent in this check." };
}

export async function readShopify(env = {}, fetchImpl = fetch) {
  const shop = String(env.SHOPIFY_STORE_DOMAIN || STORE).trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) {
    return { connected: false, shop, products: [], reason: "The Shopify store domain is not a myshopify.com host. No product or margin was invented." };
  }
  const token = env.SHOPIFY_ADMIN_TOKEN?.trim() || "";
  if (!token) {
    return { connected: false, shop, products: [], reason: `The DriveNest store is ${shop}. Set SHOPIFY_ADMIN_TOKEN on the budgetos project. The red V410 supplier cost is unknown, so margin is unknown. Nothing was published.` };
  }
  let response;
  try {
    response = await fetchImpl(`https://${shop}/admin/api/2024-10/products.json?limit=20`, {
      headers: { "X-Shopify-Access-Token": token, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return { connected: false, shop, products: [], reason: "Shopify did not respond. No product or margin was invented." };
  }
  if (!response?.ok || typeof response.json !== "function") {
    return { connected: false, shop, products: [], reason: `Shopify returned ${response?.status || "no status"}. No product or margin was invented.` };
  }
  const body = await response.json();
  const products = (Array.isArray(body?.products) ? body.products : []).slice(0, 20).map(product => ({
    title: clip(product?.title).slice(0, 140),
    status: clip(product?.status).slice(0, 20),
    price: clip(product?.variants?.[0]?.price).slice(0, 20),
  })).filter(product => product.title);
  const scanner = products.find(product => /v410/i.test(product.title));
  const reason = scanner
    ? `${scanner.title} is listed${scanner.price ? ` at ${scanner.price}` : ""}. Supplier delivered cost is not in Shopify, so margin is unknown. Nothing was published.`
    : `Shopify returned ${products.length} product${products.length === 1 ? "" : "s"}. The red V410 supplier cost is not in the store, so margin is unknown. Nothing was published.`;
  return { connected: true, shop, products, reason };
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
    drivenest: { connected: snapshot.drivenest?.connected === true, reason: clip(snapshot.drivenest?.reason) },
    outreach: { ready: snapshot.outreach?.ready === true, reason: clip(snapshot.outreach?.reason) },
    research: { target: DAILY_RESEARCH_TARGET, examined: Number.isInteger(snapshot.research?.examined) ? snapshot.research.examined : 0, note: clip(snapshot.research?.note) },
  };
  state.settings.sources = sources;
  const day = etDay(now);
  const report = [...state.reports].reverse().find(item => etDay(item.at) === day);
  if (!report) return sources;
  report.blocked ??= [];
  for (const line of [sources.buxme.reason, sources.drivenest.reason, sources.outreach.reason, sources.research.note]) {
    if (line && !report.blocked.includes(line)) report.blocked.push(line);
  }
  return sources;
}
