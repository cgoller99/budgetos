import { SYMBOLS } from "./constants.mjs";
import { fetchUniverse, fetchHistory } from "./marketData.mjs";
import { runAgentSuite } from "./agents.mjs";
import { evaluateStrategies, exitSignal } from "./strategies.mjs";
import { closePosition, markPositions, openLong, portfolioSnapshot } from "./broker.mjs";
import { riskHalt } from "./risk.mjs";
import { compareStrategies, runBacktest, walkForward, shouldDisable } from "./backtest.mjs";
import { maybeMilestone, pushActivity } from "./state.mjs";

function marksFrom(candles) {
  const marks = {};
  for (const [symbol, bars] of Object.entries(candles || {})) {
    if (bars?.length) marks[symbol] = bars.at(-1).close;
  }
  return marks;
}

export async function ingestMarkets({ store, fetchImpl = fetch } = {}) {
  const data = await fetchUniverse(fetchImpl, SYMBOLS);
  const agents = runAgentSuite(data.candles);
  const state = await store.update(current => {
    current.candlesCache = data.candles;
    current.lastDataAt = data.fetchedAt;
    current.observations.push({
      at: data.fetchedAt,
      type: "market_snapshot",
      errors: data.errors,
      agents: {
        whale: agents.whale,
        sentiment: agents.sentiment,
        market: agents.market,
      },
    });
    if (current.observations.length > 200) current.observations = current.observations.slice(-200);
    pushActivity(current, `Ingested public candles for ${SYMBOLS.join(", ")}.`);
    for (const [symbol, err] of Object.entries(data.errors || {})) {
      pushActivity(current, `${symbol} data error: ${err}`, "warn");
    }
  });
  return { data, agents, state };
}

export async function runResearchPass({
  store,
  fetchImpl = fetch,
  symbol = "BTCUSDT",
  interval = "15m",
  bars = 3000,
} = {}) {
  // Prefer finer interval for sample size; live paper ticks still use 1h.
  const history = await fetchHistory({ symbol, interval, bars, fetchImpl });
  const rankingsBundle = compareStrategies(history);
  const wf = walkForward({ bars: history, foldBars: 480, stepBars: 240 });
  // Also score across the paper universe and keep the denser ranking set.
  const multi = [];
  for (const asset of SYMBOLS) {
    if (asset === symbol) continue;
    try {
      const extra = await fetchHistory({ symbol: asset, interval, bars: Math.min(bars, 2000), fetchImpl });
      multi.push({ symbol: asset, ...compareStrategies(extra) });
    } catch {
      /* keep primary symbol rankings if a pair is unavailable */
    }
  }
  const state = await store.update(current => {
    current.rankings = rankingsBundle.rankings;
    current.walkForward = wf;
    current.multiSymbolResearch = multi.map(item => ({
      symbol: item.symbol,
      rankings: item.rankings,
      generatedAt: item.generatedAt,
    }));
    current.lastBacktestAt = rankingsBundle.generatedAt;
    for (const row of rankingsBundle.rankings) {
      current.strategies[row.strategyId] ??= { id: row.strategyId, enabled: true };
      current.strategies[row.strategyId].lastBacktest = row;
      if (row.disabled && current.strategies[row.strategyId].enabled) {
        current.strategies[row.strategyId].enabled = false;
        current.strategies[row.strategyId].disabledReason =
          `Auto-disabled after backtest PF=${row.profitFactor?.toFixed?.(2) ?? "n/a"} trades=${row.trades}`;
        pushActivity(current, `${row.strategyId} auto-disabled from backtest evidence.`, "warn");
      }
    }
    pushActivity(
      current,
      `Research pass on ${symbol} ${interval}: ${history.length} bars, ${rankingsBundle.rankings.length} strategies ranked. Results are provisional.`,
    );
  });
  return {
    bars: history.length,
    interval,
    rankings: rankingsBundle.rankings,
    walkForward: wf,
    multiSymbol: multi.map(item => ({ symbol: item.symbol, rankings: item.rankings })),
    state,
  };
}

export async function runPaperTick({ store, fetchImpl = fetch, now = new Date() } = {}) {
  const data = await fetchUniverse(fetchImpl, SYMBOLS);
  const agents = runAgentSuite(data.candles);
  const actions = [];

  const state = await store.update(current => {
    current.candlesCache = data.candles;
    current.lastDataAt = data.fetchedAt;
    current.lastTickAt = now.toISOString();
    markPositions(current.portfolio, marksFrom(data.candles));

    const halt = riskHalt(current.portfolio, now);
    if (halt.halt) {
      pushActivity(current, halt.reason, "warn");
      actions.push({ type: "halt", reason: halt.reason });
      maybeMilestone(current, portfolioSnapshot(current.portfolio));
      return;
    }

    for (const symbol of SYMBOLS) {
      const bars = data.candles[symbol] || [];
      if (bars.length < 80) {
        actions.push({ type: "skip", symbol, reason: "Insufficient bars" });
        continue;
      }
      const fraud = agents.perSymbol?.[symbol]?.fraud;
      if (fraud && !fraud.listedMajor) continue;

      // Exits
      for (const pos of [...current.portfolio.positions]) {
        if (pos.symbol !== symbol) continue;
        if (current.strategies[pos.strategyId] && current.strategies[pos.strategyId].enabled === false) {
          const closed = closePosition(current.portfolio, {
            positionId: pos.id,
            mid: bars.at(-1).close,
            reason: "Strategy disabled",
            at: now,
          });
          if (closed.ok) {
            actions.push({ type: "close", symbol, reason: "Strategy disabled", pnl: closed.closed.pnl });
            pushActivity(current, `Closed ${symbol} — strategy disabled. PnL ${closed.closed.pnl.toFixed(2)} (paper).`);
          }
          continue;
        }
        const exit = exitSignal(pos, bars);
        if (!exit) continue;
        const closed = closePosition(current.portfolio, {
          positionId: pos.id,
          mid: exit.force ? Math.min(bars.at(-1).close, pos.stop || bars.at(-1).close) : bars.at(-1).close,
          reason: exit.reason,
          at: now,
        });
        if (closed.ok) {
          current.strategies[pos.strategyId].liveTrades = (current.strategies[pos.strategyId].liveTrades || 0) + 1;
          current.strategies[pos.strategyId].livePnl = (current.strategies[pos.strategyId].livePnl || 0) + closed.closed.pnl;
          actions.push({ type: "close", symbol, reason: exit.reason, pnl: closed.closed.pnl });
          pushActivity(current, `Closed ${symbol} (${exit.reason}). PnL ${closed.closed.pnl.toFixed(2)} (paper).`);
        }
      }

      if (current.portfolio.positions.some(pos => pos.symbol === symbol)) continue;

      const signals = evaluateStrategies(bars)
        .filter(signal => current.strategies[signal.strategyId]?.enabled !== false)
        .sort((a, b) => b.strength - a.strength);
      const best = signals[0];
      if (!best) continue;

      // Live disable check from rolling closed trades for strategy
      const statsProxy = {
        trades: current.strategies[best.strategyId]?.liveTrades || 0,
        profitFactor: null,
        winRate: 0.5,
        expectancy: (current.strategies[best.strategyId]?.livePnl || 0) / Math.max(1, current.strategies[best.strategyId]?.liveTrades || 0),
        netPnl: current.strategies[best.strategyId]?.livePnl || 0,
      };
      if (shouldDisable({ ...statsProxy, profitFactor: 0.5, trades: statsProxy.trades, winRate: 0.35 }) && statsProxy.trades >= 50) {
        current.strategies[best.strategyId].enabled = false;
        current.strategies[best.strategyId].disabledReason = "Auto-disabled from live paper expectancy.";
        pushActivity(current, `${best.strategyId} disabled from live paper results.`, "warn");
        continue;
      }

      const opened = openLong(current.portfolio, {
        symbol,
        mid: bars.at(-1).close,
        stopDistance: best.stopDistance,
        strategyId: best.strategyId,
        reason: best.reason,
        at: now,
        barTime: bars.at(-1).openTime,
      });
      if (opened.ok) {
        actions.push({ type: "open", symbol, strategyId: best.strategyId, reason: best.reason });
        pushActivity(current, `Opened paper long ${symbol} via ${best.strategyId}: ${best.reason}`);
      } else {
        actions.push({ type: "reject", symbol, reason: opened.error });
      }
    }

    current.observations.push({
      at: now.toISOString(),
      type: "paper_tick",
      actions,
      agents: { whale: agents.whale.connected, sentiment: agents.sentiment.connected },
    });
    if (current.observations.length > 200) current.observations = current.observations.slice(-200);

    const snap = portfolioSnapshot(current.portfolio, marksFrom(data.candles));
    maybeMilestone(current, snap);
  });

  return {
    actions,
    portfolio: portfolioSnapshot(state.portfolio, marksFrom(data.candles)),
    errors: data.errors,
    agents: { whale: agents.whale, sentiment: agents.sentiment },
    paperOnly: true,
    realMoney: false,
  };
}

export async function demoPaperCycle({ store, fetchImpl = fetch } = {}) {
  const research = await runResearchPass({ store, fetchImpl, symbol: "BTCUSDT" });
  const tick = await runPaperTick({ store, fetchImpl });
  // Optional: simulate a short historical paper path on BTC for demo metrics
  const hist = await fetchHistory({ symbol: "BTCUSDT", bars: 400, fetchImpl });
  const bt = runBacktest({ bars: hist });
  return { research, tick, historicalProbe: {
    symbol: "BTCUSDT",
    bars: hist.length,
    trades: bt.trades,
    winRate: bt.winRate,
    profitFactor: bt.profitFactor,
    netPnl: bt.netPnl,
    uncertainty: bt.uncertainty,
  } };
}

export function tradingDashboardModel(state) {
  const marks = marksFrom(state.candlesCache || {});
  const snap = portfolioSnapshot(state.portfolio || {}, marks);
  const closed = state.portfolio?.closed || [];
  const wins = closed.filter(trade => trade.pnl > 0);
  const losses = closed.filter(trade => trade.pnl <= 0);
  const grossWin = wins.reduce((sum, trade) => sum + trade.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.pnl, 0));
  const curve = [];
  let eq = state.portfolio?.startingCash || 1000;
  curve.push({ t: state.createdAt, equity: eq });
  for (const trade of closed) {
    eq += trade.pnl;
    curve.push({ t: trade.closedAt, equity: eq });
  }
  return {
    isolation: state.isolation,
    realMoneyEnabled: false,
    portfolio: snap,
    positions: state.portfolio?.positions || [],
    closed: closed.slice(-50).reverse(),
    winRate: closed.length ? wins.length / closed.length : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
    rankings: state.rankings || [],
    strategies: state.strategies || {},
    activity: (state.activity || []).slice(-40).reverse(),
    milestones: state.milestones || [],
    agents: {
      whale: "not_connected_free_tier",
      sentiment: "not_connected_no_paid_apis",
      market: "binance_public",
    },
    candles: Object.fromEntries(
      Object.entries(state.candlesCache || {}).map(([symbol, bars]) => [
        symbol,
        (bars || []).slice(-120).map(bar => ({
          t: bar.openTime,
          o: bar.open,
          h: bar.high,
          l: bar.low,
          c: bar.close,
          v: bar.volume,
        })),
      ]),
    ),
    equityCurve: curve.slice(-200),
    walkForward: state.walkForward,
    lastTickAt: state.lastTickAt,
    lastDataAt: state.lastDataAt,
    lastBacktestAt: state.lastBacktestAt,
  };
}
