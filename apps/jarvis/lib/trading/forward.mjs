import { fetchKlines } from "./marketData.mjs";
import { evaluateStrategies } from "./strategies.mjs";
import { openLong, closePosition, emptyPortfolio } from "./broker.mjs";
import { exitSignal } from "./strategies.mjs";
import { etDateKey } from "./session.mjs";
import { loadSimulationReport } from "./simulationReport.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;

export function seedForward(report, now = new Date()) {
  const books = (report?.forwardBooks || []).map(book => ({
    id: book.id,
    label: book.label,
    portfolio: emptyPortfolio(now, {
      cash: book.ending,
      book: book.id,
      costModel: book.costModel || "crypto",
    }),
    symbols: book.symbols || [],
  }));
  for (const book of books) {
    book.portfolio.cash = book.portfolio.startingCash;
    book.portfolio.peakEquity = book.portfolio.startingCash;
  }
  return {
    realMoney: false,
    startedAt: now.toISOString(),
    scoredThrough: report?.scoredThrough || null,
    lastAttemptDay: null,
    books,
    note: "Forward paper starts at the historical out-of-sample ending cash. No order is sent until a completed daily bar is newer than that test.",
  };
}

export function newerDailyBar(bars, scoredThrough, now = Date.now()) {
  if (!Array.isArray(bars) || bars.length < 2) return null;
  const gap = bars.at(-1).openTime - bars.at(-2).openTime;
  if (!(gap > 20 * 60 * 60 * 1000)) return null;
  const closed = bars.filter(bar => bar.closeTime && bar.closeTime < now && (bar.closeTime - bar.openTime) > 20 * 60 * 60 * 1000);
  const newest = closed.at(-1);
  if (!newest) return null;
  const through = Date.parse(scoredThrough || "") || 0;
  if (newest.openTime <= through) return null;
  return newest;
}

/**
 * Decide forward orders from bars already closed. `scoredThrough` bars produce nothing.
 * Only the frozen strategy id may open a long. Shorts stay inside the historical study.
 */
export function decideForward(book, barsBySymbol, scoredThrough, now = new Date()) {
  const actions = [];
  const portfolio = book.portfolio;
  for (const position of [...(portfolio.positions || [])]) {
    const bars = barsBySymbol[position.symbol] || [];
    const daily = newerDailyBar(bars, scoredThrough, now.getTime()) || bars.at(-1);
    if (!daily) continue;
    const exit = exitSignal(position, bars);
    if (!exit) continue;
    actions.push({
      type: "close",
      bookId: book.id,
      symbol: position.symbol,
      positionId: position.id,
      mid: daily.close,
      reason: exit.reason,
    });
  }
  for (const item of book.symbols || []) {
    if (!item.strategyId || item.kind === "short") continue;
    const bars = barsBySymbol[item.symbol] || [];
    const daily = newerDailyBar(bars, scoredThrough, now.getTime());
    if (!daily || bars.length < 80) continue;
    if ((portfolio.positions || []).some(position => position.symbol === item.symbol)) continue;
    const known = bars.filter(bar => bar.openTime < daily.openTime);
    if (known.length < 80) continue;
    const signal = evaluateStrategies(known).find(entry => entry.strategyId === item.strategyId);
    if (!signal) {
      actions.push({ type: "hold", bookId: book.id, symbol: item.symbol, reason: "Frozen strategy had no new long signal." });
      continue;
    }
    actions.push({
      type: "open",
      bookId: book.id,
      symbol: item.symbol,
      strategyId: item.strategyId,
      costModel: item.costModel || portfolio.costModel,
      mid: daily.open,
      stopDistance: signal.stopDistance,
      reason: signal.reason,
      barTime: daily.openTime,
    });
  }
  return actions;
}

export function applyForwardActions(state, actions, now = new Date()) {
  const applied = [];
  for (const action of actions || []) {
    const book = (state.simulationForward?.books || []).find(item => item.id === action.bookId);
    if (!book) continue;
    if (action.costModel) book.portfolio.costModel = action.costModel;
    if (action.type === "close") {
      const closed = closePosition(book.portfolio, {
        positionId: action.positionId,
        mid: action.mid,
        reason: action.reason,
        at: now,
      });
      if (closed.ok) applied.push({ ...action, pnl: closed.closed.pnl });
    } else if (action.type === "open") {
      const opened = openLong(book.portfolio, {
        symbol: action.symbol,
        mid: action.mid,
        stopDistance: action.stopDistance,
        strategyId: action.strategyId,
        reason: action.reason,
        at: now,
        barTime: action.barTime,
      });
      applied.push(opened.ok ? { ...action, ok: true } : { ...action, ok: false, error: opened.error });
    } else {
      applied.push(action);
    }
  }
  return applied;
}

export async function prepareForwardUpdate({ store, fetchImpl = fetch, now = new Date() } = {}) {
  const report = loadSimulationReport();
  if (!report?.forwardBooks?.length) return null;
  const current = await store.read();
  const day = etDateKey(now);
  if (current.simulationForward?.lastAttemptDay === day) return null;
  const scoredThrough = current.simulationForward?.scoredThrough || report.scoredThrough;
  let probe = [];
  try {
    probe = await fetchKlines({ symbol: "BTCUSDT", interval: "1d", limit: 5, fetchImpl });
  } catch {
    return { day, scoredThrough, daily: false, barsBySymbol: {}, reason: "Daily probe failed." };
  }
  if (!newerDailyBar(probe, scoredThrough, now.getTime()) && !(probe.length >= 2 && (probe.at(-1).openTime - probe.at(-2).openTime) > 20 * 60 * 60 * 1000)) {
    return { day, scoredThrough, daily: false, barsBySymbol: {}, reason: "The feed did not return completed daily bars." };
  }
  const newest = newerDailyBar(probe, scoredThrough, now.getTime());
  if (!newest) {
    return { day, scoredThrough, daily: true, barsBySymbol: {}, reason: "No daily bar is newer than the historical test." };
  }
  const symbols = [...new Set((report.forwardBooks || []).flatMap(book => (book.symbols || []).map(item => item.symbol)))];
  const barsBySymbol = {};
  await Promise.all(symbols.filter(symbol => symbol.endsWith("USDT")).map(async symbol => {
    try {
      const bars = await fetchKlines({ symbol, interval: "1d", limit: 120, endTime: now.getTime(), fetchImpl });
      barsBySymbol[symbol] = bars.filter(bar => bar.closeTime < now.getTime());
    } catch {
      barsBySymbol[symbol] = [];
    }
  }));
  return { day, scoredThrough, daily: true, barsBySymbol, reason: "Newer daily bar." };
}

export function commitForward(state, prepared, now = new Date()) {
  if (!prepared) return [];
  const report = loadSimulationReport();
  if (!state.simulationForward && report) state.simulationForward = seedForward(report, now);
  if (!state.simulationForward) return [];
  state.simulationForward.lastAttemptDay = prepared.day;
  state.simulationForward.realMoney = false;
  if (!prepared.daily || !prepared.barsBySymbol || !Object.keys(prepared.barsBySymbol).length) {
    state.simulationForward.note = prepared.reason || state.simulationForward.note;
    return [];
  }
  const actions = (state.simulationForward.books || []).flatMap(book =>
    decideForward(book, prepared.barsBySymbol, state.simulationForward.scoredThrough, now));
  const applied = applyForwardActions(state, actions, now);
  state.simulationForward.note = applied.some(item => item.type === "open" && item.ok)
    ? "Forward paper order recorded from a completed daily bar. Real money remains off."
    : "Forward check ran. No new long matched the frozen strategy.";
  state.simulationForward.lastCheckAt = now.toISOString();
  return applied;
}

export { DAY_MS };
