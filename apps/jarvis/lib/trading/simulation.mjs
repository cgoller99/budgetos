import { STRATEGY_IDS } from "./constants.mjs";
import { sma, rsi, atr } from "./indicators.mjs";
import { runBacktest, passiveBuyHold } from "./backtest.mjs";

/** Rolling train and test lengths for the daily walk-forward. Rules stay fixed. */
export const TRAIN_BARS = 252;
export const TEST_BARS = 126;
export const PURGE_BARS = 5;
export const MIN_SELECT_TRADES = 8;
export const CONFIRM_BARS = 63;
export const CONFIRM_PURGE = 5;
export const CONFIRM_MIN_TRADES = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const COSTS = {
  crypto: { fee: 10, sell: 10, slip: 5, spread: 4 },
  "us-equity": { fee: 1, sell: 1.278, slip: 2, spread: 2 },
};

export function closedBars(bars, now = Date.now()) {
  if (!Array.isArray(bars)) return [];
  return bars.filter(bar => {
    if (!(bar?.close > 0) || !(bar?.open > 0)) return false;
    if (!Number.isFinite(bar.closeTime)) return true;
    return bar.closeTime <= now - 1000;
  });
}

function costsFor(costModel) {
  return COSTS[costModel] || COSTS.crypto;
}

function summarizeClosed(closed, startingCash) {
  const trades = closed || [];
  const wins = trades.filter(trade => trade.pnl > 0);
  const losses = trades.filter(trade => trade.pnl <= 0);
  const grossWin = wins.reduce((sum, trade) => sum + trade.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.pnl, 0));
  const net = trades.reduce((sum, trade) => sum + trade.pnl, 0);
  return {
    ok: true,
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: trades.length ? wins.length / trades.length : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? null : 0),
    netPnl: net,
    finalEquity: startingCash + net,
    closed: trades,
  };
}

/**
 * Simulated short. Signal on the closed bar, fill on the next open.
 * Collateral equals notional. Quantity cannot exceed cash. No leverage.
 * Borrow is charged per bar held.
 */
export function runShortBacktest({
  bars,
  startingCash = 1000,
  costModel = "crypto",
  borrowBpsPerBar = 3,
  riskFraction = 0.005,
} = {}) {
  if (!Array.isArray(bars) || bars.length < 80) {
    return { ok: false, error: "Need at least 80 bars.", trades: 0, closed: [], netPnl: 0, profitFactor: 0 };
  }
  const model = costsFor(costModel);
  let cash = startingCash;
  let pos = null;
  const closed = [];

  const flatten = (bar, mid) => {
    const cover = mid * (1 + (model.spread / 2 + model.slip) / 10_000);
    const exitFee = pos.qty * cover * (model.sell / 10_000);
    const borrow = pos.notional * (borrowBpsPerBar / 10_000) * pos.barsHeld;
    const pnl = (pos.entry - cover) * pos.qty - pos.entryFee - exitFee - borrow;
    cash += pos.notional + pnl + pos.entryFee;
    closed.push({
      symbol: pos.symbol,
      side: "short",
      strategyId: "simulated_short",
      qty: pos.qty,
      entryPrice: pos.entry,
      exitPrice: cover,
      pnl,
      feesPaid: pos.entryFee + exitFee + borrow,
      borrow,
      openedAt: new Date(pos.openedAt).toISOString(),
      barTime: pos.openedAt,
      closedAt: new Date(bar.openTime).toISOString(),
      paper: true,
    });
    pos = null;
  };

  for (let i = 60; i < bars.length - 1; i += 1) {
    const hist = bars.slice(0, i + 1);
    const closes = hist.map(bar => bar.close);
    const sma50 = sma(closes, 50);
    const sma20 = sma(closes, 20);
    const rsi14 = rsi(closes, 14);
    const atr14 = atr(hist, 14);
    const next = bars[i + 1];
    if (pos) {
      pos.barsHeld += 1;
      const stopHit = next.open >= pos.stop;
      const trendDone = sma20 != null && next.open > sma20;
      if (stopHit || trendDone || i === bars.length - 2) flatten(next, next.open);
    }
    if (!pos && sma50 != null && rsi14 != null && atr14 > 0 && hist.at(-1).close < sma50 && rsi14 < 45) {
      const mid = next.open;
      const entry = mid * (1 - (model.spread / 2 + model.slip) / 10_000);
      const stopDistance = atr14 * 2;
      if (!(entry > 0) || !(stopDistance > 0) || !(cash > 0)) continue;
      let notional = ((cash * riskFraction) / stopDistance) * entry;
      const cap = cash * 0.98;
      if (notional > cap) notional = cap;
      if (!(notional >= 10)) continue;
      const qty = notional / entry;
      const entryFee = notional * (model.fee / 10_000);
      if (notional + entryFee > cash) continue;
      cash -= notional + entryFee;
      pos = {
        symbol: next.symbol,
        qty,
        entry,
        notional,
        entryFee,
        stop: entry + stopDistance,
        barsHeld: 0,
        openedAt: next.openTime,
      };
    }
  }
  if (pos) flatten(bars.at(-1), bars.at(-1).close);
  const summary = summarizeClosed(closed, startingCash);
  return { ...summary, endingCash: cash };
}

const REGIME_ALLOWED = {
  bull: new Set(["trend_following", "momentum", "breakout", "trend_pullback", "volume_impulse", "volatility_breakout"]),
  bear: new Set(["mean_reversion", "simulated_short"]),
  sideways: new Set(["mean_reversion"]),
};

export function trainRegime(bars) {
  const slice = Array.isArray(bars) ? bars.slice(-60) : [];
  if (slice.length < 60 || !(slice[0].close > 0)) return "unknown";
  const change = slice.at(-1).close / slice[0].close - 1;
  if (change >= 0.1) return "bull";
  if (change <= -0.1) return "bear";
  return "sideways";
}

export function selectStrategy(bars, {
  startingCash = 1000,
  costModel = "crypto",
  borrowBpsPerBar = 3,
  allowShort = true,
  riskFraction = 0.005,
  costMultiple = 0,
  regimeGate = false,
} = {}) {
  if (!Array.isArray(bars) || bars.length < 80) return null;
  const candidates = [];
  for (const strategyId of STRATEGY_IDS) {
    const result = runBacktest({ bars, strategyFilter: strategyId, startingCash, costModel, riskFraction });
    if (!result.ok) continue;
    const fees = (result.closed || []).reduce((sum, trade) => sum + (trade.feesPaid || 0), 0);
    if (result.trades < MIN_SELECT_TRADES || !(result.netPnl > 0) || !(result.profitFactor > 1)) continue;
    if (costMultiple > 0 && !(result.netPnl > costMultiple * fees)) continue;
    candidates.push({
      strategyId,
      kind: "long",
      trades: result.trades,
      profitFactor: result.profitFactor,
      netPnl: result.netPnl,
      fees,
    });
  }
  if (allowShort) {
    const short = runShortBacktest({ bars, startingCash, costModel, borrowBpsPerBar, riskFraction });
    const fees = (short.closed || []).reduce((sum, trade) => sum + (trade.feesPaid || 0), 0);
    if (short.ok && short.trades >= MIN_SELECT_TRADES && short.netPnl > 0 && short.profitFactor > 1 && !(costMultiple > 0 && !(short.netPnl > costMultiple * fees))) {
      candidates.push({
        strategyId: "simulated_short",
        kind: "short",
        trades: short.trades,
        profitFactor: short.profitFactor,
        netPnl: short.netPnl,
        fees,
      });
    }
  }
  const regime = regimeGate ? trainRegime(bars) : null;
  const allowed = regime ? REGIME_ALLOWED[regime] : null;
  const pool = allowed ? candidates.filter(item => allowed.has(item.strategyId)) : candidates;
  let best = null;
  for (const item of pool) {
    if (!best || item.profitFactor > best.profitFactor) best = item;
  }
  return best ? { ...best, regime } : null;
}

/**
 * Same gates as selectStrategy, then a confirmation slice taken from the end of the
 * training window only. A strategy that already lost on that slice stays in cash.
 * The untouched test window is not read.
 */
export function selectConfirmedStrategy(bars, options = {}) {
  const history = closedBars(bars);
  const confirmStart = history.length - CONFIRM_BARS;
  const fitEnd = confirmStart - CONFIRM_PURGE;
  if (confirmStart < 80 || fitEnd < 80) return null;
  const selection = selectStrategy(history.slice(0, fitEnd), options);
  if (!selection) return null;
  const fromTime = history[confirmStart].openTime;
  const scored = scoreSelection(history.slice(Math.max(0, confirmStart - 70)), selection, {
    ...options,
    fromTime,
  });
  const net = scored.reduce((sum, trade) => sum + trade.pnl, 0);
  if (scored.length >= CONFIRM_MIN_TRADES && net < 0) return null;
  return {
    ...selection,
    confirmed: true,
    confirmationTrades: scored.length,
    confirmationNet: net,
  };
}

export function scoreSelection(bars, selection, {
  startingCash = 1000,
  costModel = "crypto",
  borrowBpsPerBar = 3,
  riskFraction = 0.005,
  fromTime,
} = {}) {
  if (!selection || !Array.isArray(bars) || bars.length < 80) return [];
  const result = selection.kind === "short"
    ? runShortBacktest({ bars, startingCash, costModel, borrowBpsPerBar, riskFraction })
    : runBacktest({
      bars,
      strategyFilter: selection.strategyId,
      startingCash,
      costModel,
      riskFraction,
    });
  const closed = result.closed || [];
  return closed.filter(trade => {
    const opened = Number.isFinite(trade.barTime) ? trade.barTime : Date.parse(trade.openedAt);
    return Number.isFinite(fromTime) && opened >= fromTime;
  }).map(trade => ({
    ...trade,
    side: trade.side || "long",
    strategyId: trade.strategyId || selection.strategyId,
  }));
}

export function reviewChoices(review) {
  if (review === "long_only") return { allowShort: false };
  if (review === "cost_filter") return { costMultiple: 2 };
  if (review === "regime") return { regimeGate: true };
  if (review === "size_quarter") return { riskFraction: 0.0025 };
  if (review === "size_double") return { riskFraction: 0.01 };
  return {};
}

/**
 * Walk-forward. Each fold chooses a strategy from the previous 252 closed bars only,
 * skips PURGE_BARS, then scores the next test window. Later prices cannot change the choice.
 */
export function walkSymbol(bars, {
  startingCash = 1000,
  costModel = "crypto",
  borrowBpsPerBar = 3,
  trainBars = TRAIN_BARS,
  testBars = TEST_BARS,
  purgeBars = PURGE_BARS,
  review = "baseline",
} = {}) {
  const history = closedBars(bars);
  if (history.length < trainBars + 20) {
    return {
      ok: false,
      error: `Need at least ${trainBars + 20} closed bars. Received ${history.length}.`,
      trades: [],
      folds: [],
    };
  }
  const trades = [];
  const folds = [];
  let cursor = trainBars;
  while (cursor + 15 < history.length) {
    const testEnd = Math.min(history.length, cursor + testBars);
    const trainEnd = Math.max(80, cursor - purgeBars);
    const trainStart = Math.max(0, trainEnd - trainBars);
    const train = history.slice(trainStart, trainEnd);
    const fromTime = history[cursor].openTime;
    const choice = reviewChoices(review);
    const selection = (review === "confirm" ? selectConfirmedStrategy : selectStrategy)(train, {
      startingCash,
      costModel,
      borrowBpsPerBar,
      ...choice,
    });
    const testSlice = history.slice(Math.max(0, cursor - 70), testEnd);
    const scored = scoreSelection(testSlice, selection, {
      startingCash,
      costModel,
      borrowBpsPerBar,
      riskFraction: choice.riskFraction,
      fromTime,
    });
    const net = scored.reduce((sum, trade) => sum + trade.pnl, 0);
    folds.push({
      from: fromTime,
      to: history[testEnd - 1].openTime,
      strategyId: selection?.strategyId || null,
      kind: selection?.kind || "cash",
      trainTrades: selection?.trades || 0,
      trainProfitFactor: selection?.profitFactor ?? null,
      testTrades: scored.length,
      testNet: net,
    });
    trades.push(...scored);
    cursor = testEnd;
  }
  return {
    ok: true,
    trades,
    folds,
    from: history[0].openTime,
    to: history.at(-1).openTime,
    bars: history.length,
  };
}

/** One holdout: train on the prefix, score only trades opened at or after the cut. */
export function holdout(bars, {
  trainBars,
  startingCash = 1000,
  costModel = "crypto",
  borrowBpsPerBar = 3,
  review = "baseline",
} = {}) {
  const history = closedBars(bars);
  if (!Number.isFinite(trainBars) || history.length < trainBars + 20) {
    return { ok: false, error: "Holdout history is too short.", trades: [], selection: null };
  }
  const train = history.slice(0, trainBars);
  const fromTime = history[trainBars].openTime;
  const choose = review === "confirm" ? selectConfirmedStrategy : selectStrategy;
  const selection = choose(train, { startingCash, costModel, borrowBpsPerBar });
  const testSlice = history.slice(Math.max(0, trainBars - 70));
  const trades = scoreSelection(testSlice, selection, {
    startingCash,
    costModel,
    borrowBpsPerBar,
    fromTime,
  });
  return {
    ok: true,
    selection,
    trades,
    from: fromTime,
    to: history.at(-1).openTime,
    bars: history.length,
  };
}

export function scaleTrades(trades, factor) {
  const multiplier = Number(factor);
  if (!Array.isArray(trades) || !Number.isFinite(multiplier) || multiplier === 1) return trades || [];
  return trades.map(trade => ({
    ...trade,
    pnl: trade.pnl * multiplier,
    feesPaid: (trade.feesPaid || 0) * multiplier,
    qty: (trade.qty || 0) * multiplier,
    liquidityCharge: (trade.liquidityCharge || 0) * multiplier,
  }));
}

/** Extra round-trip charge for names whose displayed spread is not a realistic fill. */
export function applyLiquidityCharge(trades, bpsRoundTrip = 50) {
  return (trades || []).map(trade => {
    const notional = Math.abs((trade.qty || 0) * (trade.entryPrice || 0));
    const charge = notional * (bpsRoundTrip / 10_000);
    return {
      ...trade,
      pnl: trade.pnl - charge,
      feesPaid: (trade.feesPaid || 0) + charge,
      liquidityCharge: charge,
    };
  });
}

export function tradesAfter(trades, fromTime) {
  if (!Number.isFinite(fromTime)) return trades || [];
  return (trades || []).filter(trade => {
    const opened = Number.isFinite(trade.barTime) ? trade.barTime : Date.parse(trade.openedAt);
    return opened >= fromTime;
  });
}

function tradeBrief(trade) {
  return {
    symbol: trade.symbol,
    side: trade.side || "long",
    strategyId: trade.strategyId,
    pnl: trade.pnl,
    openedAt: trade.openedAt,
    closedAt: trade.closedAt,
    reason: String(trade.reason || trade.strategyId || "").slice(0, 160),
  };
}

export function metricsFromTrades(trades, startingCash, {
  from = null,
  to = null,
  periodsPerYear = 252,
  barEquity = null,
} = {}) {
  const rows = Array.isArray(trades) ? trades : [];
  const wins = rows.filter(trade => trade.pnl > 0);
  const losses = rows.filter(trade => trade.pnl <= 0);
  const grossProfit = wins.reduce((sum, trade) => sum + trade.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.pnl, 0));
  const net = rows.reduce((sum, trade) => sum + trade.pnl, 0);
  const costs = rows.reduce((sum, trade) => sum + (trade.feesPaid || 0), 0);
  let equity = startingCash;
  let peak = startingCash;
  let maxDrawdown = 0;
  for (const trade of rows) {
    equity += trade.pnl;
    peak = Math.max(peak, equity);
    if (peak > 0) maxDrawdown = Math.max(maxDrawdown, (peak - equity) / peak);
  }
  const byStrategy = new Map();
  for (const trade of rows) {
    byStrategy.set(trade.strategyId, (byStrategy.get(trade.strategyId) || 0) + trade.pnl);
  }
  let bestStrategy = null;
  let worstStrategy = null;
  for (const [id, pnl] of byStrategy) {
    if (!bestStrategy || pnl > bestStrategy.pnl) bestStrategy = { id, pnl };
    if (!worstStrategy || pnl < worstStrategy.pnl) worstStrategy = { id, pnl };
  }
  const longRows = rows.filter(trade => trade.side !== "short");
  const shortRows = rows.filter(trade => trade.side === "short");
  let sharpe = null;
  let sortino = null;
  let sharpeNote = "Not reported. Fewer than 30 trades or 60 equity points.";
  if (Array.isArray(barEquity) && barEquity.length >= 60 && rows.length >= 30) {
    const returns = [];
    for (let i = 1; i < barEquity.length; i += 1) {
      const previous = barEquity[i - 1];
      if (previous > 0) returns.push(barEquity[i] / previous - 1);
    }
    if (returns.length >= 60) {
      const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
      const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1);
      const deviation = Math.sqrt(variance);
      if (deviation > 0) sharpe = (mean / deviation) * Math.sqrt(periodsPerYear);
      const downside = returns.filter(value => value < 0);
      if (downside.length >= 5) {
        const downsideDeviation = Math.sqrt(downside.reduce((sum, value) => sum + value * value, 0) / returns.length);
        if (downsideDeviation > 0) sortino = (mean / downsideDeviation) * Math.sqrt(periodsPerYear);
      }
      sharpeNote = sharpe == null
        ? "Not reported. Equity changes had no dispersion."
        : "Annualized from daily equity after each dated trade. Provisional, not a forecast.";
    }
  }
  return {
    kind: "historical_simulation",
    starting: startingCash,
    ending: startingCash + net,
    grossProfit,
    grossLoss,
    net,
    returnPct: startingCash > 0 ? net / startingCash : 0,
    trades: rows.length,
    wins: wins.length,
    losses: losses.length,
    winRate: rows.length ? wins.length / rows.length : 0,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? null : 0),
    maxDrawdown,
    sharpe,
    sortino,
    sharpeNote,
    costs,
    avgWin: wins.length ? grossProfit / wins.length : 0,
    avgLoss: losses.length ? -(grossLoss / losses.length) : 0,
    best: rows.length ? Math.max(...rows.map(trade => trade.pnl)) : null,
    worst: rows.length ? Math.min(...rows.map(trade => trade.pnl)) : null,
    bestTrade: rows.length ? tradeBrief(rows.reduce((best, trade) => trade.pnl > best.pnl ? trade : best)) : null,
    worstTrade: rows.length ? tradeBrief(rows.reduce((worst, trade) => trade.pnl < worst.pnl ? trade : worst)) : null,
    recentTrades: [...rows].sort((a, b) => (a.barTime || 0) - (b.barTime || 0)).slice(-12).map(tradeBrief),
    bestStrategy,
    worstStrategy,
    longNet: longRows.reduce((sum, trade) => sum + trade.pnl, 0),
    shortNet: shortRows.reduce((sum, trade) => sum + trade.pnl, 0),
    longTrades: longRows.length,
    shortTrades: shortRows.length,
    from,
    to,
  };
}

export function dailyEquityPath(trades, startingCash, from, to) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return [];
  const ordered = [...(trades || [])].sort((a, b) => (a.barTime || 0) - (b.barTime || 0));
  const points = [];
  let equity = startingCash;
  let index = 0;
  for (let cursor = from; cursor <= to; cursor += DAY_MS) {
    while (index < ordered.length && (ordered[index].barTime || 0) <= cursor) {
      equity += ordered[index].pnl;
      index += 1;
    }
    points.push(equity);
  }
  return points;
}

export function passiveWindow(bars, fromTime, startingCash, costModel = "crypto", dividends = []) {
  const slice = (bars || []).filter(bar => bar.openTime >= fromTime);
  const held = passiveBuyHold(slice, { startingCash, costModel });
  if (!held.ok) return held;
  const endKey = new Date(slice.at(-1).openTime).toISOString().slice(0, 10);
  const startKey = new Date(slice[0].openTime).toISOString().slice(0, 10);
  const listed = (dividends || []).filter(item => item.exDate >= startKey && item.exDate <= endKey);
  const dividendCash = listed.reduce((sum, item) => sum + item.amount, 0) * (startingCash / slice[0].open);
  return {
    ...held,
    endEquity: held.endEquity + dividendCash,
    return: (held.endEquity + dividendCash) / startingCash - 1,
    dividendCash,
    dividendCount: listed.length,
  };
}

export function classifyRegimes(indexBars, trades) {
  const history = closedBars(indexBars);
  const out = [];
  for (let i = 0; i + 60 < history.length; i += 60) {
    const start = history[i];
    const end = history[i + 60];
    if (!(start.close > 0) || !(end.close > 0)) continue;
    const marketReturn = end.close / start.close - 1;
    let label = "sideways";
    if (marketReturn <= -0.25) label = "crash";
    else if (marketReturn >= 0.25) label = "rally";
    else if (marketReturn >= 0.10) label = "bull";
    else if (marketReturn <= -0.10) label = "bear";
    else if (marketReturn > 0.03) label = "rising";
    else if (marketReturn < -0.03) label = "falling";
    const slice = (trades || []).filter(trade => trade.barTime >= start.openTime && trade.barTime < end.openTime);
    out.push({
      label,
      from: start.openTime,
      to: end.openTime,
      marketReturn,
      trades: slice.length,
      net: slice.reduce((sum, trade) => sum + trade.pnl, 0),
    });
  }
  return out;
}

export function windowMetrics(trades, startingCash, fromTime, toTime, periodsPerYear = 252) {
  const rows = tradesAfter(trades, fromTime).filter(trade => !Number.isFinite(toTime) || (trade.barTime || 0) <= toTime);
  const path = dailyEquityPath(rows, startingCash, fromTime, toTime || fromTime);
  return metricsFromTrades(rows, startingCash, {
    from: fromTime,
    to: toTime,
    periodsPerYear,
    barEquity: path,
  });
}
