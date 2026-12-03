/**
 * Local paper search. Training ends before 2024-01-01. The test is scored once.
 * This file is not part of the production build and does not call a model.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { spawn } from "node:child_process";
import {
  buildPanel, precompute, simulate, searchTraining, indexAt, passiveHold, scaleCurve,
  performanceRatios, excessTest, benjaminiHochberg, bonferroni, selectionScore,
  SIGNALS, LOOKBACKS, HOLDS, TOPS, REGIMES, LIQS, CAPS, STOPS, THRESHOLDS, GROSS_LEVELS,
} from "../lib/trading/breadthEngine.mjs";

const CACHE = process.env.BREADTH_CACHE || "/tmp/jarvis-breadth";
const CUT = Date.parse("2024-01-01T00:00:00.000Z");
const CASH = 10000;
const DAY = 86400000;

function money(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function ratio(value) {
  return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null;
}

function slim(result) {
  if (!result) return null;
  return {
    starting: CASH,
    ending: money(result.ending),
    net: money(result.net),
    returnPct: ratio(result.returnPct),
    maxDrawdown: ratio(result.maxDrawdown),
    trades: result.trades,
    wins: result.wins,
    winRate: ratio(result.winRate),
    profitFactor: result.profitFactor === Infinity ? null : ratio(result.profitFactor),
    costs: money(result.costs),
    avgExposure: ratio(result.avgExposure),
    positiveMonths: result.positiveMonths,
    months: result.months,
  };
}

function stepsOf(curve) {
  const out = [];
  for (let i = 1; i < curve.length; i += 1) {
    if (curve[i - 1] > 0) out.push(curve[i] / curve[i - 1] - 1);
  }
  return out;
}

function barsPerYear(time) {
  if (!time || time.length < 3) return 252;
  const years = (time[time.length - 1] - time[0]) / (365.25 * DAY);
  return Math.max(1, Math.round((time.length - 1) / Math.max(years, 1 / 365)));
}

function monthRows(curve, times) {
  if (!curve?.length || !times?.length) return [];
  const rows = [];
  let start = curve[0];
  let key = monthKey(times[0]);
  for (let i = 1; i < curve.length; i += 1) {
    const next = monthKey(times[i]);
    if (next !== key) {
      rows.push({ month: key, returnPct: ratio(curve[i - 1] / start - 1) });
      start = curve[i - 1];
      key = next;
    }
  }
  rows.push({ month: key, returnPct: ratio(curve[curve.length - 1] / start - 1), partial: true });
  return rows;
}

function monthKey(stamp) {
  const date = new Date(stamp);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function compare(strategyCurve, otherCurve) {
  const left = stepsOf(strategyCurve);
  const right = stepsOf(otherCurve);
  const test = excessTest(left, right);
  const n = Math.min(left.length, right.length);
  let strategy = 1;
  let other = 1;
  for (let i = 0; i < n; i += 1) {
    strategy *= 1 + left[i];
    other *= 1 + right[i];
  }
  return {
    strategyNet: money((strategy - 1) * CASH),
    benchmarkNet: money((other - 1) * CASH),
    tStat: ratio(test.tStat),
    pValue: test.pValue == null ? null : Math.round(test.pValue * 10000) / 10000,
    days: test.days,
  };
}

function scoreLocked(prepared, spec, trainStart, trainEnd) {
  const { panel } = prepared;
  const cut = indexAt(panel, CUT);
  const testStart = Math.max(0, cut - 1);
  const windows = {};
  const first = panel.time[cut] || CUT;
  const last = panel.time[panel.T - 1];
  const spans = [
    ["30d", testStart, indexAt(panel, first + 30 * DAY)],
    ["90d", testStart, indexAt(panel, first + 90 * DAY)],
    ["365d", testStart, indexAt(panel, first + 365 * DAY)],
    ["full", testStart, panel.T],
    ["trailing30", Math.max(0, indexAt(panel, last - 30 * DAY) - 1), panel.T],
    ["trailing90", Math.max(0, indexAt(panel, last - 90 * DAY) - 1), panel.T],
  ];
  let full = null;
  for (const [label, start, end] of spans) {
    const result = simulate(prepared, spec, start, end, { cash: CASH, recordTrades: label === "full" });
    windows[label] = slim(result);
    if (label === "full") full = result;
  }
  const sensitivity = {};
  for (const gross of [0.25, 0.5, 0.75, 1]) {
    if (gross === spec.gross) continue;
    sensitivity[String(gross)] = slim(simulate(prepared, { ...spec, gross }, testStart, panel.T));
  }
  const train = simulate(prepared, spec, trainStart, trainEnd, { cash: CASH, recordTrades: true });
  const ids = [];
  for (let i = 0; i < panel.n; i += 1) if (panel.open[i][Math.min(cut, panel.T - 1)] > 0) ids.push(i);
  const anchor = panel.symbols.indexOf("SPY") >= 0 ? panel.symbols.indexOf("SPY") : panel.symbols.indexOf("BTCUSDT");
  const equal = passiveHold(panel, ids, testStart, panel.T, CASH);
  const single = anchor >= 0 ? passiveHold(panel, [anchor], testStart, panel.T, CASH) : { curve: [], ending: CASH, net: 0 };
  const matched = { curve: scaleCurve(equal.curve, full.avgExposure, CASH) };
  const rates = prepared.rates || [];
  const perYear = barsPerYear(panel.time);
  const ratios = performanceRatios(full.curve, full.markTimes, rates, perYear);
  return {
    spec,
    train: {
      ...slim(train),
      sharpe: ratio(performanceRatios(train.curve, train.markTimes, rates, perYear).sharpe),
    },
    windows,
    sensitivity,
    ratios: { sharpe: ratio(ratios.sharpe), sortino: ratio(ratios.sortino), barsPerYear: perYear },
    monthly: monthRows(full.curve, full.markTimes),
    versus: {
      equalWeight: compare(full.curve, equal.curve),
      anchor: { symbol: anchor >= 0 ? panel.symbols[anchor] : "", ...compare(full.curve, single.curve) },
      matchedEqualWeight: compare(full.curve, matched.curve),
    },
    benchmarks: {
      equalWeight: { ending: money(equal.ending), net: money(equal.net) },
      anchor: { symbol: anchor >= 0 ? panel.symbols[anchor] : "", ending: money(single.ending), net: money(single.net) },
    },
    trades: (full.tradeLog || []).map(trade => ({
      symbol: trade.symbol,
      entry: trade.entry ? new Date(trade.entry).toISOString().slice(0, 10) : "",
      exit: trade.exit ? new Date(trade.exit).toISOString().slice(0, 10) : "",
      pnl: money(trade.pnl),
      reason: trade.reason || "",
    })),
  };
}

function blend(books) {
  const curves = books.map(book => book.fullCurve).filter(curve => curve?.length > 2);
  if (curves.length < 2) return null;
  const length = Math.min(...curves.map(curve => curve.length));
  const equity = [CASH];
  for (let i = 1; i < length; i += 1) {
    let change = 0;
    let used = 0;
    for (const curve of curves) {
      if (curve[i - 1] > 0) {
        change += curve[i] / curve[i - 1] - 1;
        used += 1;
      }
    }
    equity.push(equity[i - 1] * (1 + (used ? change / used : 0)));
  }
  return equity;
}

function runMarket(rawRows, assetClass, searchOptions, rates) {
  console.log(`${assetClass} building ${rawRows.length} series`);
  const panel = buildPanel(rawRows, { assetClass });
  console.log(`${assetClass} precomputing ${panel.n} symbols over ${panel.T} bars`);
  const prepared = precompute(panel);
  prepared.rates = rates;
  const cut = indexAt(panel, CUT);
  const trainStart = Math.min(120, Math.max(1, cut - 40));
  const started = Date.now();
  console.log(`${assetClass} panel ${panel.n} symbols, ${panel.T} bars, train bars ${trainStart}..${cut}`);
  const found = searchTraining(prepared, {
    start: trainStart,
    end: cut,
    ...searchOptions,
    onProgress: count => console.log(`${assetClass} simulations ${count}`),
  });
  console.log(`${assetClass} search ${found.simulations} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  const locked = [];
  const seen = new Set();
  const candidates = [found.winner, ...(found.byHold || []).map(row => ({ ...row, holdLabel: row.hold }))].filter(Boolean);
  for (const row of candidates) {
    const key = JSON.stringify(row.spec);
    if (seen.has(key)) continue;
    seen.add(key);
    const scored = scoreLocked(prepared, row.spec, trainStart, cut);
    scored.fullCurve = simulate(prepared, row.spec, Math.max(0, cut - 1), panel.T, { recordTrades: true }).curve;
    scored.id = `${assetClass}-${row.spec.signal}-h${row.spec.hold}-k${row.spec.topK}`;
    scored.market = assetClass;
    scored.model = null;
    scored.trainSelection = {
      worstFold: money(row.worstFold),
      folds: (row.folds || []).map(money),
      score: ratio(row.score),
    };
    locked.push(scored);
    console.log(`${assetClass} locked ${scored.id} train ${scored.train.net} test ${scored.windows.full.net}`);
  }
  if (assetClass === "equity") {
    for (const row of modelBooks(prepared, trainStart, cut)) locked.push(row);
  }
  const collaborativeCurve = blend(locked.filter(book => !book.model));
  return {
    symbols: panel.n,
    bars: panel.T,
    first: new Date(panel.time[0]).toISOString().slice(0, 10),
    last: new Date(panel.time[panel.T - 1]).toISOString().slice(0, 10),
    trainBars: cut - trainStart,
    simulations: found.simulations,
    regime: prepared.regimeSymbol,
    locked,
    collaborativeCurve,
    perYear: barsPerYear(panel.time),
  };
}

const MODEL_SPECS = [
  ["openai/gpt-6-luna", { market: "stocks", signal: "relative_strength", lookback: 60, hold: 20, topK: 20, regime: "any", liquidity: "liquid", cap: "any", stopPct: 0.1, minScore: 0.02, gross: 0.75, allocation: "equal" }],
  ["openai/gpt-4o-mini", { market: "stocks", signal: "relative_strength", lookback: 20, hold: 20, topK: 10, regime: "any", liquidity: "liquid", cap: "any", stopPct: 0.1, minScore: 0.02, gross: 1, allocation: "equal" }],
  ["openai/gpt-6.2-sol", { market: "stocks", signal: "relative_strength", lookback: 120, hold: 20, topK: 20, regime: "any", liquidity: "liquid", cap: "any", stopPct: 0, minScore: 0, gross: 0.75, allocation: "equal" }],
  ["openai/gpt-6.2-astra", { market: "stocks", signal: "momentum", lookback: 120, hold: 20, topK: 20, regime: "any", liquidity: "liquid", cap: "any", stopPct: 0, minScore: 0, gross: 1, allocation: "equal" }],
  ["anthropic/claude-sonnet-5.5", { market: "stocks", signal: "momentum", lookback: 60, hold: 20, topK: 20, regime: "risk_on", liquidity: "liquid", cap: "any", stopPct: 0.15, minScore: 0.05, gross: 0.75, allocation: "equal" }],
  ["anthropic/claude-opus-5.5", { market: "stocks", signal: "momentum", lookback: 120, hold: 20, topK: 20, regime: "risk_on", liquidity: "liquid", cap: "large", stopPct: 0.15, minScore: 0.05, gross: 1, allocation: "equal" }],
];

function improveSpec(prepared, spec, start, end) {
  let best = { ...spec };
  let bestScore = selectionScore(simulate(prepared, best, start, end));
  let simulations = 1;
  const axes = { signal: SIGNALS, lookback: LOOKBACKS, hold: HOLDS, topK: TOPS, regime: REGIMES, liquidity: LIQS, cap: CAPS, stopPct: STOPS, minScore: THRESHOLDS, gross: GROSS_LEVELS };
  for (const [key, values] of Object.entries(axes)) {
    for (const value of values) {
      if (best[key] === value) continue;
      const next = { ...best, [key]: value };
      const score = selectionScore(simulate(prepared, next, start, end));
      simulations += 1;
      if (score > bestScore) {
        bestScore = score;
        best = next;
      }
    }
  }
  return { spec: best, score: bestScore, simulations };
}

function modelBooks(prepared, trainStart, cut) {
  const books = [];
  for (const [model, spec] of MODEL_SPECS) {
    const original = scoreLocked(prepared, spec, trainStart, cut);
    original.id = `${model}-original`;
    original.market = "equity";
    original.model = model;
    original.revision = "model";
    original.fullCurve = simulate(prepared, spec, Math.max(0, cut - 1), prepared.panel.T, { recordTrades: true }).curve;
    const improved = improveSpec(prepared, spec, trainStart, cut);
    const revised = scoreLocked(prepared, improved.spec, trainStart, cut);
    revised.id = `${model}-revised`;
    revised.market = "equity";
    revised.model = model;
    revised.revision = "training-neighborhood";
    revised.trainSelection = { score: ratio(improved.score), simulations: improved.simulations };
    revised.fullCurve = simulate(prepared, improved.spec, Math.max(0, cut - 1), prepared.panel.T, { recordTrades: true }).curve;
    books.push(original, revised);
    console.log(`${model} original test ${original.windows.full.net} revised test ${revised.windows.full.net}`);
  }
  return books;
}

function rejectedPass() {
  try {
    const old = JSON.parse(readFileSync(`${CACHE}/unfiltered-report.json`, "utf8"));
    return {
      reason: "This pass had no minimum price. Its large profits came from sub-penny prints, notably FRCB and CPWR. A $10,000 account cannot trade those prints. The pass below requires a $5 price on stocks and $1,000,000 of average daily dollar volume, scaled down for intraday bars. The thresholds were set after this failure, not by scanning the test for the most profitable cutoff.",
      simulations: old.simulations,
      books: (old.books || []).map(book => ({
        id: book.id,
        net: book.windows?.full?.net,
        maxDrawdown: book.windows?.full?.maxDrawdown,
        pValue: book.versus?.equalWeight?.pValue,
        anchorNet: book.versus?.anchor?.benchmarkNet,
      })),
    };
  } catch {
    return null;
  }
}

function curveStats(curve) {
  if (!curve?.length) return { starting: CASH, ending: CASH, net: 0, maxDrawdown: null };
  let peak = curve[0];
  let maxDrawdown = 0;
  for (const value of curve) {
    peak = Math.max(peak, value);
    if (peak > 0) maxDrawdown = Math.max(maxDrawdown, (peak - value) / peak);
  }
  return { starting: CASH, ending: money(curve.at(-1)), net: money(curve.at(-1) - CASH), maxDrawdown: ratio(maxDrawdown) };
}

function publicBook(book) {
  const copy = { ...book };
  delete copy.fullCurve;
  return copy;
}

async function main() {
  mkdirSync(CACHE, { recursive: true });
  const intradayFetch = spawn(process.execPath, ["apps/jarvis/scripts/fetch-intraday.mjs"], { stdio: "inherit" });
  const intradayDone = new Promise(resolve => {
    if (intradayFetch.exitCode != null) resolve();
    else intradayFetch.on("close", resolve);
  });
  const raw = JSON.parse(readFileSync(`${CACHE}/panel.json`, "utf8"));
  const rates = raw.rates || [];
  const equity = runMarket(raw.equity, "equity", {}, rates);
  writeFileSync(`${CACHE}/equity-checkpoint.json`, JSON.stringify({ simulations: equity.simulations, books: equity.locked.map(publicBook) }));
  const cryptoRows = raw.crypto.filter(row => row.bars.some(bar => bar[0] < CUT));
  const crypto = runMarket(cryptoRows, "crypto", { caps: ["any"] }, rates);
  const etfRows = raw.equity.filter(row => row.asset === "etf" || row.asset === "commodity");
  const etf = runMarket(etfRows, "etf", { caps: ["any"] }, rates);
  const books = [...equity.locked, ...crypto.locked, ...etf.locked];
  const family = books.map(book => book.versus.equalWeight.pValue);
  const adjusted = benjaminiHochberg(family);
  books.forEach((book, index) => {
    book.versus.equalWeight.bonferroni = ratio(bonferroni(book.versus.equalWeight.pValue, family.filter(value => value != null).length));
    book.versus.equalWeight.benjaminiHochberg = ratio(adjusted[index]);
  });
  await intradayDone;
  const intraday = scoreIntraday();
  const modelSims = books.filter(book => book.revision === "training-neighborhood").reduce((sum, book) => sum + (book.trainSelection?.simulations || 0), 0);
  const totalSims = equity.simulations + crypto.simulations + etf.simulations + intraday.simulations + modelSims;
  const report = {
    generatedAt: new Date().toISOString(),
    realMoney: false,
    leverage: false,
    ordersPlaced: 0,
    autoReload: "left_disabled",
    startingCash: CASH,
    trainCut: "2024-01-01",
    testThrough: equity.last,
    primaryEndpoint: "Full test window, gross locked on pre-2024 training, excess versus equal-weight buy-and-hold of the same panel.",
    simulations: { equity: equity.simulations, crypto: crypto.simulations, etf: etf.simulations, intraday: intraday.simulations, modelNeighborhood: modelSims, total: totalSims, grid: "6 signals x 5 lookbacks x 4 holds x 4 breadths x 3 regimes x 3 liquidity filters x 4 cap filters x 4 stops x 4 score gates. Crypto and ETF panels use one cap filter. Intraday uses a smaller pre-registered grid because the free samples are short." },
    trainingHaircut: ratio(Math.sqrt(2 * Math.log(Math.max(2, totalSims)))),
    universe: raw.counts,
    coverage: {
      equity: { symbols: equity.symbols, first: equity.first, last: equity.last, trainBars: equity.trainBars },
      crypto: { symbols: crypto.symbols, first: crypto.first, last: crypto.last, trainBars: crypto.trainBars, listedBeforeTest: cryptoRows.length, listedInFeed: raw.crypto.length },
      etf: { symbols: etf.symbols, first: etf.first, last: etf.last },
    },
    rejectedNoPriceFloor: rejectedPass(),
    liquidityFloor: { minStockPrice: 5, minDailyDollarVolume: 1000000, note: "Intraday bars use the same dollar floor scaled by bar length." },
    collaborative: [equity, crypto, etf].map(market => ({
      market: market.locked[0]?.market || "",
      books: market.locked.length,
      label: "Equal-weight of this panel's training-locked books. Not a model and not used to choose those books.",
      ...curveStats(market.collaborativeCurve),
    })),
    modelCollaborative: {
      label: "Equal-weight of the six training-revised model books. Weights were not chosen on the test.",
      ...curveStats(blend(equity.locked.filter(book => book.revision === "training-neighborhood"))),
    },
    intraday: intraday.panels,
    books: books.map(publicBook),
    multipleTesting: {
      family: "Each training-locked book scored once on the full test against equal-weight buy-and-hold. Bonferroni uses that family. The training-trial haircut is approximate and is not a test p-value.",
      familySize: family.filter(value => value != null).length,
    },
    limitations: [
      "Current index lists omit companies that disappeared. Removed tickers were requested from the historical S&P 500 table and a short failure list. Names Yahoo no longer serves are missing.",
      "A removed series is marked unsuccessful only when its own pre-2024 peak-to-trough decline was at least 70 percent. Other former members that still have prices are labeled ex-index.",
      "Crypto names are the liquid Binance USDT pairs at download time. Delisted coins are absent.",
      "News, sentiment, and point-in-time earnings were not available, so no rule uses them.",
      `${(raw.failures || []).length} requested series did not load. ${(raw.failures || []).filter(row => row.error === "no daily history").length} equity symbols had no Yahoo history.`,
      `Unsuccessful pre-2024 paths kept in the stock panel: ${raw.equity.filter(row => row.asset === "unsuccessful").map(row => row.symbol).join(", ") || "none"}.`,
      "Stocks priced under $5, and bars with less than $1,000,000 of dollar volume scaled to the bar length, are not bought. The first pass without that floor is preserved under rejectedNoPriceFloor.",
      "Sonnet 5.5 and Opus 5.5 replies were cut off by the token limit. The rule fields were intact and were salvaged. Their notes are incomplete.",
      "Signals use the close. Orders fill at the next open. There is no leverage.",
    ],
  };
  writeFileSync("apps/jarvis/lib/trading/simulation-breadth.json", JSON.stringify(report));
  console.log(`wrote simulation-breadth.json with ${totalSims} simulations and ${books.length} locked books`);
}

function scoreIntraday() {
  let file = null;
  try { file = JSON.parse(readFileSync(`${CACHE}/intraday.json`, "utf8")); } catch { file = null; }
  if (!file?.panels?.length) return { simulations: 0, panels: [], error: "Intraday history was not available when the daily search finished." };
  const panels = [];
  let simulations = 0;
  for (const source of file.panels) {
    const panel = buildPanel(source.series, { assetClass: source.assetClass });
    if (panel.T < 120 || panel.n < 2) {
      panels.push({ id: source.id, symbols: panel.n, bars: panel.T, error: "The free sample is too short to split." });
      continue;
    }
    const prepared = precompute(panel);
    const split = Math.floor(panel.T * 0.6);
    const found = searchTraining(prepared, {
      start: 20,
      end: split,
      signals: ["momentum", "breakout", "volume"],
      lookbacks: [5, 10, 20],
      holds: [1, 5],
      tops: [1, 3],
      regimes: ["any"],
      liquidities: ["any"],
      caps: ["any"],
      stops: [0, 0.01, 0.02],
      thresholds: [0, 0.002],
    });
    simulations += found.simulations;
    const test = found.winner ? simulate(prepared, found.winner.spec, split - 1, panel.T, { recordTrades: true }) : null;
    const passive = passiveHold(panel, panel.symbols.map((_, index) => index), split - 1, panel.T);
    const versus = test ? compare(test.curve, passive.curve) : null;
    panels.push({
      id: source.id,
      symbols: panel.n,
      bars: panel.T,
      first: new Date(panel.time[0]).toISOString(),
      last: new Date(panel.time[panel.T - 1]).toISOString(),
      coverage: source.counts,
      simulations: found.simulations,
      spec: found.winner?.spec || null,
      trainNet: found.winner ? money(found.winner.trainNet) : null,
      test: slim(test),
      passiveNet: money(passive.net),
      versus,
      warning: "This sample was split 60/40 inside itself. Most of it falls inside the calendar already used by earlier daily tests, so it is a weak check, not a fresh market.",
    });
    console.log(`intraday ${source.id} sims ${found.simulations} test ${test ? money(test.net) : "none"}`);
  }
  return { simulations, panels };
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

export { scoreLocked, CASH, CUT };
