import { applySplit, closePosition, creditDividend, openLong, portfolioSnapshot } from "./broker.mjs";
import { runBacktest, shouldDisable } from "./backtest.mjs";
import { statsForStrategy } from "./review.mjs";
import {
  BOOK_CASH,
  DAY_STRATEGY_IDS,
  EQUITY_SYMBOLS,
  LONG_STRATEGY_IDS,
  STRATEGY_IDS,
} from "./constants.mjs";
import { evaluateStrategies, exitSignal } from "./strategies.mjs";
import { snapshot } from "./indicators.mjs";
import { emptyEquityStrategies, pushActivity } from "./state.mjs";
import { etDateKey, isUsEquitySessionOpen, shouldFlattenDayTrade } from "./session.mjs";

const SPLIT_RATIOS = [10, 5, 4, 3, 2, 0.5, 1 / 3, 0.25, 0.2, 0.1];

function mergeBars(existing = [], incoming = []) {
  const byTime = new Map();
  for (const bar of [...existing, ...incoming]) {
    if (bar?.openTime && bar.close > 0) byTime.set(bar.openTime, bar);
  }
  return [...byTime.values()].sort((a, b) => a.openTime - b.openTime).slice(-1500);
}

export function detectSplitFactor(previousClose, open) {
  if (!(previousClose > 0) || !(open > 0)) return null;
  const gap = previousClose / open;
  for (const ratio of SPLIT_RATIOS) {
    if (Math.abs(gap - ratio) / ratio <= 0.03) return ratio;
  }
  return null;
}

function previousSessionDate(bars, sessionDate) {
  const prior = bars.filter(bar => bar.sessionDate && bar.sessionDate < sessionDate);
  return prior.at(-1)?.sessionDate || "";
}

function recordBacktest(strategy, result) {
  strategy.lastBacktest = {
    at: new Date().toISOString(),
    ok: result.ok !== false,
    trades: result.trades?.length ?? result.trades ?? 0,
    winRate: result.winRate ?? null,
    profitFactor: result.profitFactor ?? null,
    netPnl: result.netPnl ?? null,
    expectancy: result.expectancy ?? null,
    error: result.error || "",
  };
  const stats = {
    trades: strategy.lastBacktest.trades,
    winRate: result.winRate,
    profitFactor: result.profitFactor,
    expectancy: result.expectancy,
    netPnl: result.netPnl,
  };
  if (shouldDisable(stats)) {
    strategy.enabled = false;
    strategy.disabledReason = `Auto-disabled after backtest PF=${stats.profitFactor?.toFixed?.(2) ?? "n/a"} trades=${stats.trades}.`;
  }
}

export function applyEquityBook(state, pack, now = new Date(), { trade = true } = {}) {
  const actions = [];
  state.equityPortfolio ??= null;
  if (!state.equityPortfolio) return { actions, skipped: "missing book" };
  state.equityStrategies ??= emptyEquityStrategies();
  state.equityCache ??= { daily: {}, intraday: {}, dividends: {}, earnings: {} };
  const cache = state.equityCache;
  for (const symbol of EQUITY_SYMBOLS) {
    cache.daily[symbol] = mergeBars(cache.daily[symbol], pack?.daily?.[symbol] || []);
  }
  if (pack?.focus && pack.intraday?.[pack.focus]) {
    cache.intraday[pack.focus] = mergeBars(cache.intraday[pack.focus], pack.intraday[pack.focus]);
  }
  if (pack?.focus && pack.dividends?.[pack.focus]) cache.dividends[pack.focus] = pack.dividends[pack.focus];
  if (pack?.focus && pack.earnings?.[pack.focus]) cache.earnings[pack.focus] = pack.earnings[pack.focus];
  state.equityHistoryNote = pack?.historyNote || state.equityHistoryNote || "";
  state.equitySource = pack?.source || "nasdaq_public";
  state.equityLastDataAt = pack?.fetchedAt || now.toISOString();

  const sessionDate = etDateKey(now);
  const sessionOpen = isUsEquitySessionOpen(now);
  const flatten = shouldFlattenDayTrade(now);
  const portfolio = state.equityPortfolio;
  const fresh=symbol=>!state.hostedBooks||(sessionOpen && Number.isFinite(pack.intraday?.[symbol]?.at(-1)?.openTime)&& +now>=pack.intraday[symbol].at(-1).openTime && +now-pack.intraday[symbol].at(-1).openTime<600000);
  if(state.hostedBooks&&!sessionOpen)actions.push({book:'equity',type:'skip',reason:'US session closed'});

  for (const symbol of EQUITY_SYMBOLS) {
    const daily = cache.daily[symbol] || [];
    const last = daily.at(-1);
    const prev = daily.at(-2);
    if (last && prev && last.sessionDate === sessionDate) {
      const factor = detectSplitFactor(prev.close, last.open);
      if (factor) {
        const split = applySplit(portfolio, { symbol, factor, exDate: last.sessionDate, at: now });
        if (split.ok) {
          actions.push({ type: "split", book: "equity", symbol, factor });
          pushActivity(state, `Applied a detected ${factor}:1 paper split on ${symbol}. Free Nasdaq data has no split calendar, so only an integer price gap within 3% is treated as a split.`);
        }
      }
    }
    const dividends = cache.dividends[symbol] || [];
    const todayDiv = dividends.find(item => item.exDate === sessionDate);
    if (todayDiv) {
      const credit = creditDividend(portfolio, { symbol, perShare: todayDiv.amount, exDate: todayDiv.exDate, at: now });
      if (credit.ok) {
        actions.push({ type: "dividend", book: "equity", symbol, cash: credit.cash });
        pushActivity(state, `Credited $${credit.cash.toFixed(2)} paper dividend on ${symbol}.`);
      }
    }
  }

  const marks = {};
  for (const symbol of EQUITY_SYMBOLS) {
    const daily = cache.daily[symbol] || [];
    const intra = cache.intraday[symbol] || [];
    const price = sessionOpen && intra.at(-1)?.close ? intra.at(-1).close : daily.at(-1)?.close;
    if (price > 0) marks[symbol] = price;
  }

  if (trade && !(state.hostedBooks&&(portfolio.emergencyStop||portfolio.paused))) for (const pos of [...portfolio.positions]) {
    if(!fresh(pos.symbol))continue;
    const daily = cache.daily[pos.symbol] || [];
    const intra = cache.intraday[pos.symbol] || [];
    const bars = String(pos.strategyId).startsWith("day:") && intra.length >= 60 ? intra : daily;
    const mid = marks[pos.symbol];
    if (!(mid > 0) || bars.length < 2) continue;
    const horizon = String(pos.strategyId).split(":")[0];
    const disabled = state.equityStrategies[pos.strategyId]?.enabled === false;
    const flattenDay = horizon === "day" && flatten;
    const exit = flattenDay || disabled ? { reason: flattenDay ? "Day session flat" : "Strategy disabled", force: false } : exitSignal(pos, bars);
    if (!exit) continue;
    const closed = closePosition(portfolio, {
      positionId: pos.id,
      mid: exit.force ? Math.min(mid, pos.stop || mid) : mid,
      reason: exit.reason,
      at: now,
    });
    if (closed.ok) {
      const record = state.equityStrategies[pos.strategyId];
      if (record) {
        record.liveTrades = (record.liveTrades || 0) + 1;
        record.livePnl = (record.livePnl || 0) + closed.closed.pnl;
      }
      actions.push({ type: "close", book: "equity", symbol: pos.symbol, reason: exit.reason, pnl: closed.closed.pnl });
      pushActivity(state, `Equity book closed ${pos.symbol} (${exit.reason}). PnL ${closed.closed.pnl.toFixed(2)} (paper).`);
    }
  }

  if (trade && !portfolio.paused && !portfolio.emergencyStop && sessionOpen) {
    for (const symbol of EQUITY_SYMBOLS) {
      if (portfolio.positions.some(pos => pos.symbol === symbol)) continue;
      if(!fresh(symbol)){actions.push({type:'skip',book:'equity',symbol,reason:'Awaiting current intraday data'});continue;}
      const daily = cache.daily[symbol] || [];
      const intra = cache.intraday[symbol] || [];
      const earnings = new Set(cache.earnings[symbol] || []);
      const blocked = earnings.has(sessionDate) || earnings.has(previousSessionDate(daily, sessionDate));
      if (blocked) {
        actions.push({ type: "skip", book: "equity", symbol, reason: "Earnings date or prior session. Next report date is not published by this free feed." });
        continue;
      }
      const candidates = [];
      if (intra.length >= 60) {
        candidates.push(...evaluateStrategies(intra).filter(signal => DAY_STRATEGY_IDS.includes(signal.strategyId)).map(signal => ({ ...signal, key: `day:${signal.strategyId}` })));
      }
      if (daily.length >= 60) {
        const htf = snapshot(daily);
        candidates.push(...evaluateStrategies(daily, { htf }).map(signal => ({ ...signal, key: `swing:${signal.strategyId}` })));
        candidates.push(...evaluateStrategies(daily, { htf }).filter(signal => LONG_STRATEGY_IDS.includes(signal.strategyId)).map(signal => ({ ...signal, key: `long:${signal.strategyId}` })));
      } else {
        actions.push({ type: "skip", book: "equity", symbol, reason: `Daily history is ${daily.length} sessions. Swing and long-term rules need 60. No older prices were invented.` });
      }
      const best = candidates
        .filter(signal => state.equityStrategies[signal.key]?.enabled !== false)
        .filter(signal => !(String(signal.key).startsWith("day:") && flatten))
        .sort((a, b) => b.strength - a.strength)[0];
      if (!best) continue;
      const live = statsForStrategy(portfolio.closed || [], best.key);
      if (shouldDisable(live)) {
        state.equityStrategies[best.key].enabled = false;
        state.equityStrategies[best.key].disabledReason = `Auto-disabled from live paper stats PF=${live.profitFactor?.toFixed?.(2) ?? "n/a"} trades=${live.trades}.`;
        pushActivity(state, `${best.key} disabled from live equity paper results.`, "warn");
        continue;
      }
      const opened = openLong(portfolio, {
        symbol,
        mid: marks[symbol],
        stopDistance: best.stopDistance,
        strategyId: best.key,
        reason: best.reason,
        at: now,
        barTime: (String(best.key).startsWith("day:") ? intra : daily).at(-1)?.openTime,
      });
      if (opened.ok) {
        actions.push({ type: "open", book: "equity", symbol, strategyId: best.key });
        pushActivity(state, `Opened paper equity ${symbol} via ${best.key}: ${best.reason}`);
      } else actions.push({ type: "reject", book: "equity", symbol, reason: opened.error });
    }
  } else if (!sessionOpen) {
    actions.push({ type: "session", book: "equity", reason: "US regular session is closed. No new stock or ETF orders. Open swing and long positions stay until the next session." });
  }

  if (state.equityResearchDay !== sessionDate) {
    const notes = researchEquity(state);
    state.equityResearchDay = sessionDate;
    state.equityResearch = notes;
    actions.push({ type: "research", book: "equity", symbols: notes.length });
  }

  const snap = portfolioSnapshot(portfolio, marks);
  if (snap.equity >= BOOK_CASH * 1.05 && !(state.milestones || []).some(item => item.id === "equity_plus_5")) {
    state.milestones ??= [];
    state.milestones.push({ id: "equity_plus_5", at: now.toISOString(), message: "US equity paper book is +5% from its separate $1,000 start." });
  }
  return { actions, marks };
}

function researchEquity(state) {
  const notes = [];
  const cache = state.equityCache || {};
  for (const symbol of EQUITY_SYMBOLS) {
    const daily = cache.daily?.[symbol] || [];
    const intra = cache.intraday?.[symbol] || [];
    if (daily.length < 80) {
      notes.push({ symbol, horizon: "swing", ok: false, bars: daily.length, error: "Need 80 daily sessions. The free Nasdaq window is shorter, so this research is recorded and not treated as a failed strategy." });
    } else {
      for (const id of STRATEGY_IDS) {
        const result = runBacktest({ bars: daily, strategyFilter: id, costModel: "us-equity", book: "equity" });
        recordBacktest(state.equityStrategies[`swing:${id}`], result);
        if (LONG_STRATEGY_IDS.includes(id)) recordBacktest(state.equityStrategies[`long:${id}`], result);
      }
      notes.push({ symbol, horizon: "swing", ok: true, bars: daily.length });
    }
    if (intra.length < 80) {
      notes.push({ symbol, horizon: "day", ok: false, bars: intra.length, error: "Need 80 regular-session 5-minute bars. Same-day Nasdaq charts are accumulated; nothing is filled in." });
    } else {
      for (const id of DAY_STRATEGY_IDS) {
        recordBacktest(state.equityStrategies[`day:${id}`], runBacktest({ bars: intra, strategyFilter: id, costModel: "us-equity", book: "equity" }));
      }
      notes.push({ symbol, horizon: "day", ok: true, bars: intra.length });
    }
  }
  const disabled = Object.values(state.equityStrategies).filter(item => item.enabled === false).map(item => item.id);
  if (disabled.length) pushActivity(state, `Equity research disabled ${disabled.join(", ")}.`, "warn");
  else pushActivity(state, "Equity research recorded. Short free history is not counted as a failed strategy.");
  return notes;
}

export function equityMarks(state, now = new Date()) {
  const marks = {};
  const open = isUsEquitySessionOpen(now);
  for (const symbol of EQUITY_SYMBOLS) {
    const intra = state.equityCache?.intraday?.[symbol] || [];
    const daily = state.equityCache?.daily?.[symbol] || [];
    const price = open && intra.at(-1)?.close ? intra.at(-1).close : daily.at(-1)?.close;
    if (price > 0) marks[symbol] = price;
  }
  return marks;
}
