/** Review closed paper trades and record durable lessons — never invents edge. */

export function statsForStrategy(closed = [], strategyId) {
  const trades = (closed || []).filter(trade => trade.strategyId === strategyId);
  const wins = trades.filter(trade => trade.pnl > 0);
  const losses = trades.filter(trade => trade.pnl <= 0);
  const grossWin = wins.reduce((sum, trade) => sum + trade.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.pnl, 0));
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0);
  const expectancy = trades.length ? trades.reduce((sum, trade) => sum + trade.pnl, 0) / trades.length : 0;
  return {
    strategyId,
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: trades.length ? wins.length / trades.length : 0,
    profitFactor: Number.isFinite(profitFactor) ? profitFactor : null,
    expectancy,
    netPnl: trades.reduce((sum, trade) => sum + trade.pnl, 0),
  };
}

export function reviewUnsuccessfulTrades(closed = [], limit = 12) {
  const losers = (closed || [])
    .filter(trade => trade.pnl <= 0)
    .slice(-limit)
    .reverse()
    .map(trade => ({
      id: trade.id,
      symbol: trade.symbol,
      strategyId: trade.strategyId,
      pnl: trade.pnl,
      openReason: trade.openReason || trade.reasonOpen || trade.entryReason || null,
      closeReason: trade.reason || trade.closeReason || null,
      openedAt: trade.openedAt,
      closedAt: trade.closedAt,
      lesson: lessonFrom(trade),
    }));
  return {
    reviewed: losers.length,
    losers,
    note: losers.length
      ? "Lessons are descriptive of recorded paper outcomes only — not proof of future edge."
      : "No unsuccessful closed paper trades to review yet.",
  };
}

function lessonFrom(trade) {
  const reason = String(trade.reason || trade.closeReason || "").toLowerCase();
  if (reason.includes("stop")) return "Stopped out — entry may have lacked confirmation or stop was tight relative to volatility.";
  if (reason.includes("time")) return "Time stop — thesis did not pay within the holding window.";
  if (reason.includes("ema") || reason.includes("trend")) return "Trend structure broke — continuation entries need stronger regime filter.";
  if (reason.includes("rsi") || reason.includes("mean")) return "Mean-reversion exit/stop — avoid fading strong volatility expansions.";
  if (reason.includes("disabled")) return "Strategy disabled mid-trade — rankings rejected further risk.";
  return "Negative expectancy trade after fees/slippage — keep sample building before claiming edge.";
}

export function researchGate({ trades = 0, profitFactor = null, targetTrades = 500, targetPf = 1.5 } = {}) {
  const meetsCount = trades >= targetTrades;
  const meetsPf = profitFactor != null && profitFactor >= targetPf;
  return {
    meetsCount,
    meetsPf,
    preliminaryOnly: !(meetsCount && meetsPf),
    note: meetsCount && meetsPf
      ? `Hit preliminary research targets (${targetTrades}+ trades, PF≥${targetPf}). Still not proof of future profitability.`
      : `Preliminary targets unmet (need ${targetTrades}+ trades and PF≥${targetPf}). Current trades=${trades}, PF=${profitFactor ?? "n/a"}.`,
  };
}
