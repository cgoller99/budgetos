/**
 * Download free daily history for a broad paper-trading universe.
 * Prices are cached outside the repo. Missing feeds stay missing.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { setDefaultResultOrder } from "node:dns";

try { setDefaultResultOrder("ipv4first"); } catch { /* older Node */ }

const OUT = process.env.BREADTH_CACHE || "/tmp/jarvis-breadth";
const UA = "Jarvis research https://buxme.co";
const PERIOD1 = Math.floor(Date.parse("2017-01-01T00:00:00.000Z") / 1000);
const PERIOD2 = Math.floor(Date.now() / 1000);
const SECTORS = ["Information Technology", "Health Care", "Consumer Discretionary", "Consumer Staples", "Communication Services", "Financials", "Industrials", "Energy", "Utilities", "Real Estate", "Materials"];
const ETFS = [
  ["SPY", "broad", "Large blend"], ["QQQ", "broad", "Large growth"], ["IWM", "broad", "Small blend"],
  ["DIA", "broad", "Large blend"], ["VTI", "broad", "Total market"], ["VOO", "broad", "Large blend"],
  ["MDY", "broad", "Mid blend"], ["IJR", "broad", "Small blend"], ["IWD", "broad", "Large value"],
  ["IWF", "broad", "Large growth"], ["EFA", "broad", "International"], ["EEM", "broad", "Emerging"],
  ["XLK", "sector", "Information Technology"], ["XLF", "sector", "Financials"], ["XLE", "sector", "Energy"],
  ["XLV", "sector", "Health Care"], ["XLY", "sector", "Consumer Discretionary"], ["XLP", "sector", "Consumer Staples"],
  ["XLI", "sector", "Industrials"], ["XLB", "sector", "Materials"], ["XLRE", "sector", "Real Estate"],
  ["XLU", "sector", "Utilities"], ["XLC", "sector", "Communication Services"], ["SMH", "sector", "Information Technology"],
  ["XBI", "sector", "Health Care"], ["KRE", "sector", "Financials"], ["XHB", "sector", "Consumer Discretionary"],
  ["GLD", "commodity", "Gold"], ["SLV", "commodity", "Silver"], ["USO", "commodity", "Oil"],
  ["UNG", "commodity", "Gas"], ["DBA", "commodity", "Agriculture"], ["PDBC", "commodity", "Commodities"],
  ["CPER", "commodity", "Copper"], ["WEAT", "commodity", "Wheat"],
];
const REMOVAL_ATTEMPTS = ["SIVB", "SBNY", "FRC", "FRCB", "BBBY", "BBBYQ", "ATVI", "TWTR", "CELG", "LEH", "LEHMQ", "SHLD", "SHLDQ", "JCP", "JCPNQ", "HTZ", "HTZGQ", "NKLA", "WISH", "RIDE", "GOEV", "MULN", "SAVE", "SIVBQ", "WAMUQ", "ENRNQ"];

function yahooSymbol(symbol) {
  return symbol.replace(/\./g, "-");
}

function parseWiki(html) {
  const rows = String(html || "").split("<tr");
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    const symbol = row.match(/"wt":"([A-Z][A-Z0-9.]{0,5})"/);
    if (!symbol) continue;
    const sector = SECTORS.find(name => row.includes(`>${name}</td>`)) || "Unknown";
    const ticker = symbol[1];
    if (seen.has(ticker)) continue;
    seen.add(ticker);
    out.push({ symbol: ticker, sector });
  }
  return out;
}

function parseRemoved(html) {
  const out = [];
  const seen = new Set();
  for (const row of String(html || "").split("<tr")) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(match => match[1].replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim());
    const ticker = cells[3];
    if (!/^[A-Z][A-Z0-9.]{0,5}$/.test(ticker || "") || seen.has(ticker)) continue;
    seen.add(ticker);
    out.push(ticker);
  }
  return out;
}

function preTestDecline(bars) {
  const cut = Date.parse("2024-01-01T00:00:00.000Z");
  const pre = bars.filter(bar => bar[0] < cut);
  if (pre.length < 80) return null;
  let peak = -Infinity;
  let peakAt = 0;
  for (const bar of pre) if (bar[4] > peak) {
    peak = bar[4];
    peakAt = bar[0];
  }
  let trough = Infinity;
  for (const bar of pre) if (bar[0] >= peakAt && bar[4] < trough) trough = bar[4];
  return peak > 0 ? 1 - trough / peak : null;
}

async function getText(url) {
  const response = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html" }, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.text();
}

async function mapPool(items, limit, worker) {
  const out = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      out[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return out;
}

async function yahooDaily(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol(symbol))}?interval=1d&period1=${PERIOD1}&period2=${PERIOD2}&events=div%7Csplit`;
  let last = "no response";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`Yahoo ${symbol} ${response.status}`);
      const body = await response.json();
      const result = body?.chart?.result?.[0];
      const stamps = result?.timestamp;
      if (!stamps?.length) return null;
      const quote = result.indicators?.quote?.[0] || {};
      const adj = result.indicators?.adjclose?.[0]?.adjclose;
      const bars = [];
      for (let i = 0; i < stamps.length; i += 1) {
        const close = Number(adj?.[i] ?? quote.close?.[i]);
        const open = Number(quote.open?.[i]);
        const high = Number(quote.high?.[i]);
        const low = Number(quote.low?.[i]);
        const volume = Number(quote.volume?.[i]) || 0;
        if (!(close > 0) || !(open > 0)) continue;
        bars.push([stamps[i] * 1000, open, high > 0 ? high : close, low > 0 ? low : close, close, volume]);
      }
      return bars.length >= 80 ? bars : null;
    } catch (error) {
      last = String(error?.message || error).slice(0, 160);
      await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  return { error: last };
}

async function binanceDaily(symbol) {
  const hosts = ["https://data-api.binance.vision", "https://api.binance.com"];
  let end = Date.now();
  const rows = [];
  for (let page = 0; page < 4; page += 1) {
    let got = null;
    for (const host of hosts) {
      try {
        const url = `${host}/api/v3/klines?symbol=${symbol}&interval=1d&limit=1000&endTime=${end}`;
        const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
        if (!response.ok) continue;
        const body = await response.json();
        if (Array.isArray(body) && body.length) {
          got = body;
          break;
        }
      } catch { /* try the next host */ }
    }
    if (!got?.length) break;
    rows.unshift(...got);
    const first = Number(got[0][0]);
    if (!(first > 0) || got.length < 1000) break;
    end = first - 1;
  }
  const bars = [];
  const seen = new Set();
  for (const row of rows) {
    const time = Number(row[0]);
    if (seen.has(time)) continue;
    seen.add(time);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = Number(row[5]);
    if (!(close > 0) || !(open > 0)) continue;
    bars.push([time, open, high, low, close, volume]);
  }
  bars.sort((a, b) => a[0] - b[0]);
  return bars.length >= 80 ? bars : null;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const failures = [];
  const lists = {};
  for (const [name, url] of [
    ["large", "https://en.wikipedia.org/wiki/List_of_S%26P_500_companies"],
    ["mid", "https://en.wikipedia.org/wiki/List_of_S%26P_400_companies"],
    ["small", "https://en.wikipedia.org/wiki/List_of_S%26P_600_companies"],
    ["history", "https://en.wikipedia.org/wiki/Historical_components_of_the_S%26P_500"],
  ]) {
    try {
      const html = await getText(url);
      lists[name] = name === "history" ? parseRemoved(html) : parseWiki(html);
      console.log(`${name} symbols ${lists[name].length}`);
    } catch (error) {
      failures.push({ source: name, error: String(error.message || error).slice(0, 200) });
      lists[name] = [];
      console.log(`${name} failed ${error.message}`);
    }
  }
  const large = lists.large;
  const mid = lists.mid;
  const small = lists.small;
  const wanted = [];
  const seen = new Set();
  function add(row) {
    if (seen.has(row.symbol)) return;
    seen.add(row.symbol);
    wanted.push(row);
  }
  for (const row of large) add({ ...row, cap: "large", asset: "stock" });
  for (const row of mid) add({ ...row, cap: "mid", asset: "stock" });
  for (const row of small) add({ ...row, cap: "small", asset: "stock" });
  for (const [symbol, kind, sector] of ETFS) add({ symbol, sector, cap: "etf", asset: kind === "commodity" ? "commodity" : "etf" });
  for (const symbol of lists.history) add({ symbol, sector: "Ex-index", cap: "ex-index", asset: "history" });
  for (const symbol of REMOVAL_ATTEMPTS) add({ symbol, sector: "Removed attempt", cap: "ex-index", asset: "history" });

  console.log(`fetching ${wanted.length} equity series`);
  const equity = [];
  let done = 0;
  await mapPool(wanted, 12, async row => {
    const bars = await yahooDaily(row.symbol);
    done += 1;
    if (done % 50 === 0) console.log(`equity ${done}/${wanted.length}`);
    if (!bars || bars.error) {
      failures.push({ symbol: row.symbol, error: bars?.error || "no daily history" });
      return;
    }
    if (row.asset === "history") {
      const decline = preTestDecline(bars);
      if (decline == null) {
        failures.push({ symbol: row.symbol, error: "removed ticker has no usable pre-test history" });
        return;
      }
      row.asset = decline >= 0.7 ? "unsuccessful" : "ex-index";
      row.preTestDecline = Math.round(decline * 1000) / 1000;
    }
    equity.push({ ...row, bars });
  });

  let cryptoSymbols = [];
  try {
    const response = await fetch("https://data-api.binance.vision/api/v3/ticker/24hr", { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`Binance ticker ${response.status}`);
    const rows = await response.json();
    const banned = /UPUSDT$|DOWNUSDT$|BULLUSDT$|BEARUSDT$|USDCUSDT$|FDUSDUSDT$|TUSDUSDT$|DAIUSDT$|EURUSDT$|BUSDUSDT$/;
    cryptoSymbols = rows
      .filter(row => typeof row.symbol === "string" && row.symbol.endsWith("USDT") && !banned.test(row.symbol))
      .sort((a, b) => Number(b.quoteVolume) - Number(a.quoteVolume))
      .slice(0, 140)
      .map(row => row.symbol);
  } catch (error) {
    failures.push({ source: "binance-ticker", error: String(error.message || error).slice(0, 200) });
  }
  console.log(`fetching ${cryptoSymbols.length} crypto series`);
  const crypto = [];
  await mapPool(cryptoSymbols, 8, async symbol => {
    const bars = await binanceDaily(symbol);
    if (!bars) failures.push({ symbol, error: "no daily crypto history" });
    else crypto.push({ symbol, sector: "Crypto", cap: "crypto", asset: "crypto", bars });
  });

  let rates = [];
  try {
    const response = await fetch("https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS3MO", { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`FRED ${response.status}`);
    rates = (await response.text()).trim().split("\n").slice(1).map(line => {
      const [day, value] = line.split(",");
      const yieldPct = Number(value);
      return yieldPct > 0 ? [Date.parse(`${day}T00:00:00.000Z`), yieldPct] : null;
    }).filter(Boolean);
  } catch (error) {
    failures.push({ source: "fred", error: String(error.message || error).slice(0, 200) });
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    trainCut: "2024-01-01",
    equity,
    crypto,
    rates,
    failures,
    counts: {
      requestedEquity: wanted.length,
      loadedEquity: equity.length,
      loadedLarge: equity.filter(row => row.cap === "large").length,
      loadedMid: equity.filter(row => row.cap === "mid").length,
      loadedSmall: equity.filter(row => row.cap === "small").length,
      loadedEtf: equity.filter(row => row.asset === "etf").length,
      loadedCommodity: equity.filter(row => row.asset === "commodity").length,
      loadedRemoved: equity.filter(row => row.asset === "unsuccessful").length,
      loadedExIndex: equity.filter(row => row.asset === "ex-index").length,
      removedAttempts: REMOVAL_ATTEMPTS.length + lists.history.length,
      loadedCrypto: crypto.length,
      wikiLarge: large.length,
      wikiMid: lists.mid.length,
      wikiSmall: lists.small.length,
      ratePoints: rates.length,
    },
  };
  await writeFile(`${OUT}/panel.json`, JSON.stringify(payload));
  console.log(JSON.stringify(payload.counts));
  console.log(`failures ${failures.length}`);
  console.log(`wrote ${OUT}/panel.json`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
