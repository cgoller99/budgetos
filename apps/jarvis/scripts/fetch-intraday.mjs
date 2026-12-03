/** Free intraday bars for a small liquid basket. Coverage is whatever the host returns. */
import { mkdir, writeFile } from "node:fs/promises";
import { setDefaultResultOrder } from "node:dns";

try { setDefaultResultOrder("ipv4first"); } catch { /* older Node */ }

const OUT = process.env.BREADTH_CACHE || "/tmp/jarvis-breadth";
const UA = "Jarvis research https://buxme.co";
const STOCKS = ["SPY", "QQQ", "IWM", "DIA", "XLF", "XLE", "XLV", "GLD", "USO", "AAPL", "MSFT", "AMZN", "JPM", "XOM", "CAT"];
const CRYPTO = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "ADAUSDT", "DOGEUSDT", "BNBUSDT", "LINKUSDT", "AVAXUSDT", "LTCUSDT"];

async function yahoo(symbol, interval, days) {
  const end = Math.floor(Date.now() / 1000);
  const start = end - days * 86400;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&period1=${start}&period2=${end}&events=div%7Csplit`;
  const response = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) return null;
  const body = await response.json();
  const result = body?.chart?.result?.[0];
  const stamps = result?.timestamp;
  if (!stamps?.length) return null;
  const quote = result.indicators?.quote?.[0] || {};
  const bars = [];
  for (let i = 0; i < stamps.length; i += 1) {
    const open = Number(quote.open?.[i]);
    const close = Number(quote.close?.[i]);
    if (!(open > 0) || !(close > 0)) continue;
    bars.push([stamps[i] * 1000, open, Number(quote.high?.[i]) || close, Number(quote.low?.[i]) || close, close, Number(quote.volume?.[i]) || 0]);
  }
  return bars.length >= 80 ? bars : null;
}

async function binance(symbol, interval, pages) {
  let end = Date.now();
  const rows = [];
  for (let page = 0; page < pages; page += 1) {
    const url = `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=1000&endTime=${end}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) break;
    const body = await response.json();
    if (!Array.isArray(body) || !body.length) break;
    rows.unshift(...body);
    if (body.length < 1000) break;
    end = Number(body[0][0]) - 1;
  }
  const seen = new Set();
  const bars = [];
  for (const row of rows) {
    const time = Number(row[0]);
    if (seen.has(time)) continue;
    seen.add(time);
    const open = Number(row[1]);
    const close = Number(row[4]);
    if (!(open > 0) || !(close > 0)) continue;
    bars.push([time, open, Number(row[2]), Number(row[3]), close, Number(row[5])]);
  }
  bars.sort((a, b) => a[0] - b[0]);
  return bars.length >= 80 ? bars : null;
}

async function mapPool(items, limit, worker) {
  const out = [];
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      const value = await worker(items[index], index);
      if (value) out.push(value);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return out;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const jobs = [];
  for (const interval of ["5m", "15m", "60m"]) {
    const days = interval === "60m" ? 729 : 59;
    for (const symbol of STOCKS) jobs.push({ market: "equity", interval, symbol, days });
  }
  for (const interval of ["5m", "15m", "1h"]) {
    for (const symbol of CRYPTO) jobs.push({ market: "crypto", interval, symbol, pages: interval === "1h" ? 8 : 12 });
  }
  const loaded = await mapPool(jobs, 6, async job => {
    try {
      const bars = job.market === "crypto" ? await binance(job.symbol, job.interval, job.pages) : await yahoo(job.symbol, job.interval, job.days);
      if (!bars) return null;
      return { ...job, bars, first: bars[0][0], last: bars.at(-1)[0], count: bars.length };
    } catch {
      return null;
    }
  });
  const panels = [];
  const groups = new Map();
  for (const row of loaded) {
    const key = `${row.market}-${row.interval}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ symbol: row.symbol, sector: row.market === "crypto" ? "Crypto" : "Liquid", cap: "etf", asset: row.market === "crypto" ? "crypto" : "etf", bars: row.bars });
  }
  for (const [id, series] of groups) {
    const counts = series.map(row => ({ symbol: row.symbol, bars: row.bars.length, first: new Date(row.bars[0][0]).toISOString(), last: new Date(row.bars.at(-1)[0]).toISOString() }));
    panels.push({ id, assetClass: id.startsWith("crypto") ? "crypto" : "equity", series, counts });
    console.log(id, counts.map(row => `${row.symbol}:${row.bars}`).join(" "));
  }
  await writeFile(`${OUT}/intraday.json`, JSON.stringify({ generatedAt: new Date().toISOString(), panels }));
  console.log(`intraday panels ${panels.length}`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
