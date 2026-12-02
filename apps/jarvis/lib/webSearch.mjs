/** Public research with no API key and no subscription. Wikipedia search plus DuckDuckGo instant answers. */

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

export async function searchPublicWeb({ query, fetchImpl = fetch } = {}) {
  const q = String(query ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
  if (q.length < 2) return { ok: false, sources: [], error: "Query is too short." };
  const wikiUrl = `https://en.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(q)}&limit=4`;
  const duckUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&skip_disambig=1`;
  const [wiki, duck] = await Promise.all([
    readJson(fetchImpl, wikiUrl).catch(() => null),
    readJson(fetchImpl, duckUrl).catch(() => null),
  ]);
  const sources = [...parseDuckAnswer(duck), ...parseWikiSearch(wiki)].slice(0, 6);
  return {
    ok: true,
    query: q,
    sources,
    contacted: false,
    note: sources.length
      ? "Public sources only. Answer from these snippets and name the source. Do not add facts that are not in the snippets."
      : "No public source returned a snippet. Say that plainly. Do not invent a page, a price, or a fact.",
  };
}
