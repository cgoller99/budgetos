import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "acorn";
import {
  applyCompletedSession, breadthPublic, cardsFromSpark, commitBreadthForward,
  newestCompletedSession, parseYahooDaily, prepareBreadthForward, seedBreadthState, selectFromCards,
  durableBreadth,
} from "../lib/trading/breadthForward.mjs";
import { historyIndex } from "../lib/trading/historyIndex.mjs";
import { createTradingStore } from "../lib/trading/state.mjs";
import { runPaperTick, tradingDashboardModel } from "../lib/trading/engine.mjs";
import { createApp } from "../lib/app.mjs";
import { createStore } from "../lib/store.mjs";

function quotes(session, symbols, open, low = open - 1) {
  const priorLow = arguments[4] ?? low;
  const out = {};
  for (const symbol of ["SPY", ...symbols]) {
    out[symbol] = { open, low, close: open, priorLow };
  }
  return out;
}

test("a completed session after the test fills the frozen targets once", () => {
  const state = seedBreadthState();
  const specs = new Map(state.books.map(book => [book.id, JSON.stringify(book.spec)]));
  const large = state.books.find(book => book.id === "large-cap-momentum");
  const symbols = large.pendingTargets.map(target => target.symbol);
  const first = applyCompletedSession(state, quotes("2026-12-03", symbols, 100), "2026-12-03", []);
  assert.equal(first.applied, true);
  assert.equal(large.positions.length, 5);
  assert.ok(Math.abs(large.costs - 4) < 0.01);
  assert.ok(Math.abs(large.equity - 9996) < 0.05);
  assert.equal(large.trades.length, 5);
  assert.equal(state.aiSpendCents, 0);
  assert.equal(state.ordersPlaced, 0);
  const again = applyCompletedSession(state, quotes("2026-12-03", symbols, 100), "2026-12-03", []);
  assert.equal(again.applied, false);
  assert.equal(large.trades.length, 5);
  const marked = applyCompletedSession(state, quotes("2026-12-04", symbols, 110), "2026-12-04", []);
  assert.equal(marked.applied, true);
  assert.ok(large.equity > 10990 && large.equity < 11000);
  assert.equal(large.daily.length, 2);
  assert.ok(large.weeks.length >= 1);
  assert.equal(state.benchmark.daily.length, 2);
  for (const book of state.books) assert.equal(JSON.stringify(book.spec), specs.get(book.id));
  const view = breadthPublic(state);
  const largeView = view.books.find(book => book.id === "large-cap-momentum");
  assert.equal(largeView.trades[0].entryPrice, 100);
  assert.equal(largeView.trades[0].side, "long");
  assert.ok(largeView.trades[0].fees > 0);
  assert.equal(largeView.pendingTargets.length, 0);
  assert.ok(largeView.unrealizedPnl > 0);
  assert.equal(view.combined.startingCash, 40000);
  assert.equal(view.realMoney, false);
  assert.ok(view.books.find(book => book.id === "etf-momentum").decisions.some(row => row.action === "no_trade"));
  const old = applyCompletedSession(state, quotes("2026-12-02", symbols, 90), "2026-12-02", []);
  assert.equal(old.applied, false);
});

test("a stop loss stays on the book and a thin cross-section does not replace names", () => {
  const state = seedBreadthState();
  const book = state.books.find(item => item.id === "luna-original");
  state.books = [book];
  book.pendingTargets = [{ symbol: "AAA", targetWeight: 1 }];
  book.spec = { ...book.spec, topK: 1, gross: 1, hold: 2, stopPct: 0.1 };
  applyCompletedSession(state, {
    SPY: { open: 100, low: 99, close: 100, priorLow: 99 },
    AAA: { open: 100, low: 89, close: 90, priorLow: 99 },
  }, "2026-12-03", []);
  applyCompletedSession(state, {
    SPY: { open: 100, low: 99, close: 100, priorLow: 99 },
    AAA: { open: 100, low: 99, close: 100, priorLow: 89 },
  }, "2026-12-04", []);
  assert.equal(book.positions.length, 0);
  assert.equal(book.trades[0].reason, "stop");
  assert.ok(book.trades[0].pnl < 0);
  assert.equal(book.losses ? book.trades.filter(trade => !(trade.pnl > 0)).length : 1, 1);
  const kept = book.trades[0].pnl;
  book.since = 1;
  book.opened = true;
  book.positions = [{ symbol: "AAA", entry: "2026-12-04", entryPrice: 100, lastOpen: 100, spent: 1000, dollars: 1000, priorLow: 99 }];
  book.cash = 9000;
  const deferred = applyCompletedSession(state, {
    SPY: { open: 101, low: 100, close: 101, priorLow: 99 },
    AAA: { open: 101, low: 100, close: 101, priorLow: 99 },
  }, "2026-12-07", [{ symbol: "BBB", sector: "Health Care", cap: "large", asset: "stock" }]);
  assert.equal(deferred.applied, true);
  assert.equal(book.rebalanceDeferred?.reason.includes("incomplete"), true);
  assert.equal(book.positions[0].symbol, "AAA");
  assert.equal(book.trades[0].pnl, kept);
});

test("a complete cross-section can rebalance without changing the frozen spec", () => {
  const state = seedBreadthState();
  const book = state.books.find(item => item.id === "large-cap-momentum");
  state.books = [book];
  book.opened = true;
  book.since = book.spec.hold - 1;
  book.lastMarkedSession = "2026-12-18";
  state.lastSession = "2026-12-18";
  book.positions = [{ symbol: "OLD", entry: "2026-12-03", entryPrice: 50, lastOpen: 50, spent: 2000, dollars: 2000, priorLow: 49 }];
  book.cash = 8000;
  book.equity = 10000;
  const roster = [
    { symbol: "OLD", sector: "Health Care", cap: "large", asset: "stock" },
    { symbol: "NEW", sector: "Health Care", cap: "large", asset: "stock" },
  ];
  state.cards = {
    OLD: { session: "2026-12-18", close: 50, close120: 50, close60: 50, dollar: 2_000_000 },
    NEW: { session: "2026-12-18", close: 80, close120: 40, close60: 40, dollar: 3_000_000 },
  };
  const before = JSON.stringify(book.spec);
  const ranked = selectFromCards(book, roster, state.cards, "2026-12-18");
  assert.equal(ranked.ok, true);
  assert.equal(ranked.picks[0].symbol, "NEW");
  applyCompletedSession(state, {
    SPY: { open: 100, low: 99, close: 100, priorLow: 99 },
    OLD: { open: 50, low: 49, close: 50, priorLow: 49 },
    NEW: { open: 80, low: 79, close: 80, priorLow: 79 },
  }, "2026-12-21", roster);
  assert.equal(book.positions.some(position => position.symbol === "OLD"), false);
  assert.equal(book.positions.some(position => position.symbol === "NEW"), true);
  assert.equal(book.trades.some(trade => trade.symbol === "OLD" && trade.reason === "rebalance"), true);
  assert.equal(JSON.stringify(book.spec), before);
});

test("spark closes and the hosted check do not call a model", async () => {
  const cards = cardsFromSpark({
    "BRK-B": { timestamp: Array.from({ length: 130 }, (_, index) => Date.parse("2026-06-01T00:00:00Z") / 1000 + index * 86400), close: Array.from({ length: 130 }, (_, index) => 100 + index) },
  }, "2026-10-08");
  assert.equal(cards["BRK.B"].close > cards["BRK.B"].close120, true);
  const urls = [];
  const fetchImpl = async url => {
    urls.push(String(url));
    if (String(url).includes("SPY")) {
      return { ok: true, json: async () => ({ chart: { result: [{ timestamp: [Date.parse("2026-12-02T00:00:00Z") / 1000], indicators: { quote: [{ open: [700], high: [701], low: [699], close: [700], volume: [1000] }] } }] } }) };
    }
    return { ok: false, json: async () => ({}) };
  };
  const prepared = await prepareBreadthForward({ state: seedBreadthState(), fetchImpl, now: new Date("2026-12-03T15:00:00Z"), budgetMs: 50 });
  assert.equal(prepared.session, null);
  assert.equal(urls.some(url => /openai|gateway|anthropic|generativelanguage/i.test(url)), false);
  const source = readFileSync(new URL("../lib/trading/breadthForward.mjs", import.meta.url), "utf8");
  assert.equal(/AI_GATEWAY|openai|generateText/.test(source), false);
  const script = await readFile(new URL("../public/trading.js", import.meta.url), "utf8");
  assert.doesNotThrow(() => parse(script, { ecmaVersion: 2022, sourceType: "script" }));
  assert.match(script, /Forward paper books/);
  assert.match(script, /Historical research/);
  assert.match(script, /Planned, not filled/);
  assert.match(script, /Weekly comparison/);
});

test("the paper tick records the breadth check without spending or sending an order", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-breadth-forward-"));
  const store = createTradingStore({ directory: dir });
  const bars = ["BTCUSDT", "ETHUSDT", "SOLUSDT"].reduce((all, symbol) => {
    all[symbol] = Array.from({ length: 120 }, (_, index) => ({
      openTime: Date.parse("2026-01-01T00:00:00Z") + index * 3600000,
      open: 100, high: 101, low: 99, close: 100, volume: 10, closeTime: Date.parse("2026-01-01T00:00:00Z") + (index + 1) * 3600000,
    }));
    return all;
  }, {});
  const fetchImpl = async url => {
    const symbol = String(url).match(/symbol=([A-Z]+)/)?.[1];
    const rows = (bars[symbol] || bars.BTCUSDT).slice(-80).map(bar => [bar.openTime, bar.open, bar.high, bar.low, bar.close, bar.volume, bar.closeTime]);
    return { ok: true, json: async () => rows };
  };
  const tick = await runPaperTick({ store, fetchImpl, now: new Date("2026-12-03T15:00:00Z") });
  assert.equal(tick.paperOnly, true);
  assert.equal(tick.realMoney, false);
  assert.equal(tick.aiSpendUsed, false);
  assert.equal(tick.breadth.aiSpendCents, 0);
  assert.equal(tick.breadth.books.length, 4);
  const dash = tradingDashboardModel(await store.read());
  assert.equal(dash.breadthForward.realMoney, false);
  assert.equal(dash.breadthForward.books.length, 4);
  assert.equal(dash.breadthForward.books.every(book => book.equity === 10000), true);
  const saved = await store.read();
  assert.equal(saved.breadthForward.ordersPlaced, 0);
  const yahoo = parseYahooDaily({ chart: { result: [{ timestamp: [Date.parse("2026-12-03T14:30:00Z") / 1000], indicators: { quote: [{ open: [10], high: [11], low: [9], close: [10.5], volume: [100] }] } }] } });
  assert.equal(newestCompletedSession(yahoo, new Date("2026-12-03T21:30:00Z")), "2026-12-03");
  assert.equal(newestCompletedSession(yahoo, new Date("2026-12-03T14:00:00Z")), null);
  const empty = {};
  commitBreadthForward(empty, { session: null, reason: "No completed session is newer than the last mark." }, new Date("2026-12-03T15:00:00Z"));
  assert.equal(breadthPublic(empty.breadthForward).books.length, 4);
  const opening = breadthPublic(seedBreadthState());
  assert.equal(opening.weeks.length, 0);
  assert.equal(opening.combined.equity, 40000);
  const history = historyIndex();
  assert.equal(history.realMoney, false);
  const mara = history.trades.find(trade => trade.asset === "MARA");
  assert.ok(mara);
  assert.equal(mara.entryPrice, null);
  assert.equal(history.models[0].called, false);
});

test("the trading page reads stored books and the hosted tick without inventing a session", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-trading-view-"));
  const store = createStore(join(dir, "jarvis"));
  const tradingStore = createTradingStore({ directory: join(dir, "trading") });
  const app = createApp({
    store,
    tradingStore,
    env: {
      NEXT_PUBLIC_SUPABASE_URL: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
      UPSTASH_REDIS_REST_URL: "",
      UPSTASH_REDIS_REST_TOKEN: "",
    },
  });
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  await store.update(day, state => {
    state.settings.lastHostedTick = { at: "2026-12-02T17:02:46Z", via: "github-oidc" };
    state.settings.nextTickAt = "2026-12-02T17:17:46.000Z";
    state.usage.spendCents = 156;
    state.usage.monthSpendCents = 156;
    state.usage.byModel["openai/gpt-4o-mini"] = { requests: 2, errors: 1 };
    state.usage.errors = ["gateway refused"];
    state.tasks.push({
      id: "11111111-1111-1111-1111-111111111111",
      title: "Check the books",
      status: "failed",
      attempts: 1,
      error: "yahoo timeout",
      createdAt: "2026-12-02T17:00:00.000Z",
    });
  });
  const response = await app.handle(
    new Request("http://jarvis.local/api/trading/state", { headers: { "x-jarvis-client": "dashboard" } }),
    { buxme: "required", userId: "owner-1" },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.realMoneyEnabled, false);
  assert.equal(body.breadthForward.realMoney, false);
  assert.equal(body.breadthForward.lastSession, null);
  assert.equal(body.breadthForward.combined.equity, 40000);
  assert.equal(body.breadthForward.combined.cash, 40000);
  assert.equal(body.breadthForward.combined.invested, 0);
  assert.equal(body.breadthForward.books.every(book => book.equity === 10000 && book.cash === 10000), true);
  assert.equal(body.breadthForward.books.reduce((sum, book) => sum + book.trades.length, 0), 0);
  assert.equal(body.breadthForward.aiSpendCents, 0);
  assert.equal(body.worker.lastHostedTick.via, "github-oidc");
  assert.equal(body.worker.lastHostedTick.at, "2026-12-02T17:02:46Z");
  assert.equal(body.worker.spend.dayCents, 156);
  assert.equal(body.worker.spend.monthCents, 156);
  assert.equal(body.worker.spend.dayCeilingCents, 300);
  assert.equal(body.worker.spend.monthCeilingCents, 3000);
  assert.equal(body.worker.tasks.failed, 1);
  assert.equal(body.worker.tasks.recent[0].error, "yahoo timeout");
  assert.equal(body.worker.tasks.recent[0].attempts, 1);
  assert.equal(body.worker.spend.byModel[0].costCents, null);
  assert.equal(body.worker.errors[0], "gateway refused");
  assert.equal(body.history.realMoney, false);
  assert.equal(body.history.kind, "historical_simulation");
});

test("a hosted tick keeps the paper ledger in the durable jarvis record", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-breadth-durable-"));
  const now = Date.parse("2026-12-03T16:00:00Z");
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: "",
    SUPABASE_SERVICE_ROLE_KEY: "",
    UPSTASH_REDIS_REST_URL: "",
    UPSTASH_REDIS_REST_TOKEN: "",
  };
  const fetchImpl = async () => ({ ok: false, status: 503, json: async () => ({}) });
  const app = createApp({ dataDir: dir, env, now: () => now, fetchImpl });
  const seed = seedBreadthState();
  seed.lastSession = "2026-12-03";
  seed.lastCheckAt = "2026-12-03T15:00:00.000Z";
  seed.books[0].equity = 11111;
  seed.cards = { AAA: { close: 1 } };
  await app.store.update("2026-12-03", state => {
    state.settings.breadthForward = seed;
  });
  await app.tradingStore.update(current => {
    delete current.breadthForward;
  });
  const tick = await app.runDayTick({ force: true, trigger: "cron-secret" });
  assert.equal(tick.trading.paperOnly, true);
  assert.equal(tick.trading.realMoney, false);
  assert.equal(tick.trading.breadthSaved, true);
  const saved = await app.store.read("2026-12-03");
  assert.equal(saved.settings.breadthForward.lastSession, "2026-12-03");
  assert.equal(saved.settings.breadthForward.books[0].equity, 11111);
  assert.equal(saved.settings.breadthForward.cards, undefined);
  assert.equal(saved.settings.breadthForward.ordersPlaced, 0);
  assert.equal(saved.settings.lastHostedTick.via, "cron-secret");
  assert.equal(durableBreadth(seed).cards, undefined);
  const fresh = createApp({
    dataDir: await mkdtemp(join(tmpdir(), "jarvis-breadth-fresh-")),
    store: app.store,
    env,
    now: () => now,
    fetchImpl,
  });
  const response = await fresh.handle(
    new Request("http://jarvis.local/api/trading/state", { headers: { "x-jarvis-client": "dashboard" } }),
    { buxme: "required", userId: "owner-1" },
  );
  const body = await response.json();
  assert.equal(body.breadthForward.lastSession, "2026-12-03");
  assert.equal(body.breadthForward.books[0].equity, 11111);
  assert.equal(body.realMoneyEnabled, false);
  assert.equal(body.worker.lastHostedTick.via, "cron-secret");
});
