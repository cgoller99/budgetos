import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { normalizeKlines, fetchKlines } from "../lib/trading/marketData.mjs";
import { sma, rsi, snapshot } from "../lib/trading/indicators.mjs";
import { emptyPortfolio, openLong, closePosition, portfolioSnapshot } from "../lib/trading/broker.mjs";
import { riskHalt, sizeLong, equity } from "../lib/trading/risk.mjs";
import { evaluateStrategies } from "../lib/trading/strategies.mjs";
import { runBacktest, walkForward, compareStrategies } from "../lib/trading/backtest.mjs";
import { createTradingStore } from "../lib/trading/state.mjs";
import { runPaperTick, runResearchPass, tradingDashboardModel } from "../lib/trading/engine.mjs";
import { STARTING_CASH, RISK_PER_TRADE, DAILY_LOSS_LIMIT, MAX_DRAWDOWN } from "../lib/trading/constants.mjs";
import { createApp } from "../lib/app.mjs";

function synthBars(symbol, count = 300, start = 1_700_000_000_000) {
  const bars = [];
  let price = symbol === "ETHUSDT" ? 2000 : symbol === "SOLUSDT" ? 100 : 40000;
  for (let i = 0; i < count; i += 1) {
    // Deterministic wave + drift — not a claim of profitability
    const wave = Math.sin(i / 8) * (price * 0.01) + Math.cos(i / 23) * (price * 0.006);
    const open = price;
    const close = price + wave * 0.2 + (i % 17 === 0 ? price * 0.012 : 0);
    const high = Math.max(open, close) * 1.002;
    const low = Math.min(open, close) * 0.998;
    bars.push({
      symbol,
      openTime: start + i * 3600_000,
      open,
      high,
      low,
      close,
      volume: 100 + (i % 40) * 3 + (i % 19 === 0 ? 400 : 0),
      closeTime: start + i * 3600_000 + 3599_000,
      source: "fixture",
    });
    price = close;
  }
  return bars;
}

test("risk constants match the paper mandate", () => {
  assert.equal(STARTING_CASH, 1000);
  assert.equal(RISK_PER_TRADE, 0.005);
  assert.equal(DAILY_LOSS_LIMIT, 0.03);
  assert.equal(MAX_DRAWDOWN, 0.10);
});

test("indicators refuse look-ahead by using only provided suffix", () => {
  const values = Array.from({ length: 30 }, (_, i) => i + 1);
  assert.equal(sma(values, 5), (26 + 27 + 28 + 29 + 30) / 5);
  assert.ok(rsi(values, 14) != null);
});

test("paper broker applies fees and never enables real money", () => {
  const portfolio = emptyPortfolio();
  assert.equal(portfolio.realMoneyDisabled, true);
  assert.equal(portfolio.cash, 1000);
  const opened = openLong(portfolio, {
    symbol: "BTCUSDT",
    mid: 50000,
    stopDistance: 1000,
    strategyId: "momentum",
    reason: "test",
  });
  assert.equal(opened.ok, true);
  assert.ok(portfolio.cash < 1000);
  assert.ok(opened.position.entryPrice > 50000); // spread+slippage
  const closed = closePosition(portfolio, { positionId: opened.position.id, mid: 51000, reason: "test exit" });
  assert.equal(closed.ok, true);
  assert.equal(closed.closed.paper, true);
  assert.ok(closed.closed.exitPrice < 51000);
});

test("risk halt engages on emergency stop and drawdown", () => {
  const portfolio = emptyPortfolio();
  portfolio.emergencyStop = true;
  assert.equal(riskHalt(portfolio).halt, true);
  portfolio.emergencyStop = false;
  portfolio.peakEquity = 1000;
  portfolio.cash = 850;
  assert.equal(riskHalt(portfolio).halt, true);
  const sized = sizeLong({ portfolio: emptyPortfolio(), price: 100, stopDistance: 2 });
  assert.ok(sized.qty > 0);
  assert.ok(sized.notional <= 1000);
});

test("backtest is chronological and reports uncertainty honestly", () => {
  const bars = synthBars("BTCUSDT", 400);
  const result = runBacktest({ bars });
  assert.equal(result.ok, true);
  assert.ok(result.trades >= 0);
  assert.match(result.uncertainty, /provisional|Too few|500-trade/i);
  const wf = walkForward({ bars, foldBars: 120, stepBars: 60 });
  assert.equal(wf.ok, true);
  assert.ok(wf.folds.length >= 1);
  const compare = compareStrategies(bars);
  assert.equal(compare.rankings.length, 7);
});

test("strategy evaluation needs enough history", () => {
  assert.deepEqual(evaluateStrategies(synthBars("BTCUSDT", 20)), []);
  const signals = evaluateStrategies(synthBars("BTCUSDT", 120));
  assert.ok(Array.isArray(signals));
});

test("trading store stays isolated on disk", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-trading-"));
  const store = createTradingStore({ directory: dir });
  const state = await store.update(current => {
    current.portfolio.cash = 999;
  });
  assert.equal(state.realMoneyEnabled, false);
  assert.equal(state.portfolio.cash, 999);
  assert.match(state.isolation, /isolated from Buxme/i);
  assert.equal(store.file.includes("trading-state.json"), true);
});

test("paper tick with fixture fetch mutates only trading store", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-trading-"));
  const store = createTradingStore({ directory: dir });
  const bars = {
    BTCUSDT: synthBars("BTCUSDT", 200),
    ETHUSDT: synthBars("ETHUSDT", 200),
    SOLUSDT: synthBars("SOLUSDT", 200),
  };
  const fetchImpl = async url => {
    const symbol = String(url).match(/symbol=([A-Z]+)/)?.[1];
    const rows = (bars[symbol] || []).slice(-120).map(bar => [
      bar.openTime, bar.open, bar.high, bar.low, bar.close, bar.volume, bar.closeTime,
    ]);
    return { ok: true, json: async () => rows };
  };
  const tick = await runPaperTick({ store, fetchImpl, now: new Date("2026-12-01T18:00:00Z") });
  assert.equal(tick.paperOnly, true);
  assert.equal(tick.realMoney, false);
  assert.equal(tick.portfolio.startingCash, 1000);
  const dash = tradingDashboardModel(await store.read());
  assert.equal(dash.realMoneyEnabled, false);
  assert.ok(dash.candles.BTCUSDT?.length);
});

test("Jarvis trading API is auth-gated and paper-only", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-app-"));
  const app = createApp({
    dataDir: dir,
    tradingDir: join(dir, "trading"),
    env: {},
    now: () => Date.parse("2026-12-01T18:00:00Z"),
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ([]) }),
  });
  const denied = await app.handle(new Request("http://local/api/trading/state"));
  assert.equal(denied.status, 401);
  const access = { buxme: "required", userId: "owner-1" };
  const ok = await app.handle(new Request("http://local/api/trading/state"), access);
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.realMoneyEnabled, false);
  assert.equal(body.portfolio.startingCash, 1000);
  assert.match(body.isolation, /paper-only|isolated/i);
});

test("live Binance public klines ingest when network allows", async () => {
  let rows;
  try {
    rows = await fetchKlines({ symbol: "BTCUSDT", limit: 50 });
  } catch (error) {
    assert.match(String(error.message), /Market data unavailable|empty|fetch|network|abort|451/i);
    return;
  }
  assert.ok(rows.length >= 10);
  assert.match(rows[0].source, /binance/);
  assert.ok(rows.at(-1).close > 0);
  const snap = snapshot(rows);
  assert.ok(snap.close > 0);
});

test("normalizeKlines drops corrupt rows", () => {
  const rows = normalizeKlines([
    [1, "1", "2", "0.5", "1.5", "10", 2],
    [2, "bad", "2", "1", "1.5", "10", 3],
  ], "BTCUSDT");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].close, 1.5);
});

test("research pass ranks strategies on fixture history", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-trading-"));
  const store = createTradingStore({ directory: dir });
  const universe = {
    BTCUSDT: synthBars("BTCUSDT", 1200),
    ETHUSDT: synthBars("ETHUSDT", 800),
    SOLUSDT: synthBars("SOLUSDT", 800),
  };
  const fetchImpl = async url => {
    const text = String(url);
    const symbol = text.match(/symbol=([A-Z0-9]+)/)?.[1] || "BTCUSDT";
    const end = Number(text.match(/endTime=(\d+)/)?.[1] || Date.now());
    const bars = universe[symbol] || universe.BTCUSDT;
    const slice = bars.filter(bar => bar.openTime <= end).slice(-500);
    return {
      ok: true,
      status: 200,
      json: async () => slice.map(bar => [bar.openTime, bar.open, bar.high, bar.low, bar.close, bar.volume, bar.closeTime]),
    };
  };
  const result = await runResearchPass({
    store,
    fetchImpl,
    symbol: "BTCUSDT",
    interval: "15m",
    bars: 900,
  });
  assert.ok(result.bars >= 100);
  assert.equal(result.rankings.length, 7);
  assert.ok(result.walkForward.ok);
  assert.ok(Array.isArray(result.timeframeResearch));
  assert.equal(result.researchGate.preliminaryOnly, true);
});

test("trade review records lessons without claiming edge", async () => {
  const { reviewUnsuccessfulTrades, researchGate } = await import("../lib/trading/review.mjs");
  const review = reviewUnsuccessfulTrades([
    { id: "1", symbol: "BTCUSDT", strategyId: "momentum", pnl: -5, reason: "Stop loss", closedAt: new Date().toISOString() },
  ]);
  assert.equal(review.reviewed, 1);
  assert.match(review.losers[0].lesson, /Stopped out/i);
  const gate = researchGate({ trades: 40, profitFactor: 0.4 });
  assert.equal(gate.preliminaryOnly, true);
});
