import { CRYPTO_BENCHMARK, EQUITY_BENCHMARK, EQUITY_SYMBOLS, SYMBOLS, RESEARCH_INTERVALS, RESEARCH_TRADE_TARGET, RESEARCH_PF_TARGET } from "./constants.mjs";
import { fetchUniverse, fetchHistory, fetchEquityPack } from "./marketData.mjs";
import { applyEquityBook, equityMarks } from "./equityBook.mjs";
import { runAgentSuite } from "./agents.mjs";
import { evaluateStrategies, exitSignal } from "./strategies.mjs";
import { closePosition, markPositions, openLong, portfolioSnapshot } from "./broker.mjs";
import { riskHalt } from "./risk.mjs";
import { compareStrategies, passiveBuyHold, runBacktest, walkForward, shouldDisable } from "./backtest.mjs";
import { maybeMilestone, pushActivity } from "./state.mjs";
import { researchGate, reviewUnsuccessfulTrades, statsForStrategy } from "./review.mjs";
import { snapshot } from "./indicators.mjs";
import { simulationDashboard } from "./simulationReport.mjs";
import { historyIndex } from "./historyIndex.mjs";
import { DashboardArtifactError } from "./dashboardArtifact.mjs";
import { prepareForwardUpdate, commitForward } from "./forward.mjs";
import { prepareBreadthForward, commitBreadthForward, breadthPublic } from "./breadthForward.mjs";

function bookComparison(portfolio, snap, bars, label, symbol) {
  const bench = passiveBuyHold(bars, { startingCash: snap.startingCash || 1000, costModel: portfolio?.costModel || "crypto" });
  const strategyReturn = snap.startingCash ? (snap.equity - snap.startingCash) / snap.startingCash : 0;
  return {
    id: portfolio?.book || label,
    label,
    portfolio: snap,
    strategyReturn,
    benchmark: bench.ok ? {
      symbol: bench.symbol || symbol,
      return: bench.return,
      endEquity: bench.endEquity,
      bars: bench.bars,
      from: bench.from,
      to: bench.to,
    } : { symbol, return: null, error: bench.error || "Benchmark prices are not stored yet." },
    excessReturn: bench.ok ? strategyReturn - bench.return : null,
  };
}

function marksFrom(candles) {
  const marks = {};
  for (const [symbol, bars] of Object.entries(candles || {})) {
    if (bars?.length) marks[symbol] = bars.at(-1).close;
  }
  return marks;
}

/** Aggregate closed bars into a coarser timeframe without look-ahead (complete buckets only). */
function downsample(bars, factor = 4) {
  if (!Array.isArray(bars) || factor < 2) return [];
  const complete = bars.length - (bars.length % factor);
  const out = [];
  for (let i = 0; i < complete; i += factor) {
    const chunk = bars.slice(i, i + factor);
    out.push({
      symbol: chunk[0].symbol,
      openTime: chunk[0].openTime,
      open: chunk[0].open,
      high: Math.max(...chunk.map(bar => bar.high)),
      low: Math.min(...chunk.map(bar => bar.low)),
      close: chunk.at(-1).close,
      volume: chunk.reduce((sum, bar) => sum + (bar.volume || 0), 0),
      closeTime: chunk.at(-1).closeTime,
      source: chunk[0].source,
    });
  }
  return out;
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
  intervals = RESEARCH_INTERVALS,
} = {}) {
  // Multi-timeframe + multi-symbol fixed-rule research. Live paper ticks stay on 1h.
  const primary = await fetchHistory({ symbol, interval, bars, fetchImpl });
  const rankingsBundle = compareStrategies(primary);
  const wf = walkForward({ bars: primary, foldBars: 480, stepBars: 240, purgeBars: 24 });
  const byTimeframe = [];
  for (const tf of intervals) {
    try {
      const hist = tf === interval ? primary : await fetchHistory({ symbol, interval: tf, bars: Math.min(bars, tf === "4h" ? 1500 : 3000), fetchImpl });
      const ranked = compareStrategies(hist);
      const fold = walkForward({ bars: hist, foldBars: tf === "4h" ? 180 : 480, stepBars: tf === "4h" ? 90 : 240, purgeBars: tf === "15m" ? 32 : 16 });
      byTimeframe.push({
        symbol,
        interval: tf,
        bars: hist.length,
        rankings: ranked.rankings,
        walkForward: { combinedTrades: fold.combinedTrades, avgProfitFactor: fold.avgProfitFactor, folds: fold.folds?.length || 0, note: fold.note },
      });
    } catch (error) {
      byTimeframe.push({ symbol, interval: tf, error: String(error.message || error).slice(0, 160) });
    }
  }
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
  const combinedTrades = (wf.combinedTrades || 0) + byTimeframe.reduce((sum, row) => sum + (row.walkForward?.combinedTrades || 0), 0);
  const gate = researchGate({
    trades: Math.max(wf.combinedTrades || 0, rankingsBundle.rankings.reduce((sum, row) => sum + (row.trades || 0), 0)),
    profitFactor: wf.avgProfitFactor,
    targetTrades: RESEARCH_TRADE_TARGET,
    targetPf: RESEARCH_PF_TARGET,
  });
  const state = await store.update(current => {
    current.rankings = rankingsBundle.rankings;
    current.walkForward = wf;
    current.timeframeResearch = byTimeframe;
    current.multiSymbolResearch = multi.map(item => ({
      symbol: item.symbol,
      rankings: item.rankings,
      generatedAt: item.generatedAt,
    }));
    current.researchGate = gate;
    current.lastBacktestAt = rankingsBundle.generatedAt;
    for (const row of rankingsBundle.rankings) {
      current.strategies[row.strategyId] ??= { id: row.strategyId, enabled: true, disabledReason: "", liveTrades: 0, livePnl: 0 };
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
      `Research pass on ${symbol} across ${intervals.join(", ")}: primary ${primary.length} bars, ${rankingsBundle.rankings.length} strategies. ${gate.note}`,
    );
  });
  return {
    bars: primary.length,
    interval,
    rankings: rankingsBundle.rankings,
    walkForward: wf,
    timeframeResearch: byTimeframe,
    multiSymbol: multi.map(item => ({ symbol: item.symbol, rankings: item.rankings })),
    researchGate: gate,
    combinedTrades,
    state,
  };
}

export async function runPaperTick({ store, fetchImpl = fetch, now = new Date(), breadthBudgetMs } = {}) {
  const data = await fetchUniverse(fetchImpl, SYMBOLS);
  if((await store.read()).hostedBooks){
    for(const symbol of SYMBOLS){
      const bars=data.candles[symbol]||[],last=bars.at(-1)
      if(!last||!(last.openTime<=+now && +now<=last.closeTime && +now-last.openTime<3600000)){
        data.errors[symbol] ||= "Missing current hourly bar"
        data.candles[symbol]=[]
      }
    }
  }
  const agents = runAgentSuite(data.candles);
  const actions = [];
  let forwardPrepared = null;
  try {
    forwardPrepared = await prepareForwardUpdate({ store, fetchImpl, now });
  } catch {
    forwardPrepared = null;
  }
  let equityPack = null;
  let equityError = "";
  let breadthPrepared = null;
  try {
    const preview = await store.read();
    breadthPrepared = await prepareBreadthForward({ state: preview.breadthForward, fetchImpl, now, ...(Number.isFinite(breadthBudgetMs) ? { budgetMs: breadthBudgetMs } : {}) });
  } catch {
    breadthPrepared = { session: null, reason: "Breadth forward check failed. Books were left unchanged." };
  }
  try {
    const preview = await store.read();
    const index = Number(preview.equityFocusIndex) || 0;
    equityPack = await fetchEquityPack({
      fetchImpl,
      now,
      focus: EQUITY_SYMBOLS[index % EQUITY_SYMBOLS.length],
    });
    equityPack.focusIndex = index;
  } catch (error) {
    equityError = String(error.message || error).slice(0, 180);
  }

  const state = await store.update(current => {
    current.candlesCache = data.candles;
    current.lastDataAt = data.fetchedAt;
    current.lastTickAt = now.toISOString();
    current.paperQuotes=Object.fromEntries(SYMBOLS.map(symbol=>[symbol,data.candles[symbol]?.at(-1)?.close??null]));
    markPositions(current.portfolio, marksFrom(data.candles));

    const halt = riskHalt(current.portfolio, now);
    if (halt.halt) {
      pushActivity(current, halt.reason, "warn");
      actions.push({ type: "halt", reason: halt.reason });
      maybeMilestone(current, portfolioSnapshot(current.portfolio));
    }

    if (!halt.halt) for (const symbol of SYMBOLS) {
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

      const htfBars = downsample(bars, 4);
      const htf = htfBars.length >= 60 ? snapshot(htfBars) : null;
      const signals = evaluateStrategies(bars, { htf })
        .filter(signal => current.strategies[signal.strategyId]?.enabled !== false)
        .sort((a, b) => b.strength - a.strength);
      const best = signals[0];
      if (!best) {actions.push({type:"hold",symbol,reason:"No qualifying signal"});continue;}

      const liveStats = statsForStrategy(current.portfolio.closed || [], best.strategyId);
      if (shouldDisable(liveStats)) {
        current.strategies[best.strategyId].enabled = false;
        current.strategies[best.strategyId].disabledReason =
          `Auto-disabled from live paper stats PF=${liveStats.profitFactor?.toFixed?.(2) ?? "n/a"} trades=${liveStats.trades}`;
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

    try {
      if (equityPack) {
        current.equityFocusIndex = ((equityPack.focusIndex || 0) + 1) % EQUITY_SYMBOLS.length;
        const equity = applyEquityBook(current, equityPack, now);
        actions.push(...(equity.actions || []));
      } else if (equityError) {
        pushActivity(current, `US equity data skipped: ${equityError}. Crypto paper book continued.`, "warn");
      }
    } catch (error) {
      pushActivity(current, `US equity book skipped: ${String(error.message || error).slice(0, 180)}. Crypto paper book continued.`, "warn");
    }

    try {
      const forwarded = commitForward(current, forwardPrepared, now);
      if (forwarded.length) actions.push(...forwarded.map(item => ({ type: "forward", action: item.type, symbol: item.symbol })));
    } catch (error) {
      pushActivity(current, `Forward paper check skipped: ${String(error.message || error).slice(0, 160)}.`, "warn");
    }

    try {
      const breadth = commitBreadthForward(current, breadthPrepared, now);
      if (breadth.applied) pushActivity(current, `Forward breadth books marked through ${breadth.session}. Paper only. No rule was refit.`);
    } catch (error) {
      pushActivity(current, `Forward breadth check skipped: ${String(error.message || error).slice(0, 160)}.`, "warn");
    }

    current.tradeReview = reviewUnsuccessfulTrades(current.portfolio.closed || [], 12);
    current.observations.push({
      at: now.toISOString(),
      type: "paper_tick",
      actions,
      agents: { whale: agents.whale.connected, sentiment: agents.sentiment.connected },
      aiSpendUsed: false,
    });
    if (current.observations.length > 200) current.observations = current.observations.slice(-200);

    const snap = portfolioSnapshot(current.portfolio, marksFrom(data.candles));
    maybeMilestone(current, snap);
  });

  return {
    actions,
    portfolio: portfolioSnapshot(state.portfolio, marksFrom(data.candles)),
    equity: portfolioSnapshot(state.equityPortfolio || {}, equityMarks(state, now)),
    equityError: equityError || null,
    errors: data.errors,
    agents: { whale: agents.whale, sentiment: agents.sentiment },
    tradeReview: state.tradeReview || null,
    breadth: {
      realMoney: false,
      aiSpendCents: 0,
      status: state.breadthForward?.status || null,
      lastSession: state.breadthForward?.lastSession || null,
      books: (state.breadthForward?.books || []).map(book => ({ id: book.id, equity: book.equity, costs: book.costs })),
    },
    paperOnly: true,
    realMoney: false,
    aiSpendUsed: false,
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
  const unavailableSections = [];
  function optionalArtifact(section, read) {
    try { return read(); }
    catch (error) {
      if (!(error instanceof DashboardArtifactError)) throw error;
      const diagnostic = { section, asset: error.asset, reason: error.kind };
      unavailableSections.push(diagnostic);
      console.warn("Trading dashboard section unavailable", diagnostic);
      return null;
    }
  }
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
  const equitySnap = portfolioSnapshot(state.equityPortfolio || {}, equityMarks(state));
  const books = [
    bookComparison(state.portfolio, snap, state.candlesCache?.[CRYPTO_BENCHMARK], "Cryptocurrency", CRYPTO_BENCHMARK),
    bookComparison(state.equityPortfolio, equitySnap, state.equityCache?.daily?.[EQUITY_BENCHMARK], "US stocks and ETFs", EQUITY_BENCHMARK),
  ];
  return {
    isolation: state.isolation,
    realMoneyEnabled: false,
    portfolio: snap,
    equityPortfolio: equitySnap,
    books,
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
      equity: "nasdaq_public",
    },
    equityStrategies: state.equityStrategies || {},
    equityResearch: state.equityResearch || [],
    equityHistoryNote: state.equityHistoryNote || "US stock and ETF history comes from Nasdaq's public quote API. Only sessions that endpoint returns are stored.",
    equityLastDataAt: state.equityLastDataAt || null,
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
    timeframeResearch: state.timeframeResearch || [],
    multiSymbolResearch: state.multiSymbolResearch || [],
    tradeReview: state.tradeReview || reviewUnsuccessfulTrades(closed, 12),
    researchGate: state.researchGate || researchGate({
      trades: closed.length,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
      targetTrades: RESEARCH_TRADE_TARGET,
      targetPf: RESEARCH_PF_TARGET,
    }),
    lastTickAt: state.lastTickAt,
    lastDataAt: state.lastDataAt,
    lastBacktestAt: state.lastBacktestAt,
    aiSpendUsed: false,
    simulation: simulationDashboard(),
    history: optionalArtifact("history", historyIndex),
    breadthForward: optionalArtifact("forward", () => breadthPublic(state.breadthForward)),
    unavailableSections,
    simulationForward: state.simulationForward
      ? {
        realMoney: false,
        startedAt: state.simulationForward.startedAt,
        scoredThrough: state.simulationForward.scoredThrough,
        lastAttemptDay: state.simulationForward.lastAttemptDay,
        note: state.simulationForward.note,
        books: (state.simulationForward.books || []).map(book => ({
          id: book.id,
          label: book.label,
          cash: book.portfolio?.cash,
          startingCash: book.portfolio?.startingCash,
          open: book.portfolio?.positions?.length || 0,
          closed: book.portfolio?.closed?.length || 0,
        })),
      }
      : null,
  };
}
