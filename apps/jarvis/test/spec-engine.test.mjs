import assert from "node:assert/strict";
import test from "node:test";
import {
  expandCandidates,
  parseLock,
  parseSpec,
  precomputeSymbol,
  runPortfolio,
  windowProfile,
  scoreSpec,
  searchTraining,
  signalAt,
  snapSpec,
} from "../lib/trading/specEngine.mjs";

function bars(symbol, count, priceAt, start = Date.parse("2023-01-01T00:00:00.000Z")) {
  const day = 24 * 60 * 60 * 1000;
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const close = priceAt(i);
    out.push({
      symbol,
      openTime: start + i * day,
      closeTime: start + i * day + day - 1,
      open: i === 0 ? close : priceAt(i - 1),
      high: close * 1.01,
      low: close * 0.99,
      close,
    });
  }
  return out;
}

function series(symbol, rows, costModel = "us-equity") {
  return new Map([[symbol, { prep: precomputeSymbol(rows), cost: costModel === "crypto" ? { fee: 10, sell: 10, slip: 5, spread: 4, borrow: 3 } : { fee: 1, sell: 1.278, slip: 2, spread: 2, borrow: 0.3 }, liquidityBps: 0, dividends: [], costModel }]]);
}

const spec = {
  coreSymbols: [],
  activeSymbols: ["SPY"],
  coreWeight: 0,
  side: "long",
  entry: "trend",
  fast: 10,
  slow: 50,
  hold: 120,
  stopAtr: 0,
  rsi: 35,
};

test("a requested utilization above 100 percent is not deployed", () => {
  const map = series("SPY", bars("SPY", 180, i => 100 + i));
  const result = runPortfolio(map, spec, { from: 0, to: Date.parse("2024-01-01T00:00:00.000Z"), cash: 10000, utilization: 2 });
  assert.equal(result.entryGross, 1);
  assert.ok(result.net > 0);
});

test("a 25 percent book cannot deploy the rest of the cash", () => {
  const map = series("SPY", bars("SPY", 180, i => 100 + i));
  const result = runPortfolio(map, spec, { from: 0, to: Date.parse("2024-01-01T00:00:00.000Z"), cash: 10000, utilization: 0.25 });
  assert.ok(result.entryGross <= 0.25);
  const full = runPortfolio(map, spec, { from: 0, to: Date.parse("2024-01-01T00:00:00.000Z"), cash: 10000, utilization: 1 });
  assert.ok(result.net < full.net);
});

test("a later price cannot change an earlier signal", () => {
  const left = bars("SPY", 160, i => 100 + i * 0.2);
  const right = left.map((bar, index) => index < 120 ? bar : { ...bar, close: 50, high: 51, low: 49, open: 50 });
  const specRow = snapSpec(spec, ["SPY"]);
  const a = precomputeSymbol(left);
  const b = precomputeSymbol(right);
  assert.equal(signalAt(a, 100, specRow), signalAt(b, 100, specRow));
});

test("training search does not read prices after the cut", () => {
  const symbol = "SPY";
  const rising = bars(symbol, 220, i => 80 + i);
  const cut = rising[159].openTime;
  const crashed = rising.map((bar, index) => index < 160 ? bar : { ...bar, open: 10, close: 10, high: 11, low: 9 });
  const allowed = [symbol];
  const locked = snapSpec(spec, allowed);
  const first = searchTraining(series(symbol, rising), locked, { from: rising[0].openTime, to: cut, cash: 5000 });
  const second = searchTraining(series(symbol, crashed), locked, { from: rising[0].openTime, to: cut, cash: 5000 });
  assert.equal(first.winner.id, second.winner.id);
  assert.equal(Math.round(first.winner.trainNet), Math.round(second.winner.trainNet));
  assert.ok(first.simulations >= 3000);
});

test("the scored book reports both passive benchmarks", () => {
  const map = series("SPY", bars("SPY", 200, i => 100 + i));
  const scored = scoreSpec(map, snapSpec({ ...spec, coreSymbols: ["SPY"], activeSymbols: [], coreWeight: 1 }, ["SPY"]), {
    from: Date.parse("2023-01-01T00:00:00.000Z"),
    to: Date.parse("2024-01-01T00:00:00.000Z"),
    cash: 10000,
    utilization: 1,
  });
  assert.ok(scored.fullyInvestedNet > 0);
  assert.ok(Math.abs(scored.net - scored.fullyInvestedNet) / scored.fullyInvestedNet < 0.05);
});

test("one long round trip keeps the price change after costs", () => {
  const cost = { fee: 1, sell: 1.278, slip: 2, spread: 2, borrow: 0.3 };
  const rows = bars("SPY", 80, () => 100);
  rows[79] = { ...rows[79], close: 110, high: 111, low: 99 };
  const map = new Map([["SPY", { prep: precomputeSymbol(rows), cost, liquidityBps: 0, dividends: [] }]]);
  const result = runPortfolio(map, spec, { from: rows[0].openTime, to: rows[79].openTime, cash: 10000, utilization: 1 });
  const buy = 100 * (1 + (cost.spread / 2 + cost.slip + cost.fee) / 10000);
  const sell = 110 * (1 - (cost.spread / 2 + cost.slip + cost.sell) / 10000);
  const expected = (10000 / buy) * (sell - buy);
  assert.equal(result.trades, 1);
  assert.ok(Math.abs(result.net - expected) < 0.01);
});

test("one short round trip keeps the price decline after costs", () => {
  const cost = { fee: 0, sell: 0, slip: 0, spread: 0, borrow: 0 };
  const rows = bars("SPY", 80, i => 200 - i);
  const map = new Map([["SPY", { prep: precomputeSymbol(rows), cost, liquidityBps: 0, dividends: [] }]]);
  const shortSpec = { ...spec, side: "long_short" };
  const result = runPortfolio(map, shortSpec, { from: rows[0].openTime, to: rows[79].openTime, cash: 10000, utilization: 1 });
  const entry = rows[50].open;
  const exit = rows[79].close;
  const expected = 10000 * (entry - exit) / entry;
  assert.equal(result.trades, 1);
  assert.ok(result.net > 0);
  assert.ok(Math.abs(result.net - expected) < 0.01);
});

test("a training profile ignores prices after the cut", () => {
  const rows = bars("SPY", 200, i => 100 + i);
  const prep = precomputeSymbol(rows);
  const cut = rows[120].openTime;
  const before = windowProfile(prep, rows[0].openTime, cut);
  rows[150].close = 1;
  const after = windowProfile(precomputeSymbol(rows), rows[0].openTime, cut);
  assert.equal(before.trainReturn, after.trainReturn);
  assert.equal(before.bars, after.bars);
});

test("model text becomes a bounded spec and a lock stays inside the searched set", () => {
  const parsed = parseSpec('{"coreSymbols":["SPY"],"activeSymbols":["NOPE","AAPL"],"coreWeight":0.5,"entry":"momentum","side":"long_short","fast":12,"hold":15}', ["SPY", "AAPL"]);
  assert.deepEqual(parsed.coreSymbols, ["SPY"]);
  assert.deepEqual(parsed.activeSymbols, ["AAPL"]);
  assert.equal(parsed.fast, 10);
  assert.equal(parsed.side, "long_short");
  const ids = new Set(expandCandidates(parsed).map(row => row.id));
  assert.equal(parseLock('{"lock":"c0003"}', ids).id, "c0003");
  assert.equal(parseLock('{"lock":"missing"}', ids), null);
  assert.equal(parseSpec("not json", ["SPY"]), null);
});
