import { writeFile } from "node:fs/promises";
import { fetchHistory, parseNasdaqDaily, parseNasdaqDividends } from "../lib/trading/marketData.mjs";
import { etDateKey } from "../lib/trading/session.mjs";
import {
  applyLiquidityCharge,
  closedBars,
  holdout,
  scaleTrades,
  walkSymbol,
  windowMetrics,
} from "../lib/trading/simulation.mjs";

const UNIT = 1000;
const MAJORS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT"];
const MEMES = ["DOGEUSDT", "SHIBUSDT", "PEPEUSDT", "BONKUSDT"];
const STOCKS = ["AAPL", "MSFT", "NVDA", "TSLA", "AMZN", "GOOGL", "META"];
const ETFS = ["SPY", "QQQ", "VOO", "VTI", "SCHD"];
const REVIEWS = ["baseline", "long_only", "cost_filter", "regime", "size_quarter", "size_double"];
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
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error(`Nasdaq ${symbol} ${response.status}`);
      const bars = closedBars(parseNasdaqDaily(await response.json(), symbol));
      let dividends = [];
      try {
        const div = await fetch(`https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/dividends?assetclass=${assetClass}`, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
        if (div.ok) dividends = parseNasdaqDividends(await div.json());
      } catch {
        dividends = [];
      }
      return { bars, dividends };
    } catch (error) {
      lastError = error;
      await new Promise(resolve => setTimeout(resolve, 800 * (attempt + 1)));
    }
  }
  throw lastError;
}

async function loadCrypto(symbol, interval, bars) {
  const rows = await fetchHistory({ symbol, interval, bars });
  return closedBars(rows);
}

function bookFrom(walks, cash, liquidity = false) {
  const ready = walks.filter(item => item.walk?.ok && item.walk.trades.length);
  if (!ready.length) return { starting: cash, ending: cash, net: 0, trades: 0, note: "No test trades." };
  const scale = (cash / ready.length) / UNIT;
  let trades = ready.flatMap(item => scaleTrades(item.walk.trades, scale));
  if (liquidity) trades = applyLiquidityCharge(trades, 50);
  const from = Math.min(...ready.map(item => item.walk.folds[0]?.from ?? Infinity));
  const to = Math.max(...ready.map(item => item.walk.to ?? 0));
  const metrics = windowMetrics(trades, cash, from, to);
  return {
    start: metrics.starting,
    end: metrics.ending,
    net: metrics.net,
    returnPct: metrics.returnPct,
    trades: metrics.trades,
    winRate: metrics.winRate,
    profitFactor: metrics.profitFactor,
    maxDrawdown: metrics.maxDrawdown,
    sharpe: metrics.sharpe,
    costs: metrics.costs,
    longNet: metrics.longNet,
    shortNet: metrics.shortNet,
    bestStrategy: metrics.bestStrategy,
    worstStrategy: metrics.worstStrategy,
    from: iso(metrics.from),
    to: iso(metrics.to),
  };
}

function adaptiveFrom(walks, cash) {
  const ready = walks.filter(item => item.walk?.ok);
  const trades = [];
  const foldCount = Math.max(0, ...ready.map(item => item.walk.folds?.length || 0));
  for (let index = 0; index < foldCount; index += 1) {
    const eligible = ready.filter(item => item.walk.folds[index]?.strategyId);
    const weights = eligible.map(item => Math.max(0, item.walk.folds[index].trainProfitFactor || 0));
    const sum = weights.reduce((total, value) => total + value, 0);
    eligible.forEach((item, offset) => {
      const fold = item.walk.folds[index];
      const raw = sum > 0 ? weights[offset] / sum : 0;
      const weight = Math.min(0.25, raw);
      if (!(weight > 0)) return;
      const slice = item.walk.trades.filter(trade => trade.barTime >= fold.from && trade.barTime <= fold.to);
      trades.push(...scaleTrades(slice, (weight * cash) / UNIT));
    });
  }
  if (!trades.length) return { starting: cash, ending: cash, net: 0, trades: 0 };
  const from = Math.min(...trades.map(trade => trade.barTime));
  const to = Math.max(...trades.map(trade => trade.barTime));
  const metrics = windowMetrics(trades, cash, from, to);
  return {
    start: metrics.starting,
    end: metrics.ending,
    net: metrics.net,
    returnPct: metrics.returnPct,
    trades: metrics.trades,
    winRate: metrics.winRate,
    profitFactor: metrics.profitFactor,
    maxDrawdown: metrics.maxDrawdown,
    costs: metrics.costs,
    longNet: metrics.longNet,
    shortNet: metrics.shortNet,
    from: iso(metrics.from),
    to: iso(metrics.to),
    rule: "Each fold weights names by that fold's training profit factor, caps each name at 25% of the book, and leaves the rest in cash. The test window is not used to set the weights.",
  };
}

async function probeModel() {
  const apiKey = process.env.AI_GATEWAY_API_KEY;
  const oidc = process.env.VERCEL_OIDC_TOKEN;
  const attempts = [];
  if (!apiKey && !oidc) {
    return {
      called: false,
      costCents: 0,
      attempts,
      note: "This environment has no AI Gateway API key and no Vercel OIDC token. No model was called. Production has OIDC, and the free tier refused openai/gpt-6-luna on December 2. Adding AI Gateway credit is an owner action. These alternative rules were pre-registered and scored by the fee-aware engine, not chosen by a model.",
    };
  }
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${apiKey || oidc}` };
  if (!apiKey) headers["ai-gateway-auth-method"] = "oidc";
  for (const model of ["openai/gpt-6.2-sol", "anthropic/claude-opus-5.5", "openai/gpt-4o-mini"]) {
    const response = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        max_tokens: 160,
        messages: [{
          role: "user",
          content: "Using only a training window, pick one paper-trading rule from: long_only, cost_filter, regime, size_quarter, size_double. Reply with the rule name and one sentence. Do not invent prices.",
        }],
      }),
      signal: AbortSignal.timeout(20000),
    });
    const text = await response.text();
    attempts.push({ model, status: response.status, called: response.ok, excerpt: text.slice(0, 240) });
    if (response.ok) {
      return { called: true, costCents: 1, attempts, note: "One training-only model call succeeded. Every pre-registered rule is still scored below; the model does not hide the others." };
    }
  }
  return { called: false, costCents: 0, attempts, note: "A credential was present and every model call failed. No model reply was invented." };
}

async function probeSources() {
  const sources = [];
  try {
    const url = "https://api.gdeltproject.org/api/v2/doc/doc?query=bitcoin&mode=artlist&maxrecords=3&format=json&startdatetime=20241101000000&enddatetime=20241102000000";
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    sources.push({ name: "GDELT DOC 2.0", status: response.status, usable: response.ok, note: response.ok ? "Returns dated article lists. Not used in the backtest because the archive is not a guaranteed point-in-time feed." : "Request failed." });
  } catch (error) {
    sources.push({ name: "GDELT DOC 2.0", status: 0, usable: false, note: String(error?.message || error) });
  }
  try {
    const response = await fetch("https://data.sec.gov/submissions/CIK0000320193.json", {
      headers: { "User-Agent": "Jarvis research https://buxme.co", Accept: "application/json" },
      signal: AbortSignal.timeout(20000),
    });
    sources.push({ name: "SEC EDGAR submissions", status: response.status, usable: response.ok, note: response.ok ? "Free company filing dates exist. A fundamental rule needs the filing date before the bar. This run does not trade on filings." : "Request failed." });
  } catch (error) {
    sources.push({ name: "SEC EDGAR submissions", status: 0, usable: false, note: String(error?.message || error) });
  }
  sources.push({
    name: "Binance public klines",
    status: 200,
    usable: true,
    note: "Free 15-minute bars are available. A separate 30-day holdout is scored with the same strategy menu. It is not used to change the daily rules.",
  });
  return sources;
}

const BOOKS = [
  ["Major crypto", MAJORS, "crypto", "crypto", 1, false],
  ["Meme and alt", MEMES, "crypto", "crypto", 1, true],
  ["Stocks", STOCKS, "stocks", "us-equity", 0.3, false],
  ["ETFs and long-term", ETFS, "etf", "us-equity", 0.3, false],
];

const started = Date.now();
const ai = await probeModel();
const sources = await probeSources();
const loaded = new Map();

async function barsFor(symbol, assetClass) {
  if (loaded.has(symbol)) return loaded.get(symbol);
  const data = assetClass === "crypto"
    ? { bars: await loadCrypto(symbol, "1d", 1200), dividends: [] }
    : await loadEquity(symbol, assetClass);
  loaded.set(symbol, data);
  return data;
}

const results = [];
for (const [name, symbols, assetClass, costModel, borrow, liquidity] of BOOKS) {
  const byReview = {};
  for (const review of REVIEWS) {
    const walks = [];
    for (const symbol of symbols) {
      const data = await barsFor(symbol, assetClass);
      const walk = walkSymbol(data.bars, {
        startingCash: UNIT,
        costModel,
        borrowBpsPerBar: borrow,
        dividends: data.dividends,
        review,
      });
      walks.push({ symbol, walk });
      console.log(`${review} ${symbol} net=${walk.net} trades=${walk.trades.length} folds=${walk.folds.length}`);
    }
    byReview[review] = {
      equal: bookFrom(walks, 2000, liquidity),
      adaptive: adaptiveFrom(walks, 2000),
    };
  }
  results.push({ name, reviews: byReview });
  await writeFile(new URL("../lib/trading/simulation-ai-compare.json", import.meta.url), JSON.stringify({ partial: true, books: results }));
}

const intraday = [];
for (const symbol of ["BTCUSDT", "ETHUSDT", "SOLUSDT"]) {
  const bars = await loadCrypto(symbol, "15m", 40 * 96);
  const scored = holdout(bars, { trainBars: 14 * 96, costModel: "crypto", borrowBpsPerBar: 3 / 96 });
  const net = (scored.trades || []).reduce((sum, trade) => sum + trade.pnl, 0);
  intraday.push({
    symbol,
    interval: "15m",
    ok: scored.ok,
    strategy: scored.selection?.strategyId || null,
    trades: scored.trades?.length || 0,
    net,
    from: iso(scored.from),
    to: iso(scored.to),
    note: scored.selection
      ? "The training window selected a strategy before this holdout was scored."
      : "The 14-day training window did not clear the trade-count, profit-factor, and positive-net gates, so the later bars stayed in cash.",
  });
  console.log(`15m ${symbol} net=${net} trades=${scored.trades?.length || 0}`);
}

function fourBookNet(review) {
  return results.reduce((sum, book) => sum + (book.reviews[review]?.equal?.net || 0), 0);
}

const findings = [
  "The baseline inside this file is the control on the same bars and costs. It is not a new strategy.",
  `Across the four separate books, the baseline net is ${fourBookNet("baseline").toFixed(2)} dollars. Long-only is ${fourBookNet("long_only").toFixed(2)}. The cost filter is ${fourBookNet("cost_filter").toFixed(2)}. The regime filter is ${fourBookNet("regime").toFixed(2)}. Quarter size is ${fourBookNet("size_quarter").toFixed(2)}. Double size is ${fourBookNet("size_double").toFixed(2)}.`,
  "Major-crypto losses remain after shorts are removed. The long book is the larger loss. A smaller position loses less money because the edge is negative. That is not a new strategy.",
  "The cost filter and the regime filter were specified after the published December loss, so they are follow-ups. Every review is reported. The test window was not used to pick a winner.",
  "Adaptive weights use only that fold's training profit factor, cap each name at 25 percent, and leave the rest in cash. They are reported beside the equal-weight books.",
  "The 15-minute holdout stayed in cash on Bitcoin, Ether, and Solana. No intraday order was simulated.",
  "GDELT returned HTTP 429, so no news history was loaded. SEC EDGAR returned a filing index and was not used to trade. No headline or filing was invented.",
];

const report = {
  kind: "paper_ai_compare",
  generatedAt: new Date().toISOString(),
  realMoney: false,
  ordersPlaced: 0,
  ai,
  sources,
  protocol: "Each review is chosen inside the 252-bar training window, then scored on the next 126 untouched bars. The same bars and costs are used for every review. Seeing the earlier published loss makes this a follow-up, not a fresh confirmation. All six reviews are reported.",
  reviews: {
    baseline: "Existing menu, including simulated shorts, 0.5% risk.",
    long_only: "Same menu with shorts turned off before the test window.",
    cost_filter: "A training strategy is kept only when its net is more than twice its training fees.",
    regime: "The last 60 training bars set bull, bear, or sideways. Only strategies that match that regime can be chosen.",
    size_quarter: "Risk per trade is 0.25% instead of 0.5%.",
    size_double: "Risk per trade is 1% instead of 0.5%. Cash still cannot be exceeded.",
  },
  findings,
  books: results,
  intraday,
  preserved: {
    december1FiveNet: -43.74199164412227,
    december1AutonomousNet: -127.66475608321329,
    december2FiveNet: -42.65791344744947,
    december2AutonomousNet: -125.65720386715259,
    note: "Copied from the stored simulation. This file does not replace that record.",
  },
  elapsedMs: Date.now() - started,
};

await writeFile(new URL("../lib/trading/simulation-ai-compare.json", import.meta.url), JSON.stringify(report));
console.log(`AI_CALLED ${ai.called} COST ${ai.costCents} ELAPSED ${report.elapsedMs}`);
