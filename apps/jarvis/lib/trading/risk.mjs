import {
  DAILY_LOSS_LIMIT,
  MAX_DRAWDOWN,
  RISK_PER_TRADE,
  STARTING_CASH,
} from "./constants.mjs";

export function dayKeyEt(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);
}

export function equity(portfolio) {
  const cash = Number(portfolio.cash) || 0;
  const open = (portfolio.positions || []).reduce((sum, pos) => {
    const mark = Number(pos.mark ?? pos.entryPrice) || 0;
    return sum + mark * Number(pos.qty || 0);
  }, 0);
  return cash + open;
}

export function drawdown(portfolio) {
  const eq = equity(portfolio);
  const peak = Math.max(Number(portfolio.peakEquity) || STARTING_CASH, eq);
  return peak <= 0 ? 0 : (peak - eq) / peak;
}

export function dailyLossFraction(portfolio, now = new Date()) {
  const key = dayKeyEt(now);
  const start = Number(portfolio.dayStartEquity?.[key]);
  if (!Number.isFinite(start) || start <= 0) return 0;
  const eq = equity(portfolio);
  return Math.max(0, (start - eq) / start);
}

export function ensureDayAnchor(portfolio, now = new Date()) {
  const key = dayKeyEt(now);
  portfolio.dayStartEquity ??= {};
  if (!Number.isFinite(portfolio.dayStartEquity[key])) {
    portfolio.dayStartEquity[key] = equity(portfolio);
  }
  const eq = equity(portfolio);
  portfolio.peakEquity = Math.max(Number(portfolio.peakEquity) || STARTING_CASH, eq);
  return portfolio;
}

export function riskHalt(portfolio, now = new Date()) {
  ensureDayAnchor(portfolio, now);
  const dd = drawdown(portfolio);
  const daily = dailyLossFraction(portfolio, now);
  if (portfolio.emergencyStop) {
    return { halt: true, reason: "Emergency stop is engaged. Paper trading is paused." };
  }
  if (portfolio.paused) {
    return { halt: true, reason: "Trading is paused by owner." };
  }
  if (dd >= MAX_DRAWDOWN) {
    return { halt: true, reason: `Max drawdown ${ (MAX_DRAWDOWN * 100).toFixed(0) }% reached (${(dd * 100).toFixed(2)}%).` };
  }
  if (daily >= DAILY_LOSS_LIMIT) {
    return { halt: true, reason: `Daily loss limit ${ (DAILY_LOSS_LIMIT * 100).toFixed(0) }% reached (${(daily * 100).toFixed(2)}%).` };
  }
  return { halt: false, reason: "", drawdown: dd, dailyLoss: daily };
}

/**
 * Size a long from cash using stop distance (ATR-based) and 0.5% equity risk.
 * No leverage: notional cannot exceed free cash after fees buffer.
 */
export function sizeLong({ portfolio, price, stopDistance, riskFraction = RISK_PER_TRADE }) {
  const eq = equity(portfolio);
  const riskBudget = eq * riskFraction;
  if (!(price > 0) || !(stopDistance > 0) || !(riskBudget > 0)) {
    return { qty: 0, notional: 0, reason: "Invalid price or stop distance." };
  }
  let qty = riskBudget / stopDistance;
  let notional = qty * price;
  const cashCap = Math.max(0, Number(portfolio.cash) || 0) * 0.98;
  if (notional > cashCap) {
    qty = cashCap / price;
    notional = qty * price;
  }
  if (notional < 5) return { qty: 0, notional: 0, reason: "Position too small after risk and cash caps." };
  return { qty, notional, riskBudget, reason: "" };
}
