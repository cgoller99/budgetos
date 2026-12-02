import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { emptyPortfolio } from "../lib/trading/broker.mjs";
import { passiveBuyHold } from "../lib/trading/backtest.mjs";
import { BOOK_CASH } from "../lib/trading/constants.mjs";
import { applyEquityBook, detectSplitFactor } from "../lib/trading/equityBook.mjs";
import { tradingDashboardModel } from "../lib/trading/engine.mjs";
import {
  aggregateRegularSession,
  fetchEquityDaily,
  parseNasdaqDaily,
  parseNasdaqDividends,
  parseNasdaqEarnings,
} from "../lib/trading/marketData.mjs";
import { isUsEquitySessionOpen, shouldFlattenDayTrade } from "../lib/trading/session.mjs";
import { emptyTradingState } from "../lib/trading/state.mjs";
import { createApp } from "../lib/app.mjs";

const OPEN = new Date("2026-12-01T15:00:00Z");
const CLOSED = new Date("2026-12-01T21:30:00Z");

function bar(symbol, sessionDate, close, open = close) {
  return {
    symbol,
    sessionDate,
    openTime: Date.parse(`${sessionDate}T14:30:00Z`),
    closeTime: Date.parse(`${sessionDate}T21:00:00Z`),
    open,
    high: Math.max(open, close) * 1.01,
    low: Math.min(open, close) * 0.99,
    close,
    volume: 1_000_000,
  };
}

test("US session clock blocks weekends, holidays, and the close", () => {
  assert.equal(isUsEquitySessionOpen(OPEN), true);
  assert.equal(isUsEquitySessionOpen(CLOSED), false);
  assert.equal(isUsEquitySessionOpen(new Date("2026-12-05T15:00:00Z")), false);
  assert.equal(isUsEquitySessionOpen(new Date("2026-01-01T15:00:00Z")), false);
  assert.equal(shouldFlattenDayTrade(new Date("2026-12-01T20:50:00Z")), true);
  assert.equal(shouldFlattenDayTrade(OPEN), false);
});

test("Nasdaq parsers keep only complete public rows", () => {
  const daily = parseNasdaqDaily({
    data: { tradesTable: { rows: [
      { date: "11/20/2026", open: "$100.00", high: "$110.00", low: "$99.00", close: "$105.50", volume: "1,200,000" },
      { date: "bad", open: "1", high: "1", low: "1", close: "1", volume: "1" },
    ] } },
  }, "AAPL");
  assert.equal(daily.length, 1);
  assert.equal(daily[0].sessionDate, "2026-11-20");
  assert.equal(daily[0].close, 105.5);
  assert.equal(daily[0].volume, 1200000);
  const dividends = parseNasdaqDividends({
    data: { dividends: { rows: [{ exOrEffDate: "11/07/2026", amount: "$0.27", type: "Cash", paymentDate: "11/12/2026" }] } },
  });
  assert.equal(dividends[0].amount, 0.27);
  const earnings = parseNasdaqEarnings({
    data: { earningsSurpriseTable: { rows: [{ dateReported: "11/2/2026" }] } },
  });
  assert.deepEqual(earnings, ["2026-11-02"]);
  const intraday = aggregateRegularSession([
    { x: Date.parse("2026-12-01T14:00:00Z"), y: 10 },
    { x: Date.parse("2026-12-01T15:02:00Z"), y: 11 },
    { x: Date.parse("2026-12-01T15:07:00Z"), y: 12 },
  ], "SPY");
  assert.equal(intraday.length, 2);
  assert.equal(intraday[0].open, 11);
  assert.equal(intraday[1].close, 12);
});

test("equity and crypto books stay separate $1,000 paper accounts", () => {
  const state = emptyTradingState(OPEN);
  assert.equal(state.portfolio.cash, 1000);
  assert.equal(state.equityPortfolio.cash, BOOK_CASH);
  assert.equal(state.equityPortfolio.costModel, "us-equity");
  assert.equal(state.realMoneyEnabled, false);
  state.portfolio.cash = 800;
  assert.equal(state.equityPortfolio.cash, 1000);
  assert.equal(state.equityStrategies["day:momentum"].enabled, true);
  assert.equal(state.equityStrategies["swing:mean_reversion"].enabled, true);
  assert.equal(state.equityStrategies["long:trend_following"].enabled, true);
  assert.equal(state.equityStrategies["day:mean_reversion"], undefined);
});

test("dividends, splits, earnings, and the close are applied on the equity book", () => {
  const state = emptyTradingState(OPEN);
  state.equityPortfolio.positions.push({
    id: "held",
    symbol: "AAPL",
    qty: 2,
    entryPrice: 400,
    stop: 380,
    strategyId: "swing:trend_following",
    feesPaid: 0,
  });
  const pack = {
    focus: "AAPL",
    daily: {
      AAPL: [bar("AAPL", "2026-11-30", 400), bar("AAPL", "2026-12-01", 102, 100)],
    },
    dividends: { AAPL: [{ exDate: "2026-12-01", amount: 0.27 }] },
    earnings: { AAPL: ["2026-12-01"] },
    intraday: {},
    historyNote: "fixture",
    source: "nasdaq_public",
    fetchedAt: OPEN.toISOString(),
  };
  const first = applyEquityBook(state, pack, OPEN, { trade: false });
  assert.ok(first.actions.some(item => item.type === "split" && item.factor === 4));
  assert.equal(state.equityPortfolio.positions[0].qty, 8);
  assert.equal(state.equityPortfolio.positions[0].entryPrice, 100);
  assert.ok(first.actions.some(item => item.type === "dividend"));
  assert.ok(Math.abs(state.equityPortfolio.cash - (1000 + 8 * 0.27)) < 1e-9);
  const again = applyEquityBook(state, pack, OPEN, { trade: false });
  assert.equal(again.actions.some(item => item.type === "dividend"), false);
  assert.equal(detectSplitFactor(100, 103), null);

  const earnings = emptyTradingState(OPEN);
  applyEquityBook(earnings, {
    ...pack,
    daily: { AAPL: [bar("AAPL", "2026-12-01", 100)] },
    dividends: {},
  }, OPEN);
  assert.ok(earnings.activity.some(item => /60 sessions|Earnings|No older prices/i.test(item.message)) || earnings.equityResearch.some(item => item.ok === false));
  assert.equal(earnings.equityPortfolio.positions.length, 0);

  const day = emptyTradingState(CLOSED);
  day.equityPortfolio.positions.push({
    id: "day",
    symbol: "MSFT",
    qty: 1,
    entryPrice: 100,
    stop: 90,
    strategyId: "day:momentum",
    feesPaid: 0,
  });
  applyEquityBook(day, {
    focus: "MSFT",
    daily: { MSFT: [bar("MSFT", "2026-11-30", 100), bar("MSFT", "2026-12-01", 101)] },
    dividends: {},
    earnings: {},
    intraday: {},
    fetchedAt: CLOSED.toISOString(),
  }, CLOSED);
  assert.equal(day.equityPortfolio.positions.length, 0);
  assert.ok(day.equityPortfolio.closed[0].exitReason.includes("Day session"));
});

test("passive benchmarks compare each book with the prices actually stored", () => {
  const bars = [bar("SPY", "2026-11-02", 100), bar("SPY", "2026-12-01", 110)];
  const bench = passiveBuyHold(bars, { startingCash: 1000, costModel: "us-equity" });
  assert.equal(bench.ok, true);
  assert.ok(bench.return > 0);
  assert.ok(bench.endEquity < 1100);
  const state = emptyTradingState(OPEN);
  state.equityCache.daily.SPY = bars;
  state.candlesCache.BTCUSDT = [bar("BTCUSDT", "2026-11-02", 100), bar("BTCUSDT", "2026-12-01", 90)];
  const dash = tradingDashboardModel(state);
  assert.equal(dash.books.length, 2);
  assert.equal(dash.books[0].portfolio.startingCash, 1000);
  assert.equal(dash.books[1].portfolio.startingCash, 1000);
  assert.equal(dash.realMoneyEnabled, false);
  assert.ok(dash.books[1].benchmark.return > 0);
  assert.ok(dash.books[1].excessReturn < 0);
  const equityOpen = emptyPortfolio(OPEN, { book: "equity", costModel: "us-equity" });
  const crypto = emptyPortfolio(OPEN);
  assert.ok(equityOpen.cash === crypto.cash);
});

test("live paper losses disable the equity strategy and the record sticks", () => {
  const state = emptyTradingState(OPEN);
  const bars = [];
  let price = 100;
  const start = Date.parse("2026-09-01T14:30:00Z");
  for (let i = 0; i < 70; i += 1) {
    const close = price * 1.003;
    const day = new Date(start + i * 86400000);
    bars.push({
      symbol: "AAPL",
      sessionDate: day.toISOString().slice(0, 10),
      openTime: day.getTime(),
      closeTime: day.getTime() + 6 * 3600 * 1000,
      open: price,
      high: close * 1.001,
      low: price * 0.999,
      close,
      volume: i === 69 ? 8000 : 1000,
    });
    price = close;
  }
  state.equityPortfolio.closed = Array.from({ length: 35 }, () => ({ strategyId: "swing:trend_following", pnl: -1 }));
  for (const strategy of Object.values(state.equityStrategies)) strategy.enabled = strategy.id === "swing:trend_following";
  applyEquityBook(state, {
    focus: "AAPL",
    daily: { AAPL: bars },
    dividends: {},
    earnings: {},
    intraday: {},
    fetchedAt: OPEN.toISOString(),
  }, OPEN);
  assert.equal(state.equityStrategies["swing:trend_following"].enabled, false);
  assert.match(state.equityStrategies["swing:trend_following"].disabledReason, /Auto-disabled/);
  assert.equal(state.equityPortfolio.positions.length, 0);
  assert.equal(state.equityResearch.some(item => item.horizon === "swing" && item.ok === false), true);
});

test("Nasdaq public daily bars are used when the free route answers", async () => {
  let bars = [];
  try {
    bars = await fetchEquityDaily({ symbol: "AAPL" });
  } catch (error) {
    assert.match(String(error.message), /Nasdaq|fetch|network|abort|timeout/i);
    return;
  }
  if (!bars.length) return;
  assert.ok(bars.at(-1).close > 0);
  assert.match(bars.at(-1).sessionDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(bars[0].source, "nasdaq_public");
});

test("emergency stop covers both paper books", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-equity-"));
  const app = createApp({
    dataDir: dir,
    tradingDir: join(dir, "trading"),
    env: {},
    now: () => OPEN.getTime(),
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });
  const access = { buxme: "required", userId: "owner-1" };
  const stopped = await app.handle(new Request("http://local/api/trading/control", {
    method: "POST",
    headers: { "content-type": "application/json", "x-jarvis-client": "dashboard" },
    body: JSON.stringify({ emergencyStop: true }),
  }), access);
  assert.equal(stopped.status, 200);
  const body = await stopped.json();
  assert.equal(body.realMoneyEnabled, false);
  assert.equal(body.dashboard.portfolio.emergencyStop, true);
  assert.equal(body.dashboard.equityPortfolio.emergencyStop, true);
  assert.equal(body.dashboard.books.length, 2);
});
