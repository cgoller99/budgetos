import { randomUUID } from "node:crypto";
import {
  EQUITY_FEE_BPS,
  EQUITY_SELL_FEE_BPS,
  EQUITY_SLIPPAGE_BPS,
  EQUITY_SPREAD_BPS,
  FEE_BPS,
  SLIPPAGE_BPS,
  SPREAD_BPS,
  STARTING_CASH,
  TRADING_MODE,
} from "./constants.mjs";
import { ensureDayAnchor, equity, riskHalt, sizeLong } from "./risk.mjs";

function bps(price, points) {
  return price * (points / 10_000);
}

function costModel(portfolio) {
  if (portfolio?.costModel === "us-equity") {
    return {
      feeBps: EQUITY_FEE_BPS,
      sellFeeBps: EQUITY_SELL_FEE_BPS,
      slippageBps: EQUITY_SLIPPAGE_BPS,
      spreadBps: EQUITY_SPREAD_BPS,
    };
  }
  return { feeBps: FEE_BPS, sellFeeBps: FEE_BPS, slippageBps: SLIPPAGE_BPS, spreadBps: SPREAD_BPS };
}

function buyPrice(mid, model) {
  return mid + bps(mid, model.spreadBps / 2) + bps(mid, model.slippageBps);
}

function sellPrice(mid, model) {
  return mid - bps(mid, model.spreadBps / 2) - bps(mid, model.slippageBps);
}

function fee(notional, points) {
  return notional * (points / 10_000);
}

export function emptyPortfolio(now = new Date(), options = {}) {
  const cash = Number(options.cash) > 0 ? Number(options.cash) : STARTING_CASH;
  return {
    mode: TRADING_MODE,
    book: options.book || "crypto",
    costModel: options.costModel || "crypto",
    cash,
    startingCash: cash,
    peakEquity: cash,
    positions: [],
    closed: [],
    fills: [],
    corporateActions: [],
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
  riskFraction,
} = {}) {
  const halt = riskHalt(portfolio, at ? new Date(at) : new Date());
  if (halt.halt) return { ok: false, error: halt.reason };
  if (!(mid > 0)) return { ok: false, error: "Invalid market price." };
  if ((portfolio.positions || []).some(pos => pos.symbol === symbol)) {
    return { ok: false, error: `Already holding ${symbol}.` };
  }
  const sized = sizeLong({ portfolio, price: mid, stopDistance, riskFraction });
  if (!(sized.qty > 0)) return { ok: false, error: sized.reason || "No size." };
  const model = costModel(portfolio);
  const px = buyPrice(mid, model);
  const notional = sized.qty * px;
  const cost = fee(notional, model.feeBps);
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
  const model = costModel(portfolio);
  const px = sellPrice(mid, model);
  const notional = pos.qty * px;
  const cost = fee(notional, model.sellFeeBps);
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

export function creditDividend(portfolio, { symbol, perShare, exDate, at } = {}) {
  const amount = Number(perShare);
  if (!(amount > 0) || !symbol || !exDate) return { ok: false, error: "Dividend facts are incomplete." };
  const qty = (portfolio.positions || []).filter(pos => pos.symbol === symbol).reduce((sum, pos) => sum + Number(pos.qty || 0), 0);
  if (!(qty > 0)) return { ok: false, error: "No open paper shares on the ex-dividend date." };
  portfolio.corporateActions ??= [];
  const id = `dividend:${symbol}:${exDate}`;
  if (portfolio.corporateActions.some(item => item.id === id)) return { ok: false, error: "Dividend already credited." };
  const cash = qty * amount;
  portfolio.cash += cash;
  portfolio.corporateActions.push({
    id, type: "dividend", symbol, perShare: amount, cash, exDate,
    at: (at || new Date()).toISOString?.() || new Date().toISOString(),
    paper: true,
  });
  return { ok: true, cash };
}

export function applySplit(portfolio, { symbol, factor, exDate, at } = {}) {
  const ratio = Number(factor);
  if (!(ratio > 0) || ratio === 1 || !symbol || !exDate) return { ok: false, error: "Split facts are incomplete." };
  portfolio.corporateActions ??= [];
  const id = `split:${symbol}:${exDate}:${ratio}`;
  if (portfolio.corporateActions.some(item => item.id === id)) return { ok: false, error: "Split already applied." };
  const held = (portfolio.positions || []).filter(pos => pos.symbol === symbol);
  if (!held.length) return { ok: false, error: "No open paper shares to split." };
  for (const pos of held) {
    pos.qty *= ratio;
    pos.entryPrice /= ratio;
    if (Number.isFinite(pos.stop)) pos.stop /= ratio;
    if (Number.isFinite(pos.mark)) pos.mark /= ratio;
  }
  portfolio.corporateActions.push({
    id, type: "split", symbol, factor: ratio, exDate,
    at: (at || new Date()).toISOString?.() || new Date().toISOString(),
    paper: true,
  });
  return { ok: true, factor: ratio };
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
