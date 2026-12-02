import { snapshot, stdev, returns, seriesCloses } from "./indicators.mjs";

/**
 * Specialized analysis modules. They annotate observations only.
 * Free public data cannot provide proprietary whale wallets or paid news APIs —
 * those agents report capability limits instead of fabricating signals.
 */

export function marketAnalysisAgent(barsBySymbol) {
  const out = {};
  for (const [symbol, bars] of Object.entries(barsBySymbol || {})) {
    if (!bars?.length) {
      out[symbol] = { ok: false, error: "No candles." };
      continue;
    }
    const snap = snapshot(bars);
    const rets = returns(seriesCloses(bars).slice(-48));
    out[symbol] = {
      ok: true,
      close: snap.close,
      trend: snap.sma20 != null && snap.sma50 != null ? (snap.sma20 > snap.sma50 ? "up" : "down") : "unknown",
      rsi14: snap.rsi14,
      atr14: snap.atr14,
      vol24h: stdev(rets),
      source: bars[0]?.source || "unknown",
    };
  }
  return { agent: "market_analysis", at: new Date().toISOString(), symbols: out };
}

export function technicalAgent(bars) {
  const snap = snapshot(bars || []);
  return {
    agent: "technical_indicators",
    at: new Date().toISOString(),
    indicators: snap,
    note: "Indicators use closed bars only.",
  };
}

export function whaleAgent() {
  return {
    agent: "whale_wallet",
    at: new Date().toISOString(),
    connected: false,
    note: "No free authenticated whale/wallet firehose is configured. This agent does not invent large transfers.",
    signals: [],
  };
}

export function sentimentAgent() {
  return {
    agent: "news_social_sentiment",
    at: new Date().toISOString(),
    connected: false,
    note: "Paid news/social APIs are not purchased. Sentiment is omitted rather than fabricated.",
    signals: [],
  };
}

export function fraudAgent(symbol) {
  // Spot-check: symbols we trade are major listed assets on Binance public API.
  const majors = new Set(["BTCUSDT", "ETHUSDT", "SOLUSDT"]);
  return {
    agent: "token_fraud",
    at: new Date().toISOString(),
    symbol,
    listedMajor: majors.has(symbol),
    note: majors.has(symbol)
      ? "Major listed pair on the public market data venue. Not a contract audit."
      : "Unknown token; paper trading universe is limited to BTC/ETH/SOL USDT pairs.",
    signals: majors.has(symbol) ? [] : [{ severity: "high", message: "Outside approved paper universe." }],
  };
}

export function liquidityAgent(bars) {
  const snap = snapshot(bars || []);
  const ok = snap.volSma20 != null && snap.volSma20 > 0;
  return {
    agent: "liquidity_volatility",
    at: new Date().toISOString(),
    volumeSma20: snap.volSma20,
    atr14: snap.atr14,
    tradeable: ok,
    note: ok ? "Spot volume present on public candles; still not an L2 book." : "Insufficient volume history.",
  };
}

export function runAgentSuite(barsBySymbol) {
  const market = marketAnalysisAgent(barsBySymbol);
  const perSymbol = {};
  for (const [symbol, bars] of Object.entries(barsBySymbol || {})) {
    perSymbol[symbol] = {
      technical: technicalAgent(bars),
      fraud: fraudAgent(symbol),
      liquidity: liquidityAgent(bars),
    };
  }
  return {
    market,
    whale: whaleAgent(),
    sentiment: sentimentAgent(),
    perSymbol,
    isolation: "Agents never read Buxme customer, banking, or business-fund data.",
  };
}
