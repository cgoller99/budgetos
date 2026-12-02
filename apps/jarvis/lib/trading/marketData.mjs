import { INTERVAL, LIVE_LOOKBACK, SYMBOLS } from "./constants.mjs";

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
