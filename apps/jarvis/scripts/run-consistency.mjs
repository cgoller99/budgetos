/**
 * One-shot diagnostics of rules that were already frozen.
 * Nothing in this file calls a model, places an order, or chooses a new rule from the 2024-2026 test.
 */
import { readFileSync, writeFileSync } from "node:fs";
import {
  buildPanel, precompute, simulate, selectIds, indexAt, passiveHold, performanceRatios,
} from "../lib/trading/breadthEngine.mjs";

const CACHE = process.env.BREADTH_CACHE || "/tmp/jarvis-breadth";
const CUT = Date.parse("2024-01-01T00:00:00.000Z");
const CASH = 10000;
const DAY = 86400000;
const FOUR = ["SNDK", "LITE", "BE", "MRNA"];

const LARGE = {
  signal: "momentum", lookback: 120, hold: 60, topK: 5, regime: "any", liquidity: "any",
  cap: "large", stopPct: 0, minScore: 0, gross: 1, allocation: "equal",
};
const LUNA = {
  market: "stocks", signal: "relative_strength", lookback: 60, hold: 20, topK: 20, regime: "any",
  liquidity: "liquid", cap: "any", stopPct: 0.1, minScore: 0.02, gross: 0.75, allocation: "equal",
};
const ASTRA = {
  market: "stocks", signal: "momentum", lookback: 120, hold: 20, topK: 20, regime: "any",
  liquidity: "liquid", cap: "any", stopPct: 0, minScore: 0, gross: 1, allocation: "equal",
};
const ETF = {
  signal: "momentum", lookback: 120, hold: 60, topK: 3, regime: "any", liquidity: "very_liquid",
  cap: "any", stopPct: 0, minScore: 0.05, gross: 1, allocation: "equal",
};

const money = value => Math.round((Number(value) || 0) * 100) / 100;
const ratio = value => Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null;
const day = stamp => new Date(stamp).toISOString().slice(0, 10);

function monthKey(stamp) {
  const date = new Date(stamp);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function weekKey(stamp) {
  const date = new Date(stamp);
  const weekday = date.getUTCDay() || 7;
  const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - weekday + 1));
  return monday.toISOString().slice(0, 10);
}

function periodRows(curve, times, keyFn) {
  if (!curve?.length || !times?.length) return [];
  const rows = [];
  let key = keyFn(times[0]);
  let begin = CASH;
  for (let i = 0; i < curve.length; i += 1) {
    const next = keyFn(times[i]);
    if (next !== key) {
      rows.push({ period: key, returnPct: ratio(curve[i - 1] / begin - 1), ending: money(curve[i - 1]) });
      begin = curve[i - 1];
      key = next;
    }
  }
  rows.push({
    period: key,
    returnPct: ratio(curve[curve.length - 1] / begin - 1),
    ending: money(curve[curve.length - 1]),
    partial: true,
  });
  return rows;
}

function equityAt(curve, pointIndex) {
  if (pointIndex <= 0) return CASH;
  const index = Math.min(pointIndex - 1, curve.length - 1);
  return curve[index] > 0 ? curve[index] : CASH;
}

function drawdownPath(curve, times) {
  let peak = CASH;
  let peakAt = -1;
  let worst = 0;
  let worstPeak = -1;
  let worstTrough = 0;
  const points = [CASH, ...curve];
  for (let i = 0; i < points.length; i += 1) {
    if (points[i] >= peak) {
      peak = points[i];
      peakAt = i;
    }
    const dd = peak > 0 ? (peak - points[i]) / peak : 0;
    if (dd > worst) {
      worst = dd;
      worstPeak = peakAt;
      worstTrough = i;
    }
  }
  const dateAt = index => (index <= 0 ? day(times[0]) : day(times[Math.min(index - 1, times.length - 1)]));
  return {
    maxDrawdown: ratio(worst),
    peak: dateAt(worstPeak),
    trough: dateAt(worstTrough),
    peakIndex: worstPeak,
    troughIndex: worstTrough,
  };
}

function summarize(result, times, rates, perYear, spyMonths, spyPath) {
  const months = periodRows(result.curve, result.markTimes, monthKey);
  const weeks = periodRows(result.curve, result.markTimes, weekKey);
  const down = [];
  for (const row of months) {
    const spy = spyMonths.get(row.period);
    if (spy == null || spy >= 0) continue;
    down.push({ month: row.period, strategy: row.returnPct, spy: ratio(spy) });
  }
  const peakEquity = equityAt(result.curve, spyPath.peakIndex);
  const troughEquity = equityAt(result.curve, spyPath.troughIndex);
  const spyWindow = peakEquity > 0 && spyPath.troughIndex > spyPath.peakIndex ? troughEquity / peakEquity - 1 : null;
  const ratios = performanceRatios(result.curve, result.markTimes, rates, perYear);
  const weekReturns = weeks.map(row => row.returnPct).filter(value => value != null);
  return {
    starting: CASH,
    ending: money(result.ending),
    net: money(result.net),
    maxDrawdown: ratio(result.maxDrawdown),
    trades: result.trades,
    winRate: ratio(result.winRate),
    profitFactor: result.profitFactor === Infinity ? null : ratio(result.profitFactor),
    costs: money(result.costs),
    avgExposure: ratio(result.avgExposure),
    positiveMonths: months.filter(row => row.returnPct > 0).length,
    months: months.length,
    positiveWeeks: weekReturns.filter(value => value > 0).length,
    weeks: weekReturns.length,
    worstWeek: ratio(Math.min(...weekReturns)),
    bestWeek: ratio(Math.max(...weekReturns)),
    sharpe: ratio(ratios.sharpe),
    sortino: ratio(ratios.sortino),
    downMonths: down,
    downMonthsUp: down.filter(row => row.strategy > 0).length,
    spyDecline: {
      peak: spyPath.peak,
      trough: spyPath.trough,
      spyDrawdown: spyPath.maxDrawdown,
      strategyReturn: ratio(spyWindow),
    },
    brake: result.brake ? {
      date: result.brake.date,
      drawdownAtTrip: ratio(result.brake.drawdownAtTrip),
      overshoot: ratio(result.brake.overshoot),
      equityAfterExit: money(result.brake.equityAfterExit),
    } : null,
    monthsDetail: months,
    weeksDetail: weeks,
    unusedTimes: times,
  };
}

function publicSummary(row) {
  const { monthsDetail, weeksDetail, unused, unusedTimes, ...rest } = row;
  return rest;
}

function audit(raw) {
  const gaps = [];
  let rawJumps = 0;
  const afterTest = [];
  const unsuccessful = [];
  const exIndex = [];
  let preTestBars = 0;
  let historyRequested = 0;
  for (const row of raw.equity || []) {
    const bars = row.bars || [];
    if (!bars.length) continue;
    if (row.asset === "unsuccessful" || row.asset === "ex-index") historyRequested += 1;
    let before = 0;
    let prePeak = 0;
    let preTrough = Infinity;
    for (let i = 0; i < bars.length; i += 1) {
      const close = bars[i][4];
      if (bars[i][0] < CUT) {
        before += 1;
        if (close > prePeak) prePeak = close;
        if (close < preTrough) preTrough = close;
      }
      if (i === 0) continue;
      const prev = bars[i - 1][4];
      const open = bars[i][1];
      if (!(prev > 0) || !(close > 0)) continue;
      const jump = close / prev - 1;
      const gap = open / prev - 1;
      if (Math.abs(jump) >= 0.8 || Math.abs(gap) >= 0.8) {
        rawJumps += 1;
        if (!(prev >= 5) || !(Math.abs(jump) >= 0.8)) continue;
        gaps.push({
          symbol: row.symbol,
          date: day(bars[i][0]),
          previousClose: money(prev),
          open: money(open),
          close: money(close),
          closeChange: ratio(jump),
          asset: row.asset,
          cap: row.cap,
        });
      }
    }
    if (before > 0) preTestBars += 1;
    const start = day(bars[0][0]);
    if (bars[0][0] >= CUT) afterTest.push({ symbol: row.symbol, start, asset: row.asset, cap: row.cap, last: money(bars.at(-1)[4]) });
    if (row.asset === "unsuccessful" || row.asset === "ex-index") {
      const entry = {
        symbol: row.symbol,
        asset: row.asset,
        start,
        bars: bars.length,
        preTestBars: before,
        preTestDecline: prePeak > 0 && preTrough < Infinity ? ratio(1 - preTrough / prePeak) : null,
        first: money(bars[0][4]),
        last: money(bars.at(-1)[4]),
      };
      if (row.asset === "unsuccessful") unsuccessful.push(entry);
      else exIndex.push(entry);
    }
  }
  const failures = raw.failures || [];
  const byError = {};
  for (const row of failures) {
    const key = row.error || row.source || "unknown";
    byError[key] = (byError[key] || 0) + 1;
  }
  gaps.sort((a, b) => Math.abs(b.closeChange) - Math.abs(a.closeChange));
  const cryptoAfter = (raw.crypto || []).filter(row => row.bars?.length && row.bars[0][0] >= CUT).map(row => row.symbol);
  return {
    loadedEquity: (raw.equity || []).length,
    seriesWithPreTestBars: preTestBars,
    historyNamesKept: historyRequested,
    listingsThatStartInTheTest: afterTest,
    jumpsAtLeast80Percent: gaps,
    rawJumpsAtLeast80Percent: rawJumps,
    jumpFilter: "Reported jumps have a previous close of at least $5. Smaller prints are penny noise and are counted, not listed.",
    unsuccessful,
    exIndex,
    failureCount: failures.length,
    failuresByReason: byError,
    failedSymbols: failures.filter(row => row.symbol).map(row => row.symbol).sort(),
    cryptoPairs: (raw.crypto || []).length,
    cryptoListedInTheTest: cryptoAfter.length,
    note: "The close is Yahoo's dividend-and-split adjusted close. The open is the exchange open, so a dividend makes the open look far from the adjusted close. Those mismatches are counted in rawJumpsAtLeast80Percent and are not listed. A listed jump is an adjusted close-to-close move of at least 80 percent with a previous close of at least $5. The paper fills use the open, so the result is a price return. The passive books use the same opens.",
  };
}

function fourTradeAccount() {
  const report = JSON.parse(readFileSync(new URL("../lib/trading/simulation-breadth.json", import.meta.url), "utf8"));
  const book = report.books.find(row => row.id === "equity-momentum-h60-k5");
  const trades = [...(book?.trades || [])].sort((a, b) => b.pnl - a.pnl);
  const largest = trades.slice(0, 4);
  const removed = largest.reduce((sum, trade) => sum + trade.pnl, 0);
  return {
    source: "Published trades in simulation-breadth.json. Subtracting their profit does not rebuild the later position sizes.",
    publishedNet: book?.windows?.full?.net ?? null,
    publishedEnding: book?.windows?.full?.ending ?? null,
    largest,
    removedProfit: money(removed),
    endingAfterSubtraction: money((book?.windows?.full?.ending || CASH) - removed),
    netAfterSubtraction: money((book?.windows?.full?.net || 0) - removed),
    shareOfPublishedNet: book?.windows?.full?.net ? ratio(removed / book.windows.full.net) : null,
  };
}

function runBook(prepared, spec, testStart, rates, perYear, spyMonths, spyPath) {
  const result = simulate(prepared, spec, testStart, prepared.panel.T, { cash: CASH, recordTrades: true });
  const summary = summarize(result, result.markTimes, rates, perYear, spyMonths, spyPath);
  const ranked = [...(result.tradeLog || [])].sort((a, b) => b.pnl - a.pnl);
  summary.largestWins = ranked.slice(0, 5).map(trade => ({
    symbol: trade.symbol,
    entry: trade.entry ? day(trade.entry) : "",
    exit: trade.exit ? day(trade.exit) : "",
    pnl: money(trade.pnl),
  }));
  summary.largestLosses = ranked.slice(-3).reverse().map(trade => ({
    symbol: trade.symbol,
    entry: trade.entry ? day(trade.entry) : "",
    exit: trade.exit ? day(trade.exit) : "",
    pnl: money(trade.pnl),
  }));
  summary.blockedNamesTraded = (result.tradeLog || []).filter(trade => FOUR.includes(trade.symbol)).map(trade => trade.symbol);
  return { result, summary };
}

function pendingTargets(prepared, spec) {
  const signal = prepared.panel.T - 1;
  const ids = selectIds(prepared, spec, signal, { requireNextOpen: false });
  const gross = Math.min(1, Math.max(0, Number(spec.gross) || 0));
  const topK = Math.max(1, spec.topK | 0);
  return ids.map(id => ({
    symbol: prepared.panel.symbols[id],
    targetWeight: ratio(gross / topK),
  }));
}

function forwardBook(id, label, prepared, spec, lastBar) {
  return {
    id,
    label,
    spec,
    startingCash: CASH,
    cash: CASH,
    equity: CASH,
    positions: [],
    pendingSignalDate: day(prepared.panel.time[lastBar]),
    pendingTargets: pendingTargets(prepared, spec),
    trades: [],
    costs: 0,
    realizedPnl: 0,
    weeks: [{ week: weekKey(prepared.panel.time[lastBar]), pnl: 0, costs: 0, note: "No session after the historical test has closed." }],
    months: [{ month: monthKey(prepared.panel.time[lastBar]), pnl: 0, costs: 0, partial: true }],
  };
}

function main() {
  const raw = JSON.parse(readFileSync(`${CACHE}/panel.json`, "utf8"));
  const universe = audit(raw);
  const equityPanel = buildPanel(raw.equity, { assetClass: "equity" });
  const equity = precompute(equityPanel);
  equity.rates = raw.rates || [];
  const etfRows = raw.equity.filter(row => row.asset === "etf" || row.asset === "commodity");
  const etfPanel = buildPanel(etfRows, { assetClass: "equity" });
  const etf = precompute(etfPanel);
  etf.rates = raw.rates || [];
  const perYear = (() => {
    const time = equityPanel.time;
    const years = (time[time.length - 1] - time[0]) / (365.25 * DAY);
    return Math.max(1, Math.round((time.length - 1) / Math.max(years, 1 / 365)));
  })();
  const testStart = Math.max(0, indexAt(equityPanel, CUT) - 1);
  const etfStart = Math.max(0, indexAt(etfPanel, CUT) - 1);
  const spyId = equityPanel.symbols.indexOf("SPY");
  const spy = passiveHold(equityPanel, [spyId], testStart, equityPanel.T, CASH);
  const spyTimes = [];
  for (let t = Math.max(testStart + 1, 1); t < equityPanel.T; t += 1) spyTimes.push(equityPanel.time[t]);
  const spyMonths = new Map(periodRows(spy.curve, spyTimes, monthKey).map(row => [row.period, row.returnPct]));
  const spyWeeks = periodRows(spy.curve, spyTimes, weekKey);
  const spyPath = drawdownPath(spy.curve, spyTimes);
  const ids = [];
  for (let i = 0; i < equityPanel.n; i += 1) if (equityPanel.open[i][Math.min(indexAt(equityPanel, CUT), equityPanel.T - 1)] > 0) ids.push(i);
  const equal = passiveHold(equityPanel, ids, testStart, equityPanel.T, CASH);
  const etfIds = etfPanel.symbols.map((_, index) => index).filter(id => etfPanel.open[id][Math.min(indexAt(etfPanel, CUT), etfPanel.T - 1)] > 0);
  const etfEqual = passiveHold(etfPanel, etfIds, etfStart, etfPanel.T, CASH);
  const etfSpyId = etfPanel.symbols.indexOf("SPY");
  const etfSpy = passiveHold(etfPanel, [etfSpyId], etfStart, etfPanel.T, CASH);

  const books = [
    ["large-cap-momentum", "equity", LARGE, [
      ["frozen", LARGE],
      ["without-four-winners", { ...LARGE, blockSymbols: FOUR }],
      ["ten-names", { ...LARGE, topK: 10 }],
      ["twenty-names", { ...LARGE, topK: 20 }],
      ["cap-10pct", { ...LARGE, maxNameWeight: 0.1 }],
      ["cap-5pct", { ...LARGE, maxNameWeight: 0.05 }],
      ["inverse-vol", { ...LARGE, weighting: "inverse_vol" }],
      ["twenty-names-inverse-vol", { ...LARGE, topK: 20, weighting: "inverse_vol" }],
      ["brake-10", { ...LARGE, drawdownBrake: 0.1 }],
      ["brake-15", { ...LARGE, drawdownBrake: 0.15 }],
      ["brake-20", { ...LARGE, drawdownBrake: 0.2 }],
    ]],
    ["luna-original", "equity", LUNA, [
      ["frozen", LUNA],
      ["forty-names", { ...LUNA, topK: 40 }],
      ["cap-10pct", { ...LUNA, maxNameWeight: 0.1 }],
      ["cap-5pct", { ...LUNA, maxNameWeight: 0.05 }],
      ["inverse-vol", { ...LUNA, weighting: "inverse_vol" }],
      ["brake-10", { ...LUNA, drawdownBrake: 0.1 }],
      ["brake-15", { ...LUNA, drawdownBrake: 0.15 }],
      ["brake-20", { ...LUNA, drawdownBrake: 0.2 }],
    ]],
    ["astra-original", "equity", ASTRA, [
      ["frozen", ASTRA],
      ["forty-names", { ...ASTRA, topK: 40 }],
      ["cap-10pct", { ...ASTRA, maxNameWeight: 0.1 }],
      ["cap-5pct", { ...ASTRA, maxNameWeight: 0.05 }],
      ["inverse-vol", { ...ASTRA, weighting: "inverse_vol" }],
      ["brake-10", { ...ASTRA, drawdownBrake: 0.1 }],
      ["brake-15", { ...ASTRA, drawdownBrake: 0.15 }],
      ["brake-20", { ...ASTRA, drawdownBrake: 0.2 }],
    ]],
    ["etf-momentum", "etf", ETF, [
      ["frozen", ETF],
      ["six-names", { ...ETF, topK: 6 }],
      ["ten-names", { ...ETF, topK: 10 }],
      ["cap-10pct", { ...ETF, maxNameWeight: 0.1 }],
      ["cap-5pct", { ...ETF, maxNameWeight: 0.05 }],
      ["inverse-vol", { ...ETF, weighting: "inverse_vol" }],
      ["brake-10", { ...ETF, drawdownBrake: 0.1 }],
      ["brake-15", { ...ETF, drawdownBrake: 0.15 }],
      ["brake-20", { ...ETF, drawdownBrake: 0.2 }],
    ]],
  ];

  const scored = [];
  for (const [id, market, frozen, jobs] of books) {
    const prepared = market === "etf" ? etf : equity;
    const start = market === "etf" ? etfStart : testStart;
    const variants = [];
    let frozenSummary = null;
    for (const [name, spec] of jobs) {
      const ran = runBook(prepared, spec, start, prepared.rates, perYear, spyMonths, spyPath);
      const summary = ran.summary;
      console.log(`${id} ${name} net ${summary.net} dd ${summary.maxDrawdown} costs ${summary.costs}`);
      variants.push({
        name,
        spec,
        ...publicSummary(summary),
        weeks: name === "frozen" ? summary.weeksDetail : undefined,
        months: summary.monthsDetail,
      });
      if (name === "frozen") frozenSummary = summary;
    }
    scored.push({ id, market, frozenSpec: frozen, variants, frozenWeeks: frozenSummary.weeksDetail });
  }

  const lastBar = equityPanel.T - 1;
  const etfLast = etfPanel.T - 1;
  const openedAt = new Date().toISOString();
  const forward = {
    realMoney: false,
    leverage: false,
    ordersPlaced: 0,
    autoReload: "left_disabled",
    aiSpendCents: 0,
    startedAt: openedAt,
    scoredThrough: day(equityPanel.time[lastBar]),
    horizonDays: 90,
    horizonThrough: day(equityPanel.time[lastBar] + 90 * DAY),
    status: "waiting_for_session_after_test",
    note: "Four independent paper books opened at $10,000. Targets are the frozen rules' latest close. Nothing is filled until a daily bar after the historical test. Past test profits are not carried forward.",
    books: [
      forwardBook("large-cap-momentum", "120-day large-cap momentum, five names, 60-day hold", equity, LARGE, lastBar),
      forwardBook("luna-original", "Luna's original relative-strength rule", equity, LUNA, lastBar),
      forwardBook("astra-original", "Astra's original 120-day momentum rule", equity, ASTRA, lastBar),
      forwardBook("etf-momentum", "120-day ETF momentum, three names, 60-day hold", etf, ETF, etfLast),
    ],
  };

  const report = {
    generatedAt: openedAt,
    realMoney: false,
    leverage: false,
    ordersPlaced: 0,
    autoReload: "left_disabled",
    aiSpendCents: 0,
    startingCash: CASH,
    trainCut: "2024-01-01",
    testThrough: day(equityPanel.time[lastBar]),
    purpose: "Diagnostics of frozen rules. No variant is promoted because it looked better on the already examined test.",
    preserved: ["apps/jarvis/lib/trading/simulation-breadth.json", "apps/jarvis/lib/trading/simulation-results.json", "apps/jarvis/lib/trading/simulation-ai-compare.json"],
    benchmarks: {
      spy: { ending: money(spy.ending), net: money(spy.net), maxDrawdown: spyPath.maxDrawdown, peak: spyPath.peak, trough: spyPath.trough },
      equalWeightEquity: { ending: money(equal.ending), net: money(equal.net) },
      equalWeightEtf: { ending: money(etfEqual.ending), net: money(etfEqual.net) },
      etfSpy: { ending: money(etfSpy.ending), net: money(etfSpy.net) },
      spyMonths: [...spyMonths.entries()].map(([month, returnPct]) => ({ month, returnPct })),
      spyPositiveWeeks: spyWeeks.filter(row => row.returnPct > 0).length,
      spyWeeks: spyWeeks.length,
    },
    fourTradeRemoval: fourTradeAccount(),
    universeAudit: universe,
    books: scored.map(book => ({
      id: book.id,
      market: book.market,
      frozenSpec: book.frozenSpec,
      variants: book.variants,
    })),
    limitations: [
      "The 2024-01-01 through 2026-12-02 window was already used. These runs describe the frozen rules. They do not choose a replacement.",
      "Subtracting the four winning trades leaves their effect on later position size in place. The blocked rerun removes the names and lets the same rule buy the next names.",
      "A drawdown brake flattens after the breach is visible and then stays in cash. The breach bar can move farther than the target.",
      "Current index membership, missing Yahoo history, and reused tickers still bias the panel. The audit lists what was measured.",
      "Forward books have no filled trade yet. Weekly and monthly forward profit is zero until a later session closes.",
    ],
  };
  writeFileSync(new URL("../lib/trading/simulation-consistency.json", import.meta.url), JSON.stringify(report));
  writeFileSync(new URL("../lib/trading/forward-breadth.json", import.meta.url), JSON.stringify(forward, null, 2));
  console.log(`wrote consistency report and forward ledger at ${openedAt}`);
}

main();
