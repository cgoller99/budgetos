/** Public research with no API key and no subscription. Wikipedia, DuckDuckGo, and readable pages. */

const USER_AGENT = "JarvisOps/1.0 (https://buxme.co; public research)";

export function stripHtml(value) {
  return String(value ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, "\"")
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseWikiSearch(body) {
  const pages = Array.isArray(body?.pages) ? body.pages : [];
  return pages.slice(0, 4).map(page => {
    const key = String(page?.key || "").trim();
    const title = stripHtml(page?.title).slice(0, 160);
    if (!key || !title || !/^[\w:.%(),'-]+$/.test(key)) return null;
    return {
      title,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(key)}`,
      snippet: stripHtml(page.excerpt || page.description || "").slice(0, 360),
      source: "wikipedia",
    };
  }).filter(Boolean);
}

export function parseDuckAnswer(body) {
  if (!body || typeof body !== "object") return [];
  const snippet = stripHtml(body.AbstractText || body.Answer || "");
  if (snippet.length < 20) return [];
  const url = String(body.AbstractURL || "");
  return [{
    title: stripHtml(body.Heading || "DuckDuckGo instant answer").slice(0, 160) || "DuckDuckGo instant answer",
    url: /^https:\/\/[^\s]+$/.test(url) ? url.slice(0, 300) : "",
    snippet: snippet.slice(0, 420),
    source: "duckduckgo",
  }];
}

async function readJson(fetchImpl, url) {
  const response = await fetchImpl(url, {
    headers: { Accept: "application/json", "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(8000),
  });
  if (!response?.ok) return null;
  return response.json();
}

export function publicPageUrl(value) {
  let url;
  try { url = new URL(String(value ?? "")); }
  catch { return ""; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "";
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return "";
  if (/^(127\.|10\.|0\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host)) return "";
  return url.toString().slice(0, 400);
}

export function parseReaderLinks(markdown) {
  const found = [];
  const seen = new Set();
  const pattern = /\[([^\]]{3,180})\]\((https?:\/\/[^)\s]+)\)/g;
  for (const match of String(markdown ?? "").matchAll(pattern)) {
    let url = match[2];
    if (url.includes("uddg=")) {
      try { url = new URL(url).searchParams.get("uddg") || ""; }
      catch { url = ""; }
    }
    url = publicPageUrl(url);
    if (!url || /duckduckgo\.com|r\.jina\.ai|ad_domain/i.test(url)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    found.push({
      title: stripHtml(match[1]).slice(0, 160),
      url,
      snippet: "",
      source: "web",
    });
    if (found.length >= 5) break;
  }
  return found;
}

async function readText(fetchImpl, url) {
  const response = await fetchImpl(url, {
    headers: { Accept: "text/plain", "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(8000),
  });
  if (!response?.ok || typeof response.text !== "function") return "";
  return String(await response.text()).replace(/\s+/g, " ").trim().slice(0, 1800);
}

export async function readPublicPage({ url, fetchImpl = fetch } = {}) {
  const safe = publicPageUrl(url);
  if (!safe) return { ok: false, error: "That address is not a public web page.", contacted: false };
  const text = await readText(fetchImpl, `https://r.jina.ai/${safe}`).catch(() => "");
  if (text.length < 40) {
    return { ok: true, url: safe, title: "", excerpt: "", contacted: false, note: "The page did not return readable text. Do not invent its contents." };
  }
  const title = text.match(/Title:\s*(.+?)(?:\s+URL Source:|$)/)?.[1]?.trim() || "";
  return {
    ok: true,
    url: safe,
    title: title.slice(0, 160),
    excerpt: text.slice(0, 1200),
    contacted: false,
    note: "Excerpt from the public page. Do not add facts that are not in the excerpt.",
  };
}

export async function searchPublicWeb({ query, fetchImpl = fetch } = {}) {
  const q = String(query ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
  if (q.length < 2) return { ok: false, sources: [], error: "Query is too short." };
  if (/(sk-|api[_ -]?key|secret|password|bearer |private key)/i.test(q)) {
    return { ok: false, sources: [], error: "That query looks like a secret. It was not sent.", contacted: false };
  }
  const wikiUrl = `https://en.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(q)}&limit=4`;
  const duckUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&skip_disambig=1`;
  const webUrl = `https://r.jina.ai/https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`;
  const [wiki, duck, web] = await Promise.all([
    readJson(fetchImpl, wikiUrl).catch(() => null),
    readJson(fetchImpl, duckUrl).catch(() => null),
    readText(fetchImpl, webUrl).catch(() => ""),
  ]);
  const links = parseReaderLinks(web);
  const pages = [];
  for (const link of links.slice(0, 2)) {
    const page = await readPublicPage({ url: link.url, fetchImpl });
    if (page.excerpt) {
      link.snippet = page.excerpt.slice(0, 360);
      pages.push({ title: page.title || link.title, url: link.url, excerpt: page.excerpt.slice(0, 500) });
    }
  }
  const sources = [...parseDuckAnswer(duck), ...parseWikiSearch(wiki), ...links].slice(0, 6);
  return {
    ok: true,
    query: q,
    sources,
    pages,
    contacted: false,
    note: sources.length
      ? "Public pages only. Answer from these snippets, name the source, and do not add facts that are not here."
      : "No public source returned a snippet. Say that plainly. Do not invent a page, a price, or a fact.",
  };
}
