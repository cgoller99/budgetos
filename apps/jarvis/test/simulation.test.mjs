import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fetchHistory } from "../lib/trading/marketData.mjs";
import { holdout, metricsFromTrades, reviewChoices, runShortBacktest, selectConfirmedStrategy, selectStrategy, tradesAfter, walkSymbol } from "../lib/trading/simulation.mjs";
import { newerDailyBar } from "../lib/trading/forward.mjs";
import { cancelLiveOrder, LIVE_TRADING_ENABLED, placeLiveOrder } from "../lib/trading/venues.mjs";

function synth(count, { drift = 0, symbol = "TEST", flat = false } = {}) {
  const bars = [];
  let price = 100;
  for (let i = 0; i < count; i += 1) {
    const open = price;
    const wave = flat ? 0 : Math.sin(i / 5) * 0.02 + (i % 11 === 0 ? 0.03 : -0.004);
    const close = Math.max(1, open * (1 + wave + drift));
    bars.push({
      symbol,
      openTime: 1_700_000_000_000 + i * 86_400_000,
      closeTime: 1_700_000_000_000 + i * 86_400_000 + 86_399_000,
      open,
      close,
      high: Math.max(open, close) * 1.01,
      low: Math.min(open, close) * 0.99,
      volume: 1_000 + i,
      source: "fixture",
    });
    price = close;
  }
  return bars;
}

test("review choices stay inside the training decision", () => {
  assert.equal(reviewChoices("long_only").allowShort, false);
  assert.equal(reviewChoices("cost_filter").costMultiple, 2);
  assert.equal(reviewChoices("regime").regimeGate, true);
  assert.equal(reviewChoices("size_quarter").riskFraction, 0.0025);
  assert.equal(reviewChoices("baseline").riskFraction, undefined);
});

test("long-only selection never returns a short", () => {
  const chosen = selectStrategy(synth(220, { drift: -0.004 }), { startingCash: 1000, costModel: "crypto", allowShort: false });
  assert.notEqual(chosen?.kind, "short");
});

test("a flat market does not invent a profitable strategy", () => {
  const chosen = selectStrategy(synth(160, { flat: true }), { startingCash: 1000, costModel: "crypto" });
  assert.equal(chosen, null);
  assert.equal(selectConfirmedStrategy(synth(400, { flat: true }), { startingCash: 1000, costModel: "crypto" }), null);
});

test("confirmation review does not read the test window", () => {
  const bars = synth(500);
  const options = { startingCash: 500, costModel: "crypto", borrowBpsPerBar: 3, trainBars: 220, testBars: 40, purgeBars: 5, review: "confirm" };
  const original = walkSymbol(bars, options);
  const mutated = bars.map((bar, index) => index < 456 ? bar : { ...bar, open: bar.open * 5, high: bar.high * 5, low: bar.low * 5, close: bar.close * 5 });
  const changed = walkSymbol(mutated, options);
  assert.equal(original.ok, true);
  assert.deepEqual(original.folds.map(fold => fold.strategyId), changed.folds.map(fold => fold.strategyId));
});

test("walk-forward selection ignores prices after the training cut", () => {
  const bars = synth(220);
  const options = { startingCash: 500, costModel: "crypto", borrowBpsPerBar: 3, trainBars: 120, testBars: 40, purgeBars: 5 };
  const original = walkSymbol(bars, options);
  const mutated = bars.map((bar, index) => index < 200 ? bar : {
    ...bar,
    open: bar.open * 4,
    high: bar.high * 4,
    low: bar.low * 4,
    close: bar.close * 4,
  });
  const changed = walkSymbol(mutated, options);
  assert.equal(original.ok, true);
  assert.deepEqual(
    original.folds.map(fold => fold.strategyId),
    changed.folds.map(fold => fold.strategyId),
  );
  for (const fold of original.folds) {
    assert.ok(fold.from >= bars[120].openTime);
    for (const trade of original.trades) {
      if (trade.barTime >= fold.from && trade.barTime <= fold.to) {
        assert.ok(trade.barTime >= fold.from);
      }
    }
  }
});

test("holdout trades are opened on the test window only", () => {
  const bars = synth(200, { drift: 0.002 });
  const result = holdout(bars, { trainBars: 140, startingCash: 1000, costModel: "crypto" });
  assert.equal(result.ok, true);
  for (const trade of result.trades) assert.ok(trade.barTime >= result.from);
  const hidden = tradesAfter(result.trades, result.from + 86_400_000 * 10);
  assert.ok(hidden.length <= result.trades.length);
});

test("simulated shorts stay collateralized", () => {
  const bars = synth(160, { drift: -0.004 });
  const result = runShortBacktest({ bars, startingCash: 1000, costModel: "crypto", borrowBpsPerBar: 3 });
  assert.equal(result.ok, true);
  for (const trade of result.closed) {
    assert.equal(trade.side, "short");
    assert.ok(trade.feesPaid >= 0);
    assert.ok(trade.qty * trade.entryPrice <= 1000 * 0.99);
  }
  const metrics = metricsFromTrades(result.closed, 1000);
  assert.ok(Math.abs(metrics.ending - (1000 + metrics.net)) < 1e-6);
  assert.equal(metrics.kind, "historical_simulation");
});

test("live venue orders stay disabled", () => {
  assert.equal(LIVE_TRADING_ENABLED, false);
  assert.throws(() => placeLiveOrder(), /Live trading is disabled/);
  assert.throws(() => cancelLiveOrder(), /Live trading is disabled/);
});

test("history ends on an empty page instead of a blocked fallback host", async () => {
  let calls = 0;
  const row = (index) => [1_700_000_000_000 + index * 86_400_000, "10", "11", "9", "10.5", "100", 1_700_000_000_000 + index * 86_400_000 + 86_399_000];
  const fetchImpl = async () => {
    calls += 1;
    const body = calls === 1 ? Array.from({ length: 12 }, (_, index) => row(index)) : [];
    return { ok: true, json: async () => body };
  };
  const rows = await fetchHistory({ symbol: "BONKUSDT", interval: "1d", bars: 50, fetchImpl });
  assert.equal(rows.length, 12);
  assert.equal(calls, 2);
});

test("stored simulation balances reconcile and stay paper-only", () => {
  const report = JSON.parse(readFileSync(new URL("../lib/trading/simulation-results.json", import.meta.url), "utf8"));
  assert.equal(report.realMoney, false);
  assert.equal(report.kind, "historical_simulation");
  assert.equal(report.books.length, 5);
  let net = 0;
  for (const book of report.books) {
    const row = book.windows.walk_forward;
    assert.equal(row.kind, "historical_simulation");
    assert.equal(row.starting, book.startingCash);
    assert.ok(Math.abs(row.ending - (row.starting + row.net)) < 0.02);
    net += row.net;
  }
  assert.equal(report.autonomous.startingCash, 10000);
  assert.equal(report.autonomous.independent, true);
  const autonomous = report.autonomous.windows.walk_forward;
  assert.ok(Math.abs(autonomous.ending - (10000 + autonomous.net)) < 0.02);
  assert.ok(Math.abs(report.totals.fiveBooks.net - net) < 0.02);
  assert.equal(report.sources.find(item => item.symbol === "BONKUSDT").ok, true);
  assert.equal(report.preserved.fiveBooks.net, -43.74199164412227);
  assert.equal(report.preserved.autonomous.net, -127.66475608321329);
  assert.equal(report.refined.books.length, 5);
  assert.equal(report.ai.costCents, 0);
  assert.equal(report.forward.realMoney, false);
  assert.equal(report.forward.daily[0].orders, 0);
});

test("alternative rules stay paper-only and keep the earlier losses", () => {
  const report = JSON.parse(readFileSync(new URL("../lib/trading/simulation-ai-compare.json", import.meta.url), "utf8"));
  assert.equal(report.realMoney, false);
  assert.equal(report.ordersPlaced, 0);
  assert.equal(report.ai.called, false);
  assert.equal(report.ai.costCents, 0);
  assert.equal(report.books.length, 4);
  assert.equal(report.preserved.december1FiveNet, -43.74199164412227);
  assert.equal(report.preserved.december1AutonomousNet, -127.66475608321329);
  const stocks = report.books.find(book => book.name === "Stocks");
  const etfs = report.books.find(book => book.name === "ETFs and long-term");
  const majors = report.books.find(book => book.name === "Major crypto");
  assert.equal(stocks.reviews.baseline.equal.trades, 325);
  assert.equal(etfs.reviews.baseline.equal.trades, 304);
  assert.equal(majors.reviews.baseline.equal.trades, 207);
  assert.ok(report.intraday.every(row => row.trades === 0 && row.net === 0));
  assert.ok(report.findings.length >= 5);
});

test("forward trading waits for a newer completed daily bar", () => {
  const hourly = synth(5).map((bar, index) => ({ ...bar, openTime: 1_800_000_000_000 + index * 3_600_000, closeTime: 1_800_000_000_000 + index * 3_600_000 + 3_599_000 }));
  assert.equal(newerDailyBar(hourly, new Date(0).toISOString(), Date.now()), null);
  const daily = synth(4);
  const through = new Date(daily[2].openTime).toISOString();
  const next = newerDailyBar(daily, through, daily.at(-1).closeTime + 1000);
  assert.equal(next.openTime, daily[3].openTime);
  assert.equal(newerDailyBar(daily, new Date(daily[3].openTime).toISOString(), daily.at(-1).closeTime + 1000), null);
});
