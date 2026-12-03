import { randomUUID } from "node:crypto";
import { nextResearch } from "./places.mjs";
import { EXCLUSIONS, etDay } from "./operator.mjs";
import { DAILY_RESEARCH_TARGET, usableProspect } from "./sources.mjs";
import { parseReaderLinks } from "./webSearch.mjs";
const UA = "Jarvis/1.0 (https://buxme.co)";
const CITY = /^[\p{L}\p{N}\s,.'-]{2,80}$/u;
const PLACE_KINDS = new Set(["city", "town", "village", "suburb", "municipality", "borough", "hamlet"]);
const SOCIAL = /(?:^|\.)((?:facebook|fb|instagram|tiktok|yelp)\.com|linktr\.ee|linkin\.bio)$/i;
const STALE = /(?:^|\.)(home\.comcast\.net|geocities\.com|angelfire\.com|tripod\.com|members\.aol\.com|homestead\.com)$/i;
const DIRECTORY = /(?:^|\.)((?:facebook|fb|instagram|tiktok|yelp|yellowpages|healthgrades|mapquest|google|bing|duckduckgo)\.com|bbb\.org|wikipedia\.org|linktr\.ee|linkin\.bio)$/i;
const OVERPASS = ["https://overpass.openstreetmap.fr/api/interpreter", "https://overpass-api.de/api/interpreter"];
const SEARCH = "https://html.duckduckgo.com/html/";
const HEADERS = { "User-Agent": UA, Accept: "application/json" };
export const INDUSTRIES = ["dental|dental|amenity|dentist", "legal|legal|office|lawyer", "home|home services|craft|plumber", "restaurant|restaurant|amenity|restaurant", "fitness|fitness|leisure|fitness_centre", "retail|retail|shop|clothes", "professional|professional|office|accountant", "automotive|automotive|shop|car_repair"].map(row => {
  const [id, label, key, value] = row.split("|");
  return { id, label, key, value };
});
export function industryFor(now) {
  const day = etDay(now);
  const index = Math.floor((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${day.slice(0, 4)}-01-01T00:00:00Z`)) / 86400000);
  return INDUSTRIES[((index % INDUSTRIES.length) + INDUSTRIES.length) % INDUSTRIES.length];
}
export function pipeline(state) {
  const counts = { discovered: 0, contacted: 0, replies: 0, quotes: 0, deposits: 0, completed: 0, revenueCents: 0 };
  for (const lead of state.leads ?? []) {
    if (lead.business !== "website-agency") continue;
    const contacted = lead.contacted === true;
    if (lead.stage === "sold") counts.completed += 1;
    else if (lead.stage === "deposit" && Number.isInteger(lead.depositCents)) counts.deposits += 1;
    else if (lead.stage === "quoted") counts.quotes += 1;
    else if (lead.stage === "replied" || lead.stage === "responded") counts.replies += 1;
    else if (contacted || lead.stage === "contacted") counts.contacted += 1;
    else if ((lead.source === "openstreetmap" || lead.source === "public-request") && lead.stage === "discovered") counts.discovered += 1;
    if (contacted && (lead.stage === "deposit" || lead.stage === "sold") && Number.isInteger(lead.depositCents) && lead.depositCents > 0) counts.revenueCents += lead.depositCents;
  }
  const priced = (state.drafts ?? []).filter(draft => draft.business === "website-agency" && /^Offer for /.test(draft.title ?? "") && /\$\s?\d/.test(draft.body ?? "")).length;
  if (!counts.quotes) counts.quotes = priced;
  return counts;
}
function offerRank(state, draft) {
  const lead = (state.leads ?? []).find(item => item.id === draft.leadId);
  const email = Boolean(String(lead?.email || "").trim());
  const request = lead?.source === "public-request" ? 4 : 0;
  return request + (email ? 3 : 0) + (lead && usableProspect(lead) ? 2 : 0);
}
function nextOffer(state) {
  return (state.drafts ?? [])
    .map((draft, index) => ({ draft, index }))
    .filter(row => row.draft.kind === "offer" && row.draft.status === "draft")
    .sort((a, b) => offerRank(state, b.draft) - offerRank(state, a.draft) || a.index - b.index)[0]?.draft || null;
}
export function chooseWork(state) {
  const waiting = (state.drafts ?? []).find(draft => draft.status === "needs-christian");
  if (waiting) return { business: waiting.business, reason: `${waiting.title} is the next step. It needs your approval before anything is sent.` };
  const offer = nextOffer(state);
  if (offer) {
    const lead = (state.leads ?? []).find(item => item.id === offer.leadId);
    const reach = String(lead?.email || "").trim() ? "A public email is saved." : "No public email is saved.";
    const gate = /JARVIS_POSTAL_ADDRESS|Outreach is not sent/i.test(state.settings?.sources?.outreach?.reason || "")
      ? "Sending waits on the postal address in Settings."
      : "Nothing has been sent, and this is not revenue.";
    return { business: "website-agency", reason: `${offer.title} needs a price you approve. ${reach} ${gate}` };
  }
  const open = (state.leads ?? []).find(lead => (lead.source === "openstreetmap" || lead.source === "public-request") && lead.stage === "discovered" && lead.contacted !== true && !(state.drafts ?? []).some(draft => draft.leadId === lead.id));
  if (open) return { business: "website-agency", reason: `Prepare an offer for ${open.name}. They have not been contacted, so this is not revenue.` };
  const issue = (state.issues ?? []).find(item => item.status === "open");
  if (issue) return { business: issue.business || "drivenest", reason: `${issue.title} Nothing will be purchased.` };
  const research = state.settings?.sources?.research;
  const examined = research?.day === etDay(new Date()) ? Number(research.examined) || 0 : 0;
  const drive = state.settings?.sources?.drivenest?.reason || "DriveNest stays held until a supplier cost is on file.";
  const growth = state.settings?.sources?.buxme?.reason || "Buxme stays held until the subscription source answers.";
  const verdict = research?.successful === true ? "" : " The last saved pass is not a successful research result.";
  if (examined >= DAILY_RESEARCH_TARGET) {
    return { business: "website-agency", reason: `Listing search is paused after ${examined} public listings. The next work is an unsent offer for a saved prospect.${verdict} ${drive} ${growth} Nothing will be sent.` };
  }
  const route = nextResearch(state);
  return { business: "website-agency", reason: `Next lookup is ${route.places[0]}, then ${route.next}. Research covers the United States, starting in Georgia, and is not limited to one city.${verdict} ${drive} ${growth} No prospect was invented.` };
}
export function pageEvidence(html) {
  const text = String(html ?? "").slice(0, 500000);
  if (/under construction|coming soon|domain (?:is )?for sale|this domain is parked/i.test(text)) return "The page says it is unfinished or for sale.";
  return "";
}
function blockedLines(extra = []) {
  return [...extra, "Buxme publishing, signups, and subscriptions are not connected. No campaign was ranked or created.", "No verified supplier page with a delivered cost and shipping cost is on file. No DriveNest product was recommended."];
}
function pushReport(state, now, accomplished, extra = []) {
  state.reports ??= [];
  const offer = nextOffer(state);
  const report = {
    id: randomUUID(), at: new Date(now).toISOString(), accomplished, blocked: blockedLines(extra), sent: false,
    needsApproval: (state.drafts ?? []).filter(draft => draft.status === "needs-christian" || (draft.kind === "offer" && draft.status === "draft")).map(draft => draft.title),
    pipeline: pipeline(state), choice: chooseWork(state).reason, offer: offer ? { title: offer.title, body: offer.body } : null,
    prospects: (state.leads ?? []).filter(lead => (lead.source === "openstreetmap" || lead.source === "public-request") && (lead.stage === "discovered" || lead.stage === "checked") && lead.contacted !== true).slice(-8).map(lead => ({ name: lead.name, industry: lead.industry, evidence: lead.evidence, sourceUrl: lead.sourceUrl })),
  };
  state.reports.push(report);
  if (state.reports.length > 14) state.reports.splice(0, state.reports.length - 14);
  return report;
}
export function noteBlockedDay(state, now) {
  state.reports ??= [];
  const prior = [...state.reports].reverse().find(report => etDay(report.at) === etDay(now));
  if (prior) return prior;
  return pushReport(state, now, ["No city is saved, so no business was looked up. No prospects were invented."], ["No city is saved. No prospects were invented."]);
}
function listedWebsite(tags) {
  const raw = String(tags?.website || tags?.["contact:website"] || tags?.url || "").trim();
  return !raw || /^(none|n\/a|na|-|no)$/i.test(raw) ? "" : raw.slice(0, 300);
}
function hostOf(value) {
  try { return new URL(String(value).startsWith("http") ? value : `https://${value}`).hostname; } catch { return ""; }
}
export function publicHttpUrl(value) {
  try {
    const url = new URL(String(value).startsWith("http") ? value : `https://${value}`);
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const [a, b] = host.split(".").map(Number);
    const privateIp = /^\d+\.\d+\.\d+\.\d+$/.test(host) && ([0, 10, 127].includes(a) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168));
    if (url.username || url.password || !/^https?:$/.test(url.protocol) || !host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || host.includes(":") || privateIp) return "";
    return url.toString();
  } catch { return ""; }
}
function identityOf(tags = {}) {
  const phone = String(tags.phone || tags["contact:phone"] || "").replace(/\D/g, "");
  const number = String(tags["addr:housenumber"] || "").trim();
  const road = String(tags["addr:street"] || "").trim();
  if ((!number || !road) && phone.length < 10) return null;
  return { phone: phone.length >= 10 ? phone.slice(-10) : "", number, road, city: String(tags["addr:city"] || "").trim() };
}
function pageMatch(html, name, id) {
  const text = String(html || "").toLowerCase();
  const words = name.toLowerCase().split(/\s+/).filter(word => word.length > 2);
  if (!words.length || words.some(word => !text.includes(word))) return "";
  if (id.phone && text.replace(/\D/g, "").includes(id.phone)) return "phone";
  const road = id.road.toLowerCase().split(/\s+/)[0];
  return id.number && text.includes(id.number) && road && text.includes(road) ? "address" : "";
}
async function pageText(url, fetchImpl) {
  const safe = publicHttpUrl(url);
  if (!safe) return "";
  try {
    const response = await fetchImpl(safe, { method: "GET", redirect: "follow", headers: { "User-Agent": UA, Accept: "text/html" }, signal: AbortSignal.timeout(8000) });
    const moved = typeof response?.url === "string" ? response.url : "";
    const type = response?.headers?.get?.("content-type") ?? "";
    if (!response?.ok || typeof response?.text !== "function" || (moved && !publicHttpUrl(moved)) || (type && !/html|text\/plain/i.test(type)) || DIRECTORY.test(hostOf(moved))) return "";
    return String(await response.text()).slice(0, 500000);
  } catch { return ""; }
}
function resultLinks(html) {
  const found = [];
  for (const match of String(html || "").matchAll(/uddg=([^&"]+)/g)) {
    let url = "";
    try { url = publicHttpUrl(decodeURIComponent(match[1])); } catch { url = ""; }
    if (url && !DIRECTORY.test(hostOf(url)) && !found.includes(url)) found.push(url);
    if (found.length === 2) break;
  }
  return found;
}
function publicEmail(tags) {
  const raw = String(tags?.email || tags?.["contact:email"] || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw) ? raw.slice(0, 120) : "";
}
function pageEmail(html) {
  const match = String(html || "").match(/mailto:\s*([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/i);
  if (!match) return "";
  const email = match[1].toLowerCase().slice(0, 120);
  if (/(^noreply@|^no-reply@|@(?:example\.com|sentry\.io|wixpress\.com|schema\.org)$)/i.test(email)) return "";
  return email;
}
function candidate(element, industry) {
  const tags = element?.tags ?? {};
  const name = String(tags.name ?? "").replace(/[\r\n]/g, " ").trim().slice(0, 80);
  const identity = identityOf(tags);
  if (name.length < 2 || (element?.type !== "node" && element?.type !== "way") || !Number.isInteger(element?.id) || tags[industry.key] !== industry.value || !identity) return null;
  const sourceId = `${element.type}/${element.id}`;
  return { name, sourceId, sourceUrl: `https://www.openstreetmap.org/${sourceId}`, industry: industry.label, listed: listedWebsite(tags), identity, email: publicEmail(tags) };
}
async function judge(item, fetchImpl, now) {
  const where = item.identity.number ? `${item.identity.number} ${item.identity.road}` : `phone ${item.identity.phone}`;
  const verdict = (html, site, matched) => {
    const old = pageEvidence(html, now) || (STALE.test(hostOf(site)) ? `The listed host is outdated (${hostOf(site)}).` : "");
    return { opportunity: Boolean(old), site: old ? "" : site, email: pageEmail(html), evidence: old ? `${old} The page matches the name and ${matched}.` : `Website ${site} matches the name and ${matched}. No offer was drafted.` };
  };
  const listed = publicHttpUrl(item.listed);
  const listedHost = hostOf(listed).toLowerCase();
  if (listed && !DIRECTORY.test(listedHost)) {
    const html = await pageText(listed, fetchImpl);
    const matched = pageMatch(html, item.name, item.identity);
    if (matched) return verdict(html, listed, matched);
  }
  let body = null;
  try {
    const query = [item.name, item.identity.number, item.identity.road, item.identity.city].filter(Boolean).join(" ");
    const search = await fetchImpl(`${SEARCH}?q=${encodeURIComponent(query)}`, { headers: { "User-Agent": UA, Accept: "text/html" }, signal: AbortSignal.timeout(8000) });
    body = search?.ok && typeof search.text === "function" ? await search.text() : null;
  } catch { return null; }
  if (!body || !/result__a|web-result|uddg=/i.test(body)) return null;
  let unread = false;
  for (const link of resultLinks(body)) {
    const html = await pageText(link, fetchImpl);
    const matched = html && pageMatch(html, item.name, item.identity);
    if (matched) return verdict(html, link, matched);
    if (!html) unread = true;
  }
  if (unread) return null;
  const social = listedHost && SOCIAL.test(listedHost) ? ` OpenStreetMap lists only ${listedHost}.` : "";
  return { opportunity: true, site: "", evidence: `No website matched ${item.name} at ${where}.${social}` };
}
async function qualifyAll(elements, industry, fetchImpl, now, prefer = []) {
  const wanted = new Set(prefer);
  const rank = item => (wanted.has(item.sourceId) ? 0 : 2) + (publicHttpUrl(item.listed) && !DIRECTORY.test(hostOf(item.listed)) ? 1 : 0);
  const ranked = elements.map(element => candidate(element, industry)).filter(Boolean).sort((a, b) => rank(a) - rank(b));
  const prospects = [], checked = [];
  let attempts = 0;
  for (const item of ranked) {
    if (attempts >= 8 || prospects.length >= 8) break;
    attempts += 1;
    const verdict = await judge(item, fetchImpl, now);
    if (!verdict) continue;
    (verdict.opportunity ? prospects : checked).push({ name: item.name, sourceId: item.sourceId, sourceUrl: item.sourceUrl, industry: item.industry, evidence: verdict.evidence, site: verdict.site || "", email: item.email || verdict.email || "" });
  }
  return { prospects, checked };
}
async function geocode(area, fetchImpl) {
  const response = await fetchImpl(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(area)}&format=jsonv2&limit=5`, { headers: HEADERS, signal: AbortSignal.timeout(10000) });
  if (!response?.ok) throw new Error("lookup failed");
  const rows = await response.json();
  if (!Array.isArray(rows) || !rows.length) return null;
  const place = rows.find(row => PLACE_KINDS.has(row.type) || PLACE_KINDS.has(row.addresstype)) ?? rows[0];
  const [south, north, west, east] = (place.boundingbox ?? []).map(Number);
  if (![south, north, west, east].every(Number.isFinite) || !(south < north && west < east)) return null;
  return { bbox: { south, west, north, east }, tooLarge: north - south > 0.8 || east - west > 0.8 };
}
async function overpass(bbox, industry, fetchImpl) {
  const box = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`;
  const data = `[out:json][timeout:12];(node["${industry.key}"="${industry.value}"]["name"](${box});way["${industry.key}"="${industry.value}"]["name"](${box}););out center 80;`;
  for (const host of OVERPASS) {
    try {
      const response = await fetchImpl(host, { method: "POST", headers: { ...HEADERS, "Content-Type": "application/x-www-form-urlencoded" }, body: `data=${encodeURIComponent(data)}`, signal: AbortSignal.timeout(8000) });
      if (!response?.ok || typeof response.json !== "function") continue;
      const body = await response.json();
      if (Array.isArray(body?.elements)) return body.elements;
    } catch { /* try the next public search server */ }
  }
  throw new Error("lookup failed");
}
export function rememberRetry(state, area, now) {
  const clean = String(area ?? "").trim();
  if (!CITY.test(clean)) return;
  state.settings ??= {};
  const list = Array.isArray(state.settings.researchRetries) ? state.settings.researchRetries : [];
  const prior = list.find(item => item.area === clean);
  const attempts = Math.min(8, (Number(prior?.attempts) || 0) + 1);
  const waitMs = Math.min(6 * 60 * 60 * 1000, 15 * 60 * 1000 * 2 ** (attempts - 1));
  const next = { area: clean, attempts, nextAt: new Date(new Date(now).getTime() + waitMs).toISOString() };
  state.settings.researchRetries = [next, ...list.filter(item => item.area !== clean)].slice(0, 20);
}
export function dueRetries(state, now, limit = 2) {
  const time = new Date(now).getTime();
  return (state.settings?.researchRetries ?? [])
    .filter(item => CITY.test(item?.area || "") && Date.parse(item.nextAt) <= time)
    .slice(0, limit)
    .map(item => item.area);
}
export function clearRetry(state, area) {
  if (!Array.isArray(state.settings?.researchRetries)) return;
  state.settings.researchRetries = state.settings.researchRetries.filter(item => item.area !== area);
}
export function releaseCopyrightOnly(state) {
  const released = [];
  for (const lead of state.leads ?? []) {
    if (lead.business !== "website-agency" || lead.stage !== "discovered") continue;
    if (!/^The page copyright is 20\d{2}\./.test(lead.evidence || "")) continue;
    lead.stage = "checked";
    lead.evidence = "A copyright year alone is not a website problem. No offer was drafted.";
    lead.note = lead.evidence;
    state.drafts = (state.drafts ?? []).filter(draft => !(draft.leadId === lead.id && draft.kind === "offer" && draft.status === "draft"));
    released.push(lead.name);
  }
  return released;
}
const ASK = /(?:need|looking for|seeking|want to hire|hiring) (?:a |an )?(?:web designer|website developer|web developer|new website|website|web design)/i;
export function intentQuote(text) {
  const clean = String(text ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const match = ASK.exec(clean);
  if (!match) return "";
  const start = Math.max(0, match.index - 40);
  return clean.slice(start, Math.min(clean.length, match.index + match[0].length + 80)).slice(0, 180);
}
export function intentName(title) {
  const name = String(title ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (name.length < 2 || ASK.test(name) || /^(how|why|what|best|top|guide|reddit|quora|wikipedia)\b/i.test(name)) return "";
  if (/duckduckgo|search results/i.test(name)) return "";
  return name;
}
function requestId(url) {
  let hash = 0;
  for (const char of url) hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  return `request/${hash.toString(16)}`;
}
export async function searchIntentRequests({ area, fetchImpl, deadline }) {
  const empty = { prospects: [], scanned: 0, error: "" };
  if (Date.now() > deadline) return empty;
  const city = String(area ?? "").split(",")[0].trim();
  if (!city) return empty;
  const query = `need a website ${city}`.slice(0, 160);
  let markdown = "";
  try {
    const response = await fetchImpl(`https://r.jina.ai/https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
      headers: { Accept: "text/plain", "User-Agent": UA },
      signal: AbortSignal.timeout(8000),
    });
    if (!response?.ok || typeof response.text !== "function") return { ...empty, error: "The request search did not respond. No prospects were invented." };
    markdown = await response.text();
  } catch {
    return { ...empty, error: "The request search did not respond. No prospects were invented." };
  }
  const prospects = [];
  let scanned = 0;
  for (const link of parseReaderLinks(markdown)) {
    if (Date.now() > deadline || prospects.length >= 2) break;
    if (DIRECTORY.test(hostOf(link.url)) || EXCLUSIONS.some(rule => rule.test.test(link.title || ""))) continue;
    scanned += 1;
    let page = "";
    try {
      const response = await fetchImpl(`https://r.jina.ai/${link.url}`, {
        headers: { Accept: "text/plain", "User-Agent": UA },
        signal: AbortSignal.timeout(8000),
      });
      if (response?.ok && typeof response.text === "function") page = await response.text();
    } catch { continue; }
    const quote = intentQuote(page);
    const name = intentName(link.title);
    if (!quote || !name || EXCLUSIONS.some(rule => rule.test.test(name))) continue;
    prospects.push({
      name,
      sourceId: requestId(link.url),
      sourceUrl: link.url,
      source: "public-request",
      industry: "website request",
      evidence: `The public page asks for a website. ${quote}`,
      site: "",
      email: pageEmail(page),
    });
  }
  return { prospects, scanned, error: "" };
}
export async function searchRoute({ areas, now, fetchImpl, deadline, prefer = [] }) {
  const merged = { prospects: [], checked: [], scanned: 0, industry: "", error: "", areas: [], advanced: 0, retry: [] };
  let consecutive = 0;
  let intentUsed = false;
  for (const [index, area] of areas.entries()) {
    if (Date.now() > deadline) break;
    let part;
    try { part = await searchBusinesses({ area, now, fetchImpl, prefer, industryOffset: index }); }
    catch { part = { prospects: [], checked: [], scanned: 0, industry: "", error: "The business search did not respond. No prospects were invented." }; }
    if (part.error && /did not respond/i.test(part.error)) {
      if (!intentUsed && Date.now() < deadline) {
        intentUsed = true;
        const intent = await searchIntentRequests({ area, fetchImpl, deadline });
        merged.prospects.push(...intent.prospects);
        merged.scanned += Number(intent.scanned) || 0;
        if (intent.prospects.length) merged.industry = merged.industry || "website request";
      }
      merged.retry.push(area);
      merged.error = part.error;
      merged.advanced = index + 1;
      consecutive += 1;
      if (consecutive >= 2) break;
      continue;
    }
    consecutive = 0;
    merged.areas.push(area);
    merged.prospects.push(...(part.prospects ?? []));
    merged.checked.push(...(part.checked ?? []));
    merged.scanned += Number(part.scanned) || 0;
    if (!merged.industry && part.industry) merged.industry = part.industry;
    if (part.error) merged.error = part.error;
    merged.advanced = index + 1;
  }
  return merged;
}
export async function searchBusinesses({ area, now, fetchImpl, prefer = [], industryOffset = 0 }) {
  const clean = String(area ?? "").trim();
  const empty = { prospects: [], checked: [], scanned: 0, industry: "", error: "" };
  if (!CITY.test(clean)) return { ...empty, error: "Enter a city name. No prospects were invented." };
  let place;
  try { place = await geocode(clean, fetchImpl); }
  catch { return { ...empty, error: "The business search did not respond. No prospects were invented." }; }
  if (!place) return { ...empty, error: "That area was not found on OpenStreetMap. No prospects were invented." };
  if (place.tooLarge) return { ...empty, error: "That area is too large. Name a city. No prospects were invented." };
  const start = industryFor(now);
  const startIndex = (INDUSTRIES.indexOf(start) + (Number.isInteger(industryOffset) ? industryOffset : 0) + INDUSTRIES.length * 8) % INDUSTRIES.length;
  let prospects = [];
  let checked = [];
  let scanned = 0;
  let industryName = "";
  for (let offset = 0; offset < 2 && prospects.length === 0; offset += 1) {
    const industry = INDUSTRIES[(startIndex + offset) % INDUSTRIES.length];
    let elements;
    try { elements = await overpass(place.bbox, industry, fetchImpl); }
    catch { return { prospects, checked, scanned, industry: industryName, error: "The business search did not respond. No prospects were invented." }; }
    scanned += elements.length;
    industryName = industryName ? `${industryName} and ${industry.label}` : industry.label;
    const qualified = await qualifyAll(elements, industry, fetchImpl, now, prefer);
    prospects = qualified.prospects;
    checked = checked.concat(qualified.checked);
  }
  return { prospects, checked, scanned, industry: prospects[0]?.industry || checked[0]?.industry || industryName, tried: industryName, error: "" };
}
function saveLead(state, item, at, stage) {
  state.leads.push({
    id: randomUUID(), business: "website-agency", name: item.name, url: item.site || "", note: item.evidence, stage,
    source: item.source === "public-request" ? "public-request" : "openstreetmap", sourceId: item.sourceId, sourceUrl: item.sourceUrl, industry: item.industry,
    evidence: item.evidence, email: item.email || "", contacted: false, createdAt: at,
  });
}
export function prepareUnsentOffers(state, now = new Date(), limit = 3) {
  state.drafts ??= [];
  const at = new Date(now).toISOString();
  const names = [];
  const ordered = [...(state.leads ?? [])].sort((a, b) => Number(b.source === "public-request") - Number(a.source === "public-request"));
  for (const lead of ordered) {
    if (names.length >= limit) break;
    if (lead.business !== "website-agency" || (lead.source !== "openstreetmap" && lead.source !== "public-request")) continue;
    if (lead.stage !== "discovered" || lead.contacted === true) continue;
    if (!usableProspect(lead)) continue;
    if (EXCLUSIONS.some(rule => rule.test.test(lead.name || ""))) continue;
    if (state.drafts.some(draft => draft.leadId === lead.id && draft.kind === "offer")) continue;
    state.drafts.push({
      id: randomUUID(), business: "website-agency", leadId: lead.id, kind: "offer", status: "draft", externalAction: "not_performed", createdAt: at,
      title: `Offer for ${lead.name}`.slice(0, 120),
      body: `${lead.name} is a ${lead.industry || "local"} business found on ${lead.source === "public-request" ? "a public page" : "OpenStreetMap"}.\nEvidence: ${lead.evidence || "Saved from public research."}\nSource: ${lead.sourceUrl || "OpenStreetMap"}\nOffer: a simple website they can own. Price: blank until you set it.\nThis prospect has not been contacted. This is not revenue.\nNothing was sent.`,
    });
    names.push(lead.name);
  }
  return names;
}
export function applyDiscovery(state, found, { area, now }) {
  state.leads ??= [];
  state.drafts ??= [];
  state.logs ??= [];
  state.settings ??= {};
  const at = new Date(now).toISOString();
  Object.assign(state.settings, { discoveryArea: area, lastDiscoveryDay: etDay(now), lastDiscoveryOk: !found.error });
  const added = [];
  const noted = [];
  let skipped = 0;
  const keep = !found.error || (found.checked?.length || 0) + (found.prospects?.length || 0) > 0;
  if (keep) {
    for (const item of found.checked ?? []) {
      if (EXCLUSIONS.some(rule => rule.test.test(item.name))) continue;
      const prior = state.leads.find(lead => lead.sourceId === item.sourceId);
      const correct = prior && (prior.stage === "discovered" || /lists no website/i.test(`${prior.evidence || ""} ${prior.note || ""}`));
      if (prior && correct) {
        prior.stage = "checked"; prior.evidence = item.evidence; prior.note = item.evidence; prior.url = item.site || ""; prior.contacted = false;
        state.drafts = state.drafts.filter(draft => !(draft.leadId === prior.id && draft.kind === "offer" && draft.status === "draft"));
      } else if (!prior && state.leads.length < 200) saveLead(state, item, at, "checked");
      else continue;
      noted.push(`${item.name}: ${item.evidence}`);
    }
    for (const prospect of found.prospects ?? []) {
      if (added.length >= 5 || state.leads.length >= 200) break;
      if (EXCLUSIONS.some(rule => rule.test.test(prospect.name))) { skipped += 1; continue; }
      if (state.leads.some(lead => lead.sourceId === prospect.sourceId)) continue;
      saveLead(state, prospect, at, "discovered");
      added.push(prospect.name);
    }
  }
  const offers = prepareUnsentOffers(state, now, 3);
  const accomplished = [];
  if (found.error && !added.length && !noted.length) accomplished.push("The lookup did not finish. No prospects were invented.");
  else if (added.length) accomplished.push(`Found ${added.length} real ${found.industry} ${added.length === 1 ? "business" : "businesses"} in ${area} ${found.prospects?.some(item => item.source === "public-request") ? "from a public request" : "on OpenStreetMap"}. None were contacted.`);
  else if (!noted.length) accomplished.push(`Checked ${found.scanned ?? 0} ${found.industry || "OpenStreetMap"} listings in ${area}. No new missing or outdated website was found. No prospects were invented.`);
  if (found.error && (added.length || noted.length)) accomplished.push(found.error);
  for (const line of noted.slice(0, 3)) accomplished.push(line);
  if (offers.length) accomplished.push(`Prepared ${offers.length === 1 ? "an unsent offer checklist" : "unsent offer checklists"} for ${offers.join(", ")}. The price is blank.`);
  const report = pushReport(state, now, accomplished, found.error ? [found.error] : []);
  for (const message of accomplished) state.logs.push({ id: randomUUID(), at, level: "info", message, taskId: null });
  if (skipped) state.logs.push({ id: randomUUID(), at, level: "info", message: `Skipped ${skipped} on the exclusion list.`, taskId: null });
  return report;
}
