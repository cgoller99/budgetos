import { EQUITY_ETFS, EQUITY_SYMBOLS, INTERVAL, LIVE_LOOKBACK, SYMBOLS } from "./constants.mjs";
import { etDateKey, etParts, etTimestamp, isUsEquitySessionOpen } from "./session.mjs";

/** Public spot kline hosts (no API key). Tried in order when a region blocks one. */
const KLINE_HOSTS = [
  "https://data-api.binance.vision/api/v3/klines",
  "https://api.binance.com/api/v3/klines",
  "https://api1.binance.com/api/v3/klines",
];

/**
 * Normalize Binance kline rows into candles.
 * openTime is inclusive; close is the last traded price of the closed bar when fetching historical.
 */
export function normalizeKlines(rows, symbol, source = "binance_public") {
  if (!Array.isArray(rows)) return [];
  return rows.map(row => ({
    symbol,
    openTime: Number(row[0]),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
    closeTime: Number(row[6]),
    source,
  })).filter(bar =>
    Number.isFinite(bar.openTime)
    && Number.isFinite(bar.open)
    && Number.isFinite(bar.high)
    && Number.isFinite(bar.low)
    && Number.isFinite(bar.close)
    && bar.close > 0
  );
}

export async function fetchKlines({
  symbol,
  interval = INTERVAL,
  limit = LIVE_LOOKBACK,
  endTime,
  fetchImpl = fetch,
} = {}) {
  if (!SYMBOLS.includes(symbol) && !/^[A-Z0-9]{5,20}$/.test(symbol)) {
    throw new Error("Unsupported trading symbol.");
  }
  const capped = String(Math.min(1000, Math.max(10, limit)));
  let lastError = "Market data unavailable.";
  for (const host of KLINE_HOSTS) {
    try {
      const url = new URL(host);
      url.searchParams.set("symbol", symbol);
      url.searchParams.set("interval", interval);
      url.searchParams.set("limit", capped);
      if (Number.isFinite(endTime)) url.searchParams.set("endTime", String(endTime));
      const response = await fetchImpl(url.toString(), {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        lastError = `Market data unavailable for ${symbol} (${response.status}).`;
        continue;
      }
      const rows = await response.json();
      const candles = normalizeKlines(rows, symbol, host.includes("vision") ? "binance_vision" : "binance_public");
      if (candles.length) return candles;
      // A real empty page is the end of listed history. Do not fail over to a blocked host.
      if (Array.isArray(rows) && rows.length === 0) return [];
      lastError = `Market data empty for ${symbol}.`;
    } catch (error) {
      lastError = String(error.message || error).slice(0, 200);
    }
  }
  throw new Error(lastError);
}

/** Fetch enough history for backtests by paging backward. */
export async function fetchHistory({
  symbol,
  interval = INTERVAL,
  bars = 1500,
  fetchImpl = fetch,
  now = Date.now(),
} = {}) {
  const out = [];
  let endTime = now;
  while (out.length < bars) {
    const chunk = await fetchKlines({
      symbol,
      interval,
      limit: Math.min(1000, bars - out.length + 5),
      endTime,
      fetchImpl,
    });
    if (!chunk.length) break;
    out.unshift(...chunk);
    endTime = chunk[0].openTime - 1;
    if (chunk.length < 10) break;
  }
  // Deduplicate by openTime ascending
  const seen = new Set();
  const unique = [];
  for (const bar of out) {
    if (seen.has(bar.openTime)) continue;
    seen.add(bar.openTime);
    unique.push(bar);
  }
  unique.sort((a, b) => a.openTime - b.openTime);
  return unique.slice(-bars);
}

export async function fetchUniverse(fetchImpl = fetch, symbols = SYMBOLS) {
  const result = {};
  const errors = {};
  await Promise.all(symbols.map(async symbol => {
    try {
      result[symbol] = await fetchKlines({ symbol, fetchImpl });
    } catch (error) {
      errors[symbol] = String(error.message || error).slice(0, 200);
      result[symbol] = [];
    }
  }));
  return { candles: result, errors, fetchedAt: new Date().toISOString(), source: "binance_public", paperOnly: true };
}

const NASDAQ_HEADERS = {
  Accept: "application/json",
  Origin: "https://www.nasdaq.com",
  Referer: "https://www.nasdaq.com/",
};

function money(value) {
  const n = Number(String(value ?? "").replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : NaN;
}

function usDateKey(value) {
  const match = String(value ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return "";
  return `${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}`;
}

export function parseNasdaqDaily(body, symbol) {
  const rows = body?.data?.tradesTable?.rows;
  if (!Array.isArray(rows)) return [];
  return rows.map(row => {
    const sessionDate = usDateKey(row.date);
    if (!sessionDate) return null;
    const open = money(row.open);
    const high = money(row.high);
    const low = money(row.low);
    const close = money(row.close);
    const volume = money(row.volume);
    if (!(open > 0 && high > 0 && low > 0 && close > 0)) return null;
    const openTime = etTimestamp(sessionDate, 9, 30);
    const closeTime = etTimestamp(sessionDate, 16, 0);
    return {
      symbol,
      assetClass: EQUITY_ETFS.includes(symbol) ? "etf" : "stock",
      sessionDate,
      openTime,
      closeTime,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
      source: "nasdaq_public",
    };
  }).filter(Boolean).sort((a, b) => a.openTime - b.openTime);
}

export function parseNasdaqDividends(body) {
  const rows = body?.data?.dividends?.rows;
  if (!Array.isArray(rows)) return [];
  return rows.map(row => {
    const exDate = usDateKey(row.exOrEffDate);
    const amount = money(row.amount);
    if (!exDate || !(amount > 0) || String(row.type || "Cash").toLowerCase() !== "cash") return null;
    return { exDate, amount, paymentDate: usDateKey(row.paymentDate) };
  }).filter(Boolean);
}

export function parseNasdaqEarnings(body) {
  const rows = body?.data?.earningsSurpriseTable?.rows;
  if (!Array.isArray(rows)) return [];
  return rows.map(row => usDateKey(row.dateReported)).filter(Boolean);
}

export function aggregateRegularSession(points, symbol, minutes = 5) {
  if (!Array.isArray(points) || !points.length) return [];
  const buckets = new Map();
  for (const point of points) {
    const at = Number(point.x);
    const price = Number(point.y);
    if (!Number.isFinite(at) || !(price > 0)) continue;
    const when = new Date(at);
    if (!isUsEquitySessionOpen(when)) continue;
    const parts = etParts(when);
    const bucketMinute = Math.floor(parts.minute / minutes) * minutes;
    const sessionDate = etDateKey(when);
    const openTime = etTimestamp(sessionDate, parts.hour, bucketMinute);
    const bar = buckets.get(openTime) || {
      symbol,
      assetClass: EQUITY_ETFS.includes(symbol) ? "etf" : "stock",
      sessionDate,
      openTime,
      closeTime: openTime + minutes * 60 * 1000,
      open: price,
      high: price,
      low: price,
      close: price,
      volume: 0,
      source: "nasdaq_public_intraday",
    };
    bar.high = Math.max(bar.high, price);
    bar.low = Math.min(bar.low, price);
    bar.close = price;
    buckets.set(openTime, bar);
  }
  return [...buckets.values()].sort((a, b) => a.openTime - b.openTime);
}

function chartPoints(body) {
  const chart = body?.data?.chart ?? body?.data ?? body?.chart;
  if (Array.isArray(chart)) return chart;
  if (Array.isArray(chart?.data)) return chart.data;
  return [];
}

async function nasdaqJson(url, fetchImpl) {
  const response = await fetchImpl(url, { headers: NASDAQ_HEADERS, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Nasdaq returned ${response.status}.`);
  return response.json();
}

export async function fetchEquityDaily({ symbol, now = new Date(), fetchImpl = fetch } = {}) {
  const end = etDateKey(now);
  const startMs = now.getTime() - 80 * 24 * 60 * 60 * 1000;
  const start = etDateKey(new Date(startMs));
  const assetClass = EQUITY_ETFS.includes(symbol) ? "etf" : "stocks";
  const url = `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/historical?assetclass=${assetClass}&fromdate=${start}&todate=${end}&limit=90`;
  const body = await nasdaqJson(url, fetchImpl);
  return parseNasdaqDaily(body, symbol);
}

export async function fetchEquityFacts({ symbol, fetchImpl = fetch } = {}) {
  const assetClass = EQUITY_ETFS.includes(symbol) ? "etf" : "stocks";
  const root = `https://api.nasdaq.com/api`;
  const [dividends, earnings, chart] = await Promise.all([
    nasdaqJson(`${root}/quote/${encodeURIComponent(symbol)}/dividends?assetclass=${assetClass}`, fetchImpl).catch(() => null),
    nasdaqJson(`${root}/company/${encodeURIComponent(symbol)}/earnings-surprise`, fetchImpl).catch(() => null),
    nasdaqJson(`${root}/quote/${encodeURIComponent(symbol)}/chart?assetclass=${assetClass}`, fetchImpl).catch(() => null),
  ]);
  return {
    dividends: parseNasdaqDividends(dividends),
    earnings: parseNasdaqEarnings(earnings),
    intraday: aggregateRegularSession(chartPoints(chart), symbol, 5),
  };
}

/** Recent daily bars for the equity universe, plus one rotating symbol's dividends, earnings, and same-day bars. */
export async function fetchEquityPack({ fetchImpl = fetch, now = new Date(), focus = EQUITY_SYMBOLS[0] } = {}) {
  const daily = {};
  const errors = {};
  await Promise.all(EQUITY_SYMBOLS.map(async symbol => {
    try {
      daily[symbol] = await fetchEquityDaily({ symbol, now, fetchImpl });
    } catch (error) {
      errors[symbol] = String(error.message || error).slice(0, 180);
      daily[symbol] = [];
    }
  }));
  let facts = { dividends: [], earnings: [], intraday: [] };
  try {
    facts = await fetchEquityFacts({ symbol: focus, fetchImpl });
  } catch (error) {
    errors[focus] = errors[focus] || String(error.message || error).slice(0, 180);
  }
  return {
    daily,
    focus,
    dividends: { [focus]: facts.dividends },
    earnings: { [focus]: facts.earnings },
    intraday: { [focus]: facts.intraday },
    errors,
    source: "nasdaq_public",
    fetchedAt: new Date(now).toISOString(),
    paperOnly: true,
    historyNote: "US prices come from Nasdaq's public quote API. Swing and long-term research waits for 60 stored sessions. Bars that route does not return are not invented.",
  };
}
