import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildPanel, precompute, simulate, searchTraining, indexAt, parseBreadthSpec,
  excessTest, benjaminiHochberg, bonferroni, gridSize, passiveHold, scaleCurve,
} from "../lib/trading/breadthEngine.mjs";

function bars(start, prices, volume = 1_000_000) {
  return prices.map((close, index) => {
    const time = start + index * 86400000;
    const open = index === 0 ? close : prices[index - 1];
    return [time, open, Math.max(open, close) * 1.01, Math.min(open, close) * 0.99, close, volume];
  });
}

function panel() {
  const start = Date.parse("2018-01-01T00:00:00Z");
  const fast = [];
  const slow = [];
  const flat = [];
  let a = 10;
  let b = 10;
  let c = 10;
  for (let i = 0; i < 420; i += 1) {
    a *= 1.004;
    b *= 1.0004;
    c *= i % 40 < 20 ? 1.002 : 0.998;
    fast.push(a);
    slow.push(b);
    flat.push(c);
  }
  return buildPanel([
    { symbol: "FAST", sector: "Tech", cap: "large", asset: "stock", bars: bars(start, fast, 5_000_000) },
    { symbol: "SLOW", sector: "Tech", cap: "large", asset: "stock", bars: bars(start, slow, 4_000_000) },
    { symbol: "FLAT", sector: "Other", cap: "small", asset: "stock", bars: bars(start, flat, 100_000) },
    { symbol: "SPY", sector: "Index", cap: "etf", asset: "etf", bars: bars(start, slow, 9_000_000) },
  ], { assetClass: "equity" });
}

test("momentum prefers the faster stock and stays inside the cash", () => {
  const prepared = precompute(panel());
  const cut = indexAt(prepared.panel, Date.parse("2019-01-01T00:00:00Z"));
  const result = simulate(prepared, {
    signal: "momentum", lookback: 20, hold: 5, topK: 1, regime: "any",
    liquidity: "any", cap: "any", stopPct: 0, minScore: 0, gross: 1,
  }, 30, cut, { recordTrades: true });
  assert.ok(result.ending > 10000);
  assert.ok(result.trades >= 1);
  assert.ok(result.avgExposure <= 1.001);
  assert.ok(result.tradeLog.some(trade => trade.symbol === "FAST"));
  assert.equal(result.tradeLog.some(trade => trade.symbol === "FLAT"), false);
});

test("a future price change does not change a training result", () => {
  const source = panel();
  const prepared = precompute(source);
  const cut = indexAt(source, Date.parse("2019-01-01T00:00:00Z"));
  const spec = { signal: "momentum", lookback: 20, hold: 20, topK: 1, regime: "any", liquidity: "any", cap: "any", stopPct: 0, minScore: 0, gross: 1 };
  const before = simulate(prepared, spec, 40, cut).ending;
  source.close[0][cut] = 1;
  source.open[0][cut] = 1;
  source.high[0][cut] = 1;
  source.low[0][cut] = 1;
  const after = simulate(precompute(source), spec, 40, cut).ending;
  assert.equal(after, before);
  assert.ok(before > 10000 && before < 80000);
});

test("gross above one is clamped and a stop can exit", () => {
  const prepared = precompute(panel());
  const cut = indexAt(prepared.panel, Date.parse("2019-01-01T00:00:00Z"));
  const loose = simulate(prepared, { signal: "momentum", lookback: 20, hold: 60, topK: 1, regime: "any", liquidity: "any", cap: "any", stopPct: 0, minScore: 0, gross: 5 }, 40, cut);
  const stopped = simulate(prepared, { signal: "momentum", lookback: 20, hold: 60, topK: 1, regime: "any", liquidity: "any", cap: "any", stopPct: 0.05, minScore: 0, gross: 1 }, 40, cut, { recordTrades: true });
  assert.ok(loose.ending > 10000);
  assert.ok(stopped.trades >= 1);
  assert.ok(stopped.tradeLog.some(trade => trade.reason === "stop" || trade.reason === "end"));
});

test("the search counts the full grid and locks a training rule", () => {
  assert.equal(gridSize(), 276480);
  const prepared = precompute(panel());
  const cut = indexAt(prepared.panel, Date.parse("2019-01-01T00:00:00Z"));
  const found = searchTraining(prepared, { start: 40, end: cut });
  assert.equal(found.simulations > 276480, true);
  assert.ok(found.winner.spec.gross <= 1);
  assert.ok(found.winner.trades >= 8);
});

test("a sub-five-dollar spike is left alone and a cut-off reply still parses", () => {
  const start = Date.parse("2018-01-01T00:00:00Z");
  const prices = [];
  let price = 0.4;
  for (let i = 0; i < 160; i += 1) {
    price *= 1.01;
    prices.push(price);
  }
  const prepared = precompute(buildPanel([
    { symbol: "PENNY", sector: "Other", cap: "small", asset: "stock", bars: bars(start, prices, 20_000_000) },
    { symbol: "FAST", sector: "Tech", cap: "large", asset: "stock", bars: bars(start, prices.map((_, index) => 20 * (1 + index / 1000)), 2_000_000) },
    { symbol: "SPY", sector: "Index", cap: "etf", asset: "etf", bars: bars(start, prices.map(() => 100), 5_000_000) },
  ]));
  const result = simulate(prepared, { signal: "momentum", lookback: 20, hold: 5, topK: 1, regime: "any", liquidity: "any", cap: "any", stopPct: 0, minScore: 0, gross: 1 }, 30, 140, { recordTrades: true });
  assert.equal(result.tradeLog.some(trade => trade.symbol === "PENNY"), false);
  const cutOff = parseBreadthSpec('{"market":"stocks","rank":"momentum","lookback":60,"holdBars":20,"names":20,"regime":"risk_on","liquidity":"liquid","cap":"any","stopLoss":0.15,"minScore":0.05,"invested":0.75,"note":"cut off');
  assert.equal(cutOff.signal, "momentum");
  assert.equal(cutOff.gross, 0.75);
});

test("parsers, passive exposure, and multiple testing stay defined", () => {
  const spec = parseBreadthSpec('note {"market":"stocks","rank":"relative_strength","lookback":18,"holdBars":7,"names":6,"regime":"risk_on","liquidity":"very_liquid","cap":"small","stopLoss":0.07,"minScore":0.04,"invested":0.6,"note":"rising names"}');
  assert.equal(spec.signal, "relative_strength");
  assert.equal(spec.lookback, 20);
  assert.equal(spec.hold, 5);
  assert.equal(spec.topK, 5);
  assert.equal(spec.gross, 0.5);
  assert.equal(parseBreadthSpec("no json"), null);
  const source = panel();
  const held = passiveHold(source, [0, 1], 40, 200);
  assert.equal(scaleCurve(held.curve, 0.5).at(-1) < held.ending, true);
  const excess = excessTest(Array.from({ length: 80 }, () => 0.001), Array.from({ length: 80 }, () => 0));
  assert.ok(excess.pValue < 0.05);
  const adjusted = benjaminiHochberg([0.01, 0.2, null]);
  assert.ok(adjusted[0] <= adjusted[1]);
  assert.equal(bonferroni(0.02, 10), 0.2);
});

test("a blocked winner is skipped and a name cap lowers exposure", () => {
  const prepared = precompute(panel());
  const spec = { signal: "momentum", lookback: 20, hold: 20, topK: 1, regime: "any", liquidity: "any", cap: "any", stopPct: 0, minScore: 0, gross: 1 };
  const blocked = simulate(prepared, { ...spec, blockSymbols: ["FAST"] }, 40, 200, { recordTrades: true });
  assert.equal(blocked.tradeLog.some(trade => trade.symbol === "FAST"), false);
  assert.ok(blocked.trades >= 1);
  const capped = simulate(prepared, { ...spec, maxNameWeight: 0.1 }, 40, 200);
  const full = simulate(prepared, spec, 40, 200);
  assert.ok(capped.avgExposure < 0.2);
  assert.ok(capped.avgExposure > 0.05);
  assert.ok(full.ending > capped.ending);
});

test("a drawdown brake can be overshot and then stays in cash", () => {
  const start = Date.parse("2018-01-01T00:00:00Z");
  const prices = [];
  let price = 30;
  for (let i = 0; i < 80; i += 1) {
    price *= 1.004;
    prices.push(price);
  }
  const crashed = price * 0.6;
  prices.push(crashed);
  prices.push(crashed * 0.6);
  prices.push(crashed * 0.6);
  const prepared = precompute(buildPanel([
    { symbol: "FALL", sector: "Tech", cap: "large", asset: "stock", bars: bars(start, prices, 2_000_000) },
    { symbol: "SPY", sector: "Index", cap: "etf", asset: "etf", bars: bars(start, prices.map(() => 100), 5_000_000) },
  ]));
  const spec = { signal: "momentum", lookback: 20, hold: 60, topK: 1, regime: "any", liquidity: "any", cap: "any", stopPct: 0, minScore: 0, gross: 1 };
  const loose = simulate(prepared, spec, 30, prices.length, { recordTrades: true });
  const stopped = simulate(prepared, { ...spec, drawdownBrake: 0.1 }, 30, prices.length, { recordTrades: true });
  assert.ok(stopped.brake);
  assert.ok(stopped.brake.overshoot > 0.2);
  assert.ok(stopped.maxDrawdown > 0.1);
  assert.ok(stopped.ending > loose.ending);
  assert.ok(stopped.tradeLog.some(trade => trade.reason === "brake"));
});

test("inverse volatility gives the calmer stock more dollars", () => {
  const start = Date.parse("2018-01-01T00:00:00Z");
  const calm = [];
  const wild = [];
  let calmPrice = 40;
  let wildPrice = 40;
  for (let i = 0; i < 160; i += 1) {
    calmPrice *= 1.002;
    wildPrice *= i % 2 === 0 ? 1.08 : 0.94;
    calm.push(calmPrice);
    wild.push(wildPrice);
  }
  const prepared = precompute(buildPanel([
    { symbol: "CALM", sector: "Tech", cap: "large", asset: "stock", bars: bars(start, calm, 3_000_000) },
    { symbol: "WILD", sector: "Tech", cap: "large", asset: "stock", bars: bars(start, wild, 3_000_000) },
    { symbol: "SPY", sector: "Index", cap: "etf", asset: "etf", bars: bars(start, calm.map(() => 100), 5_000_000) },
  ]));
  const result = simulate(prepared, {
    signal: "momentum", lookback: 20, hold: 80, topK: 2, regime: "any", liquidity: "any", cap: "any", stopPct: 0, minScore: 0, gross: 1, weighting: "inverse_vol",
  }, 40, 150, { recordTrades: true });
  const calmEntry = result.tradeLog.find(trade => trade.symbol === "CALM");
  const wildEntry = result.tradeLog.find(trade => trade.symbol === "WILD");
  assert.ok(calmEntry && wildEntry);
  assert.ok(calmEntry.entryDollars > wildEntry.entryDollars);
});

test("the consistency pass does not call a model or send an order", () => {
  const source = readFileSync(new URL("../scripts/run-consistency.mjs", import.meta.url), "utf8");
  const build = readFileSync(new URL("../../../package.json", import.meta.url), "utf8");
  assert.equal(source.includes("chat/completions"), false);
  assert.equal(source.includes("placeLiveOrder"), false);
  assert.equal(source.includes("realMoney: false"), true);
  assert.equal(build.includes("run-consistency.mjs"), false);
});
