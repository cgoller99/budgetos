import { emptyPortfolio, openLong, closePosition, markPositions } from "./broker.mjs";
import { evaluateStrategies, exitSignal } from "./strategies.mjs";
import { STRATEGY_IDS } from "./constants.mjs";
import { equity } from "./risk.mjs";

/**
 * Chronological backtest with next-bar open execution (no look-ahead on fills).
 * Signal on bar i close → fill at bar i+1 open.
 */
export function runBacktest({
  bars,
  strategyFilter = null,
  startingCash = 1000,
  now = new Date(),
  costModel = "crypto",
  book = "crypto",
  riskFraction,
} = {}) {
  if (!Array.isArray(bars) || bars.length < 80) {
    return { ok: false, error: "Need at least 80 bars.", trades: [], equityCurve: [] };
  }
  const portfolio = emptyPortfolio(now, { cash: startingCash, costModel, book });
  portfolio.cash = startingCash;
  portfolio.startingCash = startingCash;
  portfolio.peakEquity = startingCash;
  const equityCurve = [];
  const pending = []; // signals to fill on next open

  for (let i = 60; i < bars.length; i += 1) {
    const bar = bars[i];
    const hist = bars.slice(0, i + 1);

    // Fill pending from previous signal at this open
    while (pending.length) {
      const signal = pending.shift();
      if (strategyFilter && signal.strategyId !== strategyFilter) continue;
      openLong(portfolio, {
        symbol: bar.symbol,
        mid: bar.open,
        stopDistance: signal.stopDistance,
        strategyId: signal.strategyId,
        reason: signal.reason,
        at: new Date(bar.openTime),
        barTime: bar.openTime,
        riskFraction,
      });
    }

    markPositions(portfolio, { [bar.symbol]: bar.close });

    // Exits on this close → fill at this close (conservative for stops) / next open for soft exits
    for (const pos of [...portfolio.positions]) {
      if (pos.symbol !== bar.symbol) continue;
      const exit = exitSignal(pos, hist);
      if (!exit) continue;
      closePosition(portfolio, {
        positionId: pos.id,
        mid: exit.force ? Math.min(bar.close, pos.stop || bar.close) : bar.close,
        reason: exit.reason,
        at: new Date(bar.closeTime || bar.openTime),
      });
    }

    // New signals from this close → pending next open
    if (!portfolio.positions.some(pos => pos.symbol === bar.symbol)) {
      const signals = evaluateStrategies(hist)
        .filter(signal => !strategyFilter || signal.strategyId === strategyFilter)
        .sort((a, b) => b.strength - a.strength);
      if (signals[0] && i < bars.length - 1) pending.push(signals[0]);
    }

    equityCurve.push({ t: bar.closeTime || bar.openTime, equity: equity(portfolio) });
  }

  // Flatten remaining at last close
  const last = bars.at(-1);
  for (const pos of [...portfolio.positions]) {
    closePosition(portfolio, {
      positionId: pos.id,
      mid: last.close,
      reason: "Backtest end flatten",
      at: new Date(last.closeTime || last.openTime),
    });
  }

  return summarize(portfolio, equityCurve, strategyFilter);
}

export function summarize(portfolio, equityCurve = [], strategyId = null) {
  const trades = (portfolio.closed || []).filter(trade => !strategyId || trade.strategyId === strategyId);
  const wins = trades.filter(trade => trade.pnl > 0);
  const losses = trades.filter(trade => trade.pnl <= 0);
  const grossWin = wins.reduce((sum, trade) => sum + trade.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.pnl, 0));
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0);
  const winRate = trades.length ? wins.length / trades.length : 0;
  const expectancy = trades.length ? trades.reduce((sum, trade) => sum + trade.pnl, 0) / trades.length : 0;
  const finalEquity = equityCurve.at(-1)?.equity ?? equity(portfolio);
  const start = portfolio.startingCash || 1000;
  let maxDd = 0;
  let peak = start;
  for (const point of equityCurve) {
    peak = Math.max(peak, point.equity);
    maxDd = Math.max(maxDd, peak > 0 ? (peak - point.equity) / peak : 0);
  }
  return {
    ok: true,
    strategyId: strategyId || "all",
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate,
    profitFactor: Number.isFinite(profitFactor) ? profitFactor : null,
    expectancy,
    netPnl: finalEquity - start,
    finalEquity,
    maxDrawdown: maxDd,
    equityCurve,
    closed: trades.slice(-2000),
    uncertainty: trades.length < 30
      ? "Too few trades for stable inference."
      : trades.length < 500
        ? "Sample below 500-trade research target; treat metrics as provisional."
        : "Sample meets 500-trade count target; still not a guarantee of live edge.",
  };
}

/**
 * Walk-forward OOS folds for fixed rules (no in-fold parameter search → lower overfit risk).
 * `purgeBars` skips overlap between adjacent folds to reduce leakage from serial dependence.
 */
export function walkForward({ bars, foldBars = 240, stepBars = 120, purgeBars = 12 } = {}) {
  if (!Array.isArray(bars) || bars.length < foldBars + 80) {
    return { ok: false, error: "Insufficient history for walk-forward.", folds: [] };
  }
  const folds = [];
  const stride = Math.max(1, stepBars + Math.max(0, purgeBars));
  for (let start = 0; start + foldBars <= bars.length; start += stride) {
    const slice = bars.slice(start, start + foldBars);
    const result = runBacktest({ bars: slice });
    folds.push({
      from: slice[0]?.openTime,
      to: slice.at(-1)?.openTime,
      trades: result.trades,
      winRate: result.winRate,
      profitFactor: result.profitFactor,
      netPnl: result.netPnl,
      maxDrawdown: result.maxDrawdown,
      uncertainty: result.uncertainty,
    });
  }
  const combinedTrades = folds.reduce((sum, fold) => sum + (fold.trades || 0), 0);
  const withPf = folds.filter(f => f.profitFactor != null);
  const avgPf = withPf.length ? withPf.reduce((sum, f) => sum + f.profitFactor, 0) / withPf.length : null;
  return {
    ok: true,
    folds,
    combinedTrades,
    avgProfitFactor: avgPf,
    purgeBars,
    note: "Fixed-rule strategies; chronological OOS folds with purge gaps; no reshuffle and no in-sample parameter fitting.",
  };
}

export function compareStrategies(bars) {
  const rankings = STRATEGY_IDS.map(strategyId => {
    const result = runBacktest({ bars, strategyFilter: strategyId });
    return {
      strategyId,
      trades: result.trades,
      winRate: result.winRate,
      profitFactor: result.profitFactor,
      expectancy: result.expectancy,
      netPnl: result.netPnl,
      maxDrawdown: result.maxDrawdown,
      uncertainty: result.uncertainty,
      disabled: shouldDisable(result),
    };
  }).sort((a, b) => (b.profitFactor || 0) - (a.profitFactor || 0));
  return { rankings, generatedAt: new Date().toISOString() };
}

/** Full-cash buy and hold, charged the book's entry and exit costs. Used only as a benchmark. */
export function passiveBuyHold(bars, { startingCash = 1000, costModel = "crypto" } = {}) {
  if (!Array.isArray(bars) || bars.length < 2 || !(bars[0].open > 0) || !(bars.at(-1).close > 0)) {
    return { ok: false, error: "Benchmark needs a start and an end price." };
  }
  const model = costModel === "us-equity"
    ? { fee: 1, sell: 1.278, slip: 2, spread: 2 }
    : { fee: 10, sell: 10, slip: 5, spread: 4 };
  const entry = bars[0].open * (1 + (model.spread / 2 + model.slip + model.fee) / 10_000);
  const exit = bars.at(-1).close * (1 - (model.spread / 2 + model.slip + model.sell) / 10_000);
  const endEquity = (startingCash / entry) * exit;
  return {
    ok: true,
    symbol: bars[0].symbol,
    start: startingCash,
    endEquity,
    return: endEquity / startingCash - 1,
    bars: bars.length,
    from: bars[0].sessionDate || bars[0].openTime,
    to: bars.at(-1).sessionDate || bars.at(-1).openTime,
  };
}

export function shouldDisable(stats) {
  if (!stats || stats.trades < 30) return false; // not enough evidence to disable
  if (stats.profitFactor != null && stats.profitFactor < 0.9 && stats.netPnl < 0) return true;
  if (stats.winRate < 0.4 && stats.expectancy < 0 && stats.trades >= 50) return true;
  return false;
}
