import { readFile, writeFile } from "node:fs/promises";
import { fetchHistory, parseNasdaqDaily, parseNasdaqDividends } from "../lib/trading/marketData.mjs";
import { etDateKey } from "../lib/trading/session.mjs";
import {
  walkSymbol,
  dailyEquityPath,
  holdout,
  applyLiquidityCharge,
  scaleTrades,
  windowMetrics,
  passiveWindow,
  classifyRegimes,
  closedBars,
} from "../lib/trading/simulation.mjs";

const DAY = 24 * 60 * 60 * 1000;
const UNIT = 1000;
const MAJORS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT"];
const MEMES = ["DOGEUSDT", "SHIBUSDT", "PEPEUSDT", "BONKUSDT"];
const STOCKS = ["AAPL", "MSFT", "NVDA", "TSLA", "AMZN", "GOOGL", "META"];
const ETFS = ["SPY", "QQQ", "VOO", "VTI", "SCHD"];
const HEADERS = {
  Accept: "application/json",
  Origin: "https://www.nasdaq.com",
  Referer: "https://www.nasdaq.com/",
};

function iso(ms) {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

async function loadEquity(symbol, assetClass) {
  const to = etDateKey(new Date());
  const url = `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/historical?assetclass=${assetClass}&fromdate=2023-01-01&todate=${to}&limit=1200`;
  const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Nasdaq ${symbol} ${response.status}`);
  const bars = closedBars(parseNasdaqDaily(await response.json(), symbol));
  let dividends = [];
  try {
    const divUrl = `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/dividends?assetclass=${assetClass}`;
    const div = await fetch(divUrl, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
    if (div.ok) dividends = parseNasdaqDividends(await div.json());
  } catch {
    dividends = [];
  }
  return { bars, dividends };
}

async function probeModel() {
  const apiKey = process.env.AI_GATEWAY_API_KEY;
  const oidc = process.env.VERCEL_OIDC_TOKEN;
  if (!apiKey && !oidc) {
    return {
      called: false,
      model: null,
      costCents: 0,
      note: "No AI Gateway credential is available in this environment. The confirmation rule was pre-registered and scored without a model. This run does not show that GPT-6.2 or Claude trade better.",
    };
  }
  const model = "openai/gpt-6.2-sol";
  const started = Date.now();
  try {
    const response = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey || oidc}`,
        "ai-gateway-auth-method": apiKey ? "api-key" : "oidc",
        "ai-gateway-protocol-version": "0.0.1",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        max_tokens: 120,
        messages: [{
          role: "user",
          content: "A prior paper walk-forward lost money and its simulated shorts lost money. Choose only one: baseline, or confirm. confirm rejects a strategy when the last 63 training bars already lost money. Do not invent prices. Reply with the word and one sentence.",
        }],
      }),
      signal: AbortSignal.timeout(20000),
    });
    const text = await response.text();
    if (!response.ok) {
      return { called: true, model, costCents: 0, status: response.status, note: "The model call failed. The scored rules were not changed." };
    }
    const body = JSON.parse(text);
    const reply = String(body.choices?.[0]?.message?.content || "").slice(0, 400);
    const prompt = body.usage?.prompt_tokens || 0;
    const completion = body.usage?.completion_tokens || 0;
    const costCents = prompt + completion > 0 ? Math.max(1, Math.ceil((prompt * 2 + completion * 10) / 1_000_000 * 100)) : 0;
    return { called: true, model, costCents, ms: Date.now() - started, reply, note: "One training-rule review. It did not see test prices and did not change the scored rules." };
  } catch (error) {
    return { called: true, model, costCents: 0, note: `Model call did not complete: ${error.message}` };
  }
}

async function loadCrypto(symbol, interval, bars) {
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return closedBars(await fetchHistory({ symbol, interval, bars }));
    } catch (error) {
      lastError = error;
      await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  throw lastError;
}

function attachBenchmarks(metrics, walks, cash, from, dividends, primary) {
  const ready = walks.filter(item => item.bars?.length);
  if (!ready.length || !Number.isFinite(from)) return metrics;
  const slice = cash / ready.length;
  let end = 0;
  let dividendCash = 0;
  let failed = null;
  for (const item of ready) {
    const held = passiveWindow(item.bars, from, slice, item.costModel, dividends[item.symbol] || []);
    if (!held.ok) {
      failed = held.error;
      break;
    }
    end += held.endEquity;
    dividendCash += held.dividendCash || 0;
  }
  metrics.benchmarkEqual = failed
    ? { ok: false, error: failed }
    : { ok: true, ending: end, returnPct: end / cash - 1, dividendCash };
  if (primary?.bars?.length) {
    const held = passiveWindow(primary.bars, from, cash, primary.costModel, dividends[primary.symbol] || []);
    metrics.benchmarkPrimary = held.ok
      ? { ok: true, symbol: primary.symbol, ending: held.endEquity, returnPct: held.return, dividendCash: held.dividendCash || 0 }
      : { ok: false, symbol: primary.symbol, error: held.error };
  }
  const bench = metrics.benchmarkPrimary?.ok ? metrics.benchmarkPrimary.returnPct : metrics.benchmarkEqual?.returnPct;
  metrics.excessReturn = Number.isFinite(bench) ? metrics.returnPct - bench : null;
  return metrics;
}

function bookReport({ id, label, cash, walks, dividends, primary, extraWindows = [] }) {
  const ready = walks.filter(item => item.walk?.ok);
  const missing = walks.filter(item => !item.walk?.ok).map(item => ({
    symbol: item.symbol,
    error: item.walk?.error || item.error || "No walk.",
  }));
  if (!ready.length) {
    return {
      id,
      label,
      kind: "historical_simulation",
      startingCash: cash,
      executed: false,
      error: "No symbol had enough closed history to run the 252-bar walk-forward.",
      missing,
      windows: {},
      symbols: [],
    };
  }
  const scale = (cash / ready.length) / UNIT;
  const trades = ready.flatMap(item => scaleTrades(item.trades, scale));
  const to = Math.max(...ready.map(item => item.walk.to));
  const from = Math.min(...ready.flatMap(item => item.walk.folds.map(fold => fold.from)));
  const windows = {};
  const cuts = [
    ["walk_forward", from],
    ["one_year", to - 365 * DAY],
    ["ninety_days", to - 90 * DAY],
    ["thirty_days", to - 30 * DAY],
  ];
  for (const [key, start] of cuts) {
    const fromTime = key === "walk_forward" ? from : Math.max(start, from);
    const metrics = windowMetrics(trades, cash, fromTime, to);
    windows[key] = attachBenchmarks(metrics, ready, cash, fromTime, dividends, primary);
  }
  const path = dailyEquityPath(trades, cash, from, to);
  if (windows.walk_forward) {
    windows.walk_forward.equityCurve = path
      .map((equity, index) => ({ t: from + index * DAY, equity }))
      .filter((_, index) => index % 7 === 0 || index === path.length - 1);
  }
  for (const extra of extraWindows) {
    windows[extra.id] = extra.metrics;
  }
  return {
    id,
    label,
    kind: "historical_simulation",
    startingCash: cash,
    executed: true,
    scaleNote: "Each symbol was researched at $1,000 and scaled linearly to its share of this book. Position size stays at 0.5% of that symbol's cash.",
    missing,
    windows,
    symbols: ready.map(item => ({
      symbol: item.symbol,
      bars: item.walk.bars,
      from: iso(item.bars[0]?.openTime),
      to: iso(item.bars.at(-1)?.openTime),
      source: item.bars.at(-1)?.source || item.source,
      lastStrategy: item.walk.folds.at(-1)?.strategyId || null,
      lastKind: item.walk.folds.at(-1)?.kind || "cash",
      folds: item.walk.folds.map(fold => ({
        from: iso(fold.from),
        to: iso(fold.to),
        strategyId: fold.strategyId,
        kind: fold.kind,
        trainTrades: fold.trainTrades,
        trainProfitFactor: fold.trainProfitFactor,
        testTrades: fold.testTrades,
        testNet: fold.testNet * scale,
      })),
    })),
  };
}

function autonomousReport(walks, cash, dividends, primary) {
  const ready = walks.filter(item => item.walk?.ok && item.walk.folds.length);
  if (!ready.length) {
    return {
      id: "autonomous",
      label: "Autonomous allocation",
      kind: "historical_simulation",
      startingCash: cash,
      independent: true,
      executed: false,
      error: "No symbol had enough history.",
      windows: {},
      symbols: [],
      allocations: [],
    };
  }
  const foldCount = ready.reduce((max, item) => Math.max(max, item.walk.folds.length), 0);
  const trades = [];
  const allocations = [];
  for (let index = 0; index < foldCount; index += 1) {
    const eligible = ready.filter(item => item.walk.folds[index]?.strategyId);
    const weight = eligible.length ? Math.min(0.25, 1 / eligible.length) : 0;
    allocations.push({
      fold: index,
      from: iso(ready.find(item => item.walk.folds[index])?.walk.folds[index]?.from),
      to: iso(ready.find(item => item.walk.folds[index])?.walk.folds[index]?.to),
      symbols: eligible.map(item => item.symbol),
      weightPerSymbol: weight,
      cashWeight: Math.max(0, 1 - weight * eligible.length),
    });
    for (const item of eligible) {
      const fold = item.walk.folds[index];
      const slice = item.trades.filter(trade => trade.barTime >= fold.from && trade.barTime <= fold.to);
      trades.push(...scaleTrades(slice, (weight * cash) / UNIT));
    }
  }
  const to = Math.max(...ready.map(item => item.walk.to));
  const from = Math.min(...ready.flatMap(item => item.walk.folds.map(fold => fold.from)));
  const windows = {};
  for (const [key, start] of [
    ["walk_forward", from],
    ["one_year", to - 365 * DAY],
    ["ninety_days", to - 90 * DAY],
    ["thirty_days", to - 30 * DAY],
  ]) {
    const fromTime = key === "walk_forward" ? from : Math.max(start, from);
    const metrics = windowMetrics(trades, cash, fromTime, to);
    windows[key] = attachBenchmarks(metrics, ready, cash, fromTime, dividends, primary);
  }
  return {
    id: "autonomous",
    label: "Autonomous allocation",
    kind: "historical_simulation",
    startingCash: cash,
    independent: true,
    note: "This $10,000 is not taken from the five $2,000 books. A symbol is funded on a fold only when the prior 252 bars picked a strategy with profit factor above 1, positive net, and at least 8 trades. Weight is capped at 25%. The rest stays in simulated cash.",
    executed: ready.length > 0,
    allocations,
    windows,
    symbols: ready.map(item => ({
      symbol: item.symbol,
      lastStrategy: item.walk.folds.at(-1)?.strategyId || null,
      lastKind: item.walk.folds.at(-1)?.kind || "cash",
    })),
  };
}

function rollup(regimes) {
  const groups = new Map();
  for (const regime of regimes) {
    const current = groups.get(regime.label) || {
      label: regime.label,
      windows: 0,
      trades: 0,
      net: 0,
      marketReturnSum: 0,
    };
    current.windows += 1;
    current.trades += regime.trades;
    current.net += regime.net;
    current.marketReturnSum += regime.marketReturn;
    groups.set(regime.label, current);
  }
  return [...groups.values()].map(group => ({
    label: group.label,
    windows: group.windows,
    trades: group.trades,
    net: group.net,
    averageMarketReturn: group.windows ? group.marketReturnSum / group.windows : 0,
  }));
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
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => run()));
  return out;
}

const started = Date.now();
const limitations = [
  "These figures are historical simulations on public prices. They are not forward paper-trading results and not live-trading results.",
  "The existing $1,000 cryptocurrency book and $1,000 stock book were not reset and were not used as inputs.",
  "A strategy can be chosen only from the previous 252 closed bars, with a 5-bar gap before the test window. The reported walk-forward numbers exclude that training window.",
  "No strategy was accepted unless its training window had at least 8 trades, a profit factor above 1, and a positive net. Otherwise the symbol stayed in cash.",
  "Position size is 0.5% of equity at risk, with no leverage. Buy-and-hold benchmarks invest the whole cash balance. A smaller strategy return can sit next to a larger benchmark move because most simulated cash is idle.",
  "Meme-coin trades carry an extra 50 basis-point round-trip liquidity charge. That charge is an assumption. Quote-level spreads and ownership concentration were not available from the free feed.",
  "Partial fills are not modeled. A signal fills at the next bar's open plus the fee, spread, and slippage, or it does not fill.",
  "Simulated shorts post cash collateral equal to the notional and pay a borrow charge (3 basis points per daily crypto bar, about 0.3 basis points per daily stock bar). They are not sent to the paper broker.",
  "Nasdaq daily prices from 2023 show no 10-for-1 gap in NVDA around June 2024, so that split was not applied a second time. Listed cash dividends are added to the passive benchmark only. Nasdaq does not publish dividend history for non-Nasdaq listings, so SPY and other NYSE-listed funds are price-only in that benchmark.",
  "Beating a fully invested buy-and-hold benchmark while most cash sits idle is not treated as proof of skill. The dollar net is the result that matters.",
  "Foreign exchange, commodities, precious metals, bonds, REITs, and international stocks were not simulated. No free source returned a usable multi-year history for them from this environment.",
  "No news-driven strategy was run. A timestamped free news archive was not connected, and headlines were not invented.",
  "Sharpe and Sortino are omitted unless a window has at least 30 trades and 60 daily equity points.",
  "The confirmation review uses only the last 63 training bars, after a 5-bar gap, to reject a strategy that already lost at least 3 trades there. It does not read the test window. It was specified before this run. It is not a claim that a frontier model designed the rule.",
  "No frontier model call is included unless this environment has an AI Gateway credential. Bulk scoring stays deterministic so the AI ceiling is not spent on every bar.",
];

console.log("Loading market history…");
const cryptoBars = {};
await mapPool([...MAJORS, ...MEMES], 4, async symbol => {
  const t = Date.now();
  try {
    cryptoBars[symbol] = await loadCrypto(symbol, "1d", 1200);
    console.log(`  ${symbol} daily ${cryptoBars[symbol].length} bars in ${Date.now() - t}ms`);
  } catch (error) {
    cryptoBars[symbol] = [];
    console.log(`  ${symbol} daily failed: ${error.message}`);
  }
});
for (const symbol of [...MAJORS, ...MEMES]) {
  if (cryptoBars[symbol]?.length) continue;
  await new Promise(resolve => setTimeout(resolve, 1500));
  try {
    cryptoBars[symbol] = await loadCrypto(symbol, "1d", 1200);
    console.log(`  ${symbol} daily retry ${cryptoBars[symbol].length} bars`);
  } catch (error) {
    console.log(`  ${symbol} daily retry failed: ${error.message}`);
  }
}

const equity = {};
await mapPool([...STOCKS, ...ETFS], 4, async symbol => {
  const t = Date.now();
  const assetClass = ETFS.includes(symbol) ? "etf" : "stocks";
  try {
    equity[symbol] = await loadEquity(symbol, assetClass);
    console.log(`  ${symbol} ${equity[symbol].bars.length} sessions in ${Date.now() - t}ms`);
  } catch (error) {
    equity[symbol] = { bars: [], dividends: [], error: error.message };
    console.log(`  ${symbol} failed: ${error.message}`);
  }
});

console.log("Running walk-forward…");
async function research(symbol, bars, costModel, borrowBpsPerBar, meme = false) {
  const t = Date.now();
  if (!bars?.length) return { symbol, bars: [], trades: [], refinedTrades: [], walk: { ok: false, error: "No bars." }, refinedWalk: { ok: false, error: "No bars." }, costModel, source: null };
  const walk = walkSymbol(bars, { startingCash: UNIT, costModel, borrowBpsPerBar, review: "baseline" });
  const refinedWalk = walkSymbol(bars, { startingCash: UNIT, costModel, borrowBpsPerBar, review: "confirm" });
  let trades = walk.trades || [];
  let refinedTrades = refinedWalk.trades || [];
  if (meme) {
    trades = applyLiquidityCharge(trades, 50);
    refinedTrades = applyLiquidityCharge(refinedTrades, 50);
  }
  console.log(`  ${symbol} folds ${walk.folds?.length || 0} trades ${trades.length} confirmed ${refinedTrades.length} in ${((Date.now() - t) / 1000).toFixed(1)}s`);
  return { symbol, bars, trades, refinedTrades, walk, refinedWalk, costModel, source: bars.at(-1)?.source || null };
}

const majorWalks = await mapPool(MAJORS, 1, symbol => research(symbol, cryptoBars[symbol], "crypto", 3));
const memeWalks = await mapPool(MEMES, 1, symbol => research(symbol, cryptoBars[symbol], "crypto", 3, true));
const stockWalks = await mapPool(STOCKS, 1, symbol => research(symbol, equity[symbol]?.bars || [], "us-equity", 0.3));
const etfWalks = await mapPool(ETFS, 1, symbol => research(symbol, equity[symbol]?.bars || [], "us-equity", 0.3));

console.log("Running 4-hour crypto holdouts…");
const fourHour = {};
for (const symbol of [...MAJORS, ...MEMES]) {
  const t = Date.now();
  try {
    const bars = closedBars(await loadCrypto(symbol, "4h", 1100));
    const thirty = holdout(bars.slice(-360), { trainBars: 180, startingCash: UNIT, costModel: "crypto", borrowBpsPerBar: 0.5 });
    const ninety = holdout(bars.slice(-1080), { trainBars: 540, startingCash: UNIT, costModel: "crypto", borrowBpsPerBar: 0.5 });
    fourHour[symbol] = {
      thirty: memeLike(symbol) ? { ...thirty, trades: applyLiquidityCharge(thirty.trades || [], 50) } : thirty,
      ninety: memeLike(symbol) ? { ...ninety, trades: applyLiquidityCharge(ninety.trades || [], 50) } : ninety,
    };
    console.log(`  ${symbol} 4h ${bars.length} bars in ${((Date.now() - t) / 1000).toFixed(1)}s`);
  } catch (error) {
    fourHour[symbol] = { error: error.message };
    console.log(`  ${symbol} 4h failed: ${error.message}`);
  }
}

function memeLike(symbol) {
  return MEMES.includes(symbol);
}

function withReview(items) {
  return items.map(item => ({
    ...item,
    walk: item.refinedWalk,
    trades: item.refinedTrades || [],
  }));
}

function fourHourWindow(symbols, id, field, cash) {
  const ready = symbols.filter(symbol => fourHour[symbol]?.[field]?.ok);
  if (!ready.length) return { id, executed: false, error: "4-hour history was not available." };
  const scale = (cash / ready.length) / UNIT;
  const trades = ready.flatMap(symbol => scaleTrades(fourHour[symbol][field].trades || [], scale));
  const from = Math.min(...ready.map(symbol => fourHour[symbol][field].from));
  const to = Math.max(...ready.map(symbol => fourHour[symbol][field].to));
  const metrics = windowMetrics(trades, cash, from, to, 252 * 6);
  metrics.interval = "4h";
  metrics.note = field === "thirty"
    ? "Strategy chosen on the prior 30 days of 4-hour bars. Scored only on the following 30 days."
    : "Strategy chosen on the prior 90 days of 4-hour bars. Scored only on the following 90 days.";
  metrics.selection = Object.fromEntries(ready.map(symbol => [symbol, fourHour[symbol][field].selection?.strategyId || null]));
  return { id, metrics };
}

const dividends = Object.fromEntries([...STOCKS, ...ETFS].map(symbol => [symbol, equity[symbol]?.dividends || []]));
const btc = majorWalks.find(item => item.symbol === "BTCUSDT");
const spy = etfWalks.find(item => item.symbol === "SPY");
const allWalks = [...majorWalks, ...memeWalks, ...stockWalks, ...etfWalks];

const books = [
  bookReport({
    id: "major_crypto",
    label: "Major cryptocurrencies",
    cash: 2000,
    walks: majorWalks,
    dividends,
    primary: { bars: btc?.bars || [], symbol: "BTCUSDT", costModel: "crypto" },
    extraWindows: [
      fourHourWindow(MAJORS, "thirty_days_4h", "thirty", 2000),
      fourHourWindow(MAJORS, "ninety_days_4h", "ninety", 2000),
    ].filter(item => item.metrics),
  }),
  bookReport({
    id: "meme_alt",
    label: "Meme coins and altcoins",
    cash: 2000,
    walks: memeWalks,
    dividends,
    primary: { bars: btc?.bars || [], symbol: "BTCUSDT", costModel: "crypto" },
    extraWindows: [
      fourHourWindow(MEMES, "thirty_days_4h", "thirty", 2000),
      fourHourWindow(MEMES, "ninety_days_4h", "ninety", 2000),
    ].filter(item => item.metrics),
  }),
  bookReport({
    id: "stocks",
    label: "Individual stocks",
    cash: 2000,
    walks: stockWalks,
    dividends,
    primary: { bars: spy?.bars || [], symbol: "SPY", costModel: "us-equity" },
  }),
  bookReport({
    id: "etf",
    label: "ETFs and long-term investments",
    cash: 2000,
    walks: etfWalks,
    dividends,
    primary: { bars: spy?.bars || [], symbol: "SPY", costModel: "us-equity" },
  }),
  bookReport({
    id: "mixed",
    label: "Mixed-market active trading",
    cash: 2000,
    walks: allWalks,
    dividends,
    primary: { bars: spy?.bars || btc?.bars || [], symbol: spy?.bars?.length ? "SPY" : "BTCUSDT", costModel: spy?.bars?.length ? "us-equity" : "crypto" },
  }),
];

const autonomous = autonomousReport(
  allWalks,
  10000,
  dividends,
  { bars: spy?.bars || [], symbol: "SPY", costModel: "us-equity" },
);

const refinedBooks = [
  bookReport({
    id: "major_crypto",
    label: "Major cryptocurrencies",
    cash: 2000,
    walks: withReview(majorWalks),
    dividends,
    primary: { bars: btc?.bars || [], symbol: "BTCUSDT", costModel: "crypto" },
  }),
  bookReport({
    id: "meme_alt",
    label: "Meme coins and altcoins",
    cash: 2000,
    walks: withReview(memeWalks),
    dividends,
    primary: { bars: btc?.bars || [], symbol: "BTCUSDT", costModel: "crypto" },
  }),
  bookReport({
    id: "stocks",
    label: "Individual stocks",
    cash: 2000,
    walks: withReview(stockWalks),
    dividends,
    primary: { bars: spy?.bars || [], symbol: "SPY", costModel: "us-equity" },
  }),
  bookReport({
    id: "etf",
    label: "ETFs and long-term investments",
    cash: 2000,
    walks: withReview(etfWalks),
    dividends,
    primary: { bars: spy?.bars || [], symbol: "SPY", costModel: "us-equity" },
  }),
  bookReport({
    id: "mixed",
    label: "Mixed-market active trading",
    cash: 2000,
    walks: withReview(allWalks),
    dividends,
    primary: { bars: spy?.bars || btc?.bars || [], symbol: spy?.bars?.length ? "SPY" : "BTCUSDT", costModel: spy?.bars?.length ? "us-equity" : "crypto" },
  }),
];
const refinedAutonomous = autonomousReport(
  withReview(allWalks),
  10000,
  dividends,
  { bars: spy?.bars || [], symbol: "SPY", costModel: "us-equity" },
);

const scoredThroughMs = Math.max(
  ...allWalks.filter(item => item.walk?.ok).map(item => item.walk.to),
);
const report = {
  generatedAt: new Date().toISOString(),
  kind: "historical_simulation",
  realMoney: false,
  startingCash: 10000,
  autonomousStartingCash: 10000,
  scoredThrough: iso(scoredThroughMs),
  limitations,
  sources: allWalks.map(item => ({
    symbol: item.symbol,
    bars: item.bars?.length || 0,
    from: iso(item.bars?.[0]?.openTime),
    to: iso(item.bars?.at?.(-1)?.openTime),
    source: item.source,
    ok: Boolean(item.walk?.ok),
    error: item.walk?.ok ? null : (item.walk?.error || item.error || null),
  })),
  books,
  autonomous,
  regimes: { bitcoin: [], sp500: [] },
  forward: {
    status: "armed",
    realMoney: false,
    note: "Forward paper starts flat at the walk-forward ending cash. An order is allowed only after a completed daily bar newer than scoredThrough, and only for a frozen long strategy. Live trading stays off.",
  },
  elapsedMs: Date.now() - started,
};

const majorTrades = scaleBookTrades(majorWalks, 2000);
const stockTrades = scaleBookTrades(stockWalks, 2000);
report.regimes = {
  bitcoin: rollup(classifyRegimes(btc?.bars || [], majorTrades)),
  sp500: rollup(classifyRegimes(spy?.bars || [], stockTrades)),
};

report.forwardBooks = [...books, autonomous].filter(book => book.executed !== false).map(book => ({
  id: book.id,
  label: book.label,
  ending: book.windows?.walk_forward?.ending ?? book.startingCash,
  costModel: book.id === "stocks" || book.id === "etf" ? "us-equity" : book.id === "mixed" || book.id === "autonomous" ? "crypto" : "crypto",
  symbols: (book.symbols || []).map(item => ({
    symbol: item.symbol,
    strategyId: item.lastKind === "short" ? null : item.lastStrategy,
    kind: item.lastKind || "cash",
    costModel: String(item.symbol).endsWith("USDT") ? "crypto" : "us-equity",
  })),
}));

function scaleBookTrades(walks, cash) {
  const ready = walks.filter(item => item.walk?.ok);
  if (!ready.length) return [];
  return ready.flatMap(item => scaleTrades(item.trades, (cash / ready.length) / UNIT));
}

const five = books.map(book => book.windows?.walk_forward).filter(Boolean);
report.totals = {
  fiveBooks: {
    starting: five.reduce((sum, row) => sum + row.starting, 0),
    ending: five.reduce((sum, row) => sum + row.ending, 0),
    net: five.reduce((sum, row) => sum + row.net, 0),
    trades: five.reduce((sum, row) => sum + row.trades, 0),
    costs: five.reduce((sum, row) => sum + row.costs, 0),
  },
  autonomous: report.autonomous?.windows?.walk_forward
    ? {
      starting: report.autonomous.windows.walk_forward.starting,
      ending: report.autonomous.windows.walk_forward.ending,
      net: report.autonomous.windows.walk_forward.net,
      trades: report.autonomous.windows.walk_forward.trades,
    }
    : null,
};

const out = new URL("../lib/trading/simulation-results.json", import.meta.url);
let preserved = null;
try {
  const prior = JSON.parse(await readFile(out, "utf8"));
  preserved = prior.preserved || {
    generatedAt: prior.generatedAt,
    label: "Previous simulation, preserved with its losses",
    fiveBooks: prior.totals?.fiveBooks || null,
    autonomous: prior.totals?.autonomous || null,
  };
} catch {
  preserved = null;
}
report.preserved = preserved;
report.refined = {
  rule: "Inside each training window, choose a strategy on the earlier bars only. Reject it when the final 63 training bars, after a 5-bar gap, contain at least 3 trades and a negative net. Otherwise use it on the untouched test window.",
  books: refinedBooks,
  autonomous: refinedAutonomous,
};
function walkNet(book) {
  return book?.windows?.walk_forward?.net ?? null;
}
report.comparison = {
  preservedFiveNet: preserved?.fiveBooks?.net ?? null,
  preservedAutonomousNet: preserved?.autonomous?.net ?? null,
  baselineFiveNet: report.totals.fiveBooks.net,
  baselineAutonomousNet: report.totals.autonomous?.net ?? null,
  refinedFiveNet: refinedBooks.reduce((sum, book) => sum + (walkNet(book) || 0), 0),
  refinedAutonomousNet: walkNet(refinedAutonomous),
  aiCostCents: 0,
};
report.ai = await probeModel();
report.comparison.aiCostCents = report.ai.costCents;
report.comparison.netAfterAiCents = {
  baselineFive: Math.round(report.comparison.baselineFiveNet * 100) - report.ai.costCents,
  refinedFive: Math.round(report.comparison.refinedFiveNet * 100) - report.ai.costCents,
};
try {
  const { prepareForwardUpdate } = await import("../lib/trading/forward.mjs");
  const prepared = await prepareForwardUpdate({ store: { read: async () => ({}) }, now: new Date() });
  report.forward.daily = [{
    date: prepared?.day || new Date().toISOString().slice(0, 10),
    orders: 0,
    realMoney: false,
    reason: prepared?.reason || "Forward check did not return a reason.",
    note: `${prepared?.reason || "Forward check did not run."} No paper order was sent.`,
  }];
} catch (error) {
  report.forward.daily = [{
    date: new Date().toISOString().slice(0, 10),
    orders: 0,
    realMoney: false,
    note: `Forward check failed: ${error.message}. No paper order was sent.`,
  }];
}
await writeFile(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(`Wrote ${out.pathname} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
for (const book of [...books, autonomous]) {
  const row = book.windows?.walk_forward;
  if (!row) {
    console.log(`${book.label}: not executed (${book.error || "no window"})`);
    continue;
  }
  console.log(`${book.label}: start ${row.starting.toFixed(2)} end ${row.ending.toFixed(2)} net ${row.net.toFixed(2)} trades ${row.trades} return ${(row.returnPct * 100).toFixed(2)}%`);
}
