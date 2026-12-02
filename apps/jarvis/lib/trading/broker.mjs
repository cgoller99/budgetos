import { randomUUID } from "node:crypto";
import { FEE_BPS, SLIPPAGE_BPS, SPREAD_BPS, STARTING_CASH, TRADING_MODE } from "./constants.mjs";
import { ensureDayAnchor, equity, riskHalt, sizeLong } from "./risk.mjs";

function bps(price, points) {
  return price * (points / 10_000);
}

function buyPrice(mid) {
  return mid + bps(mid, SPREAD_BPS / 2) + bps(mid, SLIPPAGE_BPS);
}

function sellPrice(mid) {
  return mid - bps(mid, SPREAD_BPS / 2) - bps(mid, SLIPPAGE_BPS);
}

function fee(notional) {
  return notional * (FEE_BPS / 10_000);
}

export function emptyPortfolio(now = new Date()) {
  return {
    mode: TRADING_MODE,
    cash: STARTING_CASH,
    startingCash: STARTING_CASH,
    peakEquity: STARTING_CASH,
    positions: [],
    closed: [],
    fills: [],
    dayStartEquity: {},
    paused: false,
    emergencyStop: false,
    realMoneyDisabled: true,
    createdAt: now.toISOString(),
  };
}

export function markPositions(portfolio, marks = {}) {
  for (const pos of portfolio.positions || []) {
    if (Number.isFinite(marks[pos.symbol])) pos.mark = marks[pos.symbol];
  }
  ensureDayAnchor(portfolio);
  return portfolio;
}

export function openLong(portfolio, {
  symbol,
  mid,
  stopDistance,
  strategyId,
  reason,
  at,
  barTime,
} = {}) {
  const halt = riskHalt(portfolio, at ? new Date(at) : new Date());
  if (halt.halt) return { ok: false, error: halt.reason };
  if (!(mid > 0)) return { ok: false, error: "Invalid market price." };
  if ((portfolio.positions || []).some(pos => pos.symbol === symbol)) {
    return { ok: false, error: `Already holding ${symbol}.` };
  }
  const sized = sizeLong({ portfolio, price: mid, stopDistance });
  if (!(sized.qty > 0)) return { ok: false, error: sized.reason || "No size." };
  const px = buyPrice(mid);
  const notional = sized.qty * px;
  const cost = fee(notional);
  const total = notional + cost;
  if (total > portfolio.cash) return { ok: false, error: "Insufficient paper cash after fees." };
  portfolio.cash -= total;
  const position = {
    id: randomUUID(),
    symbol,
    side: "long",
    qty: sized.qty,
    entryPrice: px,
    mark: mid,
    stop: px - stopDistance,
    strategyId,
    reason: String(reason || "").slice(0, 240),
    openedAt: (at || new Date()).toISOString?.() || new Date(at).toISOString(),
    barTime: barTime || null,
    feesPaid: cost,
  };
  portfolio.positions.push(position);
  portfolio.fills.push({
    id: randomUUID(),
    positionId: position.id,
    symbol,
    side: "buy",
    qty: sized.qty,
    price: px,
    fee: cost,
    mid,
    at: position.openedAt,
    strategyId,
    paper: true,
  });
  ensureDayAnchor(portfolio, at ? new Date(at) : new Date());
  return { ok: true, position };
}

export function closePosition(portfolio, {
  positionId,
  mid,
  reason,
  at,
} = {}) {
  const idx = (portfolio.positions || []).findIndex(pos => pos.id === positionId);
  if (idx < 0) return { ok: false, error: "Position not found." };
  if (!(mid > 0)) return { ok: false, error: "Invalid market price." };
  const pos = portfolio.positions[idx];
  const px = sellPrice(mid);
  const notional = pos.qty * px;
  const cost = fee(notional);
  const proceeds = notional - cost;
  portfolio.cash += proceeds;
  const pnl = proceeds - (pos.qty * pos.entryPrice + (pos.feesPaid || 0));
  const closed = {
    ...pos,
    exitPrice: px,
    mark: mid,
    closedAt: (at || new Date()).toISOString?.() || new Date(at).toISOString(),
    exitReason: String(reason || "").slice(0, 240),
    pnl,
    feesPaid: (pos.feesPaid || 0) + cost,
    paper: true,
  };
  portfolio.positions.splice(idx, 1);
  portfolio.closed.push(closed);
  portfolio.fills.push({
    id: randomUUID(),
    positionId: pos.id,
    symbol: pos.symbol,
    side: "sell",
    qty: pos.qty,
    price: px,
    fee: cost,
    mid,
    at: closed.closedAt,
    strategyId: pos.strategyId,
    paper: true,
  });
  if (portfolio.closed.length > 2000) portfolio.closed = portfolio.closed.slice(-2000);
  if (portfolio.fills.length > 4000) portfolio.fills = portfolio.fills.slice(-4000);
  ensureDayAnchor(portfolio, at ? new Date(at) : new Date());
  return { ok: true, closed };
}

export function portfolioSnapshot(portfolio, marks = {}) {
  markPositions(portfolio, marks);
  const eq = equity(portfolio);
  const unrealized = (portfolio.positions || []).reduce((sum, pos) => {
    const mark = Number(pos.mark ?? pos.entryPrice) || 0;
    return sum + (mark - pos.entryPrice) * pos.qty - (pos.feesPaid || 0) * 0; // entry fees already in cash
  }, 0);
  // More accurate unrealized: mark-to-market vs entry notional
  const unrealizedMtm = (portfolio.positions || []).reduce((sum, pos) => {
    const mark = Number(pos.mark ?? pos.entryPrice) || 0;
    return sum + (mark - pos.entryPrice) * pos.qty;
  }, 0);
  const realized = (portfolio.closed || []).reduce((sum, trade) => sum + (Number(trade.pnl) || 0), 0);
  return {
    mode: TRADING_MODE,
    cash: portfolio.cash,
    equity: eq,
    startingCash: portfolio.startingCash ?? STARTING_CASH,
    realizedPnl: realized,
    unrealizedPnl: unrealizedMtm,
    openCount: portfolio.positions?.length || 0,
    closedCount: portfolio.closed?.length || 0,
    paused: Boolean(portfolio.paused),
    emergencyStop: Boolean(portfolio.emergencyStop),
    realMoneyDisabled: true,
    peakEquity: portfolio.peakEquity,
  };
}
