/** Frozen breadth books, marked forward one completed session at a time. No model call and no broker order. */
import { readDashboardArtifact } from "./dashboardArtifact.mjs";
import { etTimestamp } from "./session.mjs";

const ENTRY = 0.0004;
const EXIT = 0.0004278;
const ILLIQUID = 0.005;
const MIN_PRICE = 5;
const MIN_DOLLAR = 1_000_000;
const COVERAGE = 0.8;
const SCAN_BUDGET_MS = 32000;
const SCAN_WIDTH = 6;

let seedCache = null;
let rosterCache = null;

export function loadForwardSeed() {
  if (!seedCache) seedCache = readDashboardArtifact(new URL("./forward-breadth.json", import.meta.url));
  return seedCache;
}

export function loadRoster() {
  if (!rosterCache) rosterCache = readDashboardArtifact(new URL("./breadth-roster.json", import.meta.url)).map(row => ({
    symbol: row[0], sector: row[1], cap: row[2], asset: row[3],
  }));
  return rosterCache;
}

function cents(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function weekKey(ymd) {
  const [year, month, day] = ymd.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - weekday + 1);
  return date.toISOString().slice(0, 10);
}

export function seedBreadthState(seed = loadForwardSeed()) {
  return {
    realMoney: false,
    leverage: false,
    ordersPlaced: 0,
    aiSpendCents: 0,
    startedAt: seed.startedAt,
    scoredThrough: seed.scoredThrough,
    horizonDays: seed.horizonDays,
    horizonThrough: seed.horizonThrough,
    status: "waiting_for_session_after_test",
    note: seed.note,
    lastCheckAt: null,
    lastSession: null,
    worker: "hosted-autonomy-tick",
    benchmark: { symbol: "SPY", equity: 10000, shares: 0, lastOpen: 0, daily: [], weeks: [] },
    scan: { session: null, cursor: 0, covered: 0 },
    cards: {},
    books: (seed.books || []).map(book => ({
      ...book,
      universe: book.id === "etf-momentum" ? "etf" : "equity",
      opened: false,
      since: 0,
      peakEquity: book.startingCash,
      maxDrawdown: 0,
      daily: [],
      misses: [],
      rebalanceDeferred: null,
      spec: { ...book.spec },
      positions: [],
      pendingTargets: (book.pendingTargets || []).map(target => ({ ...target })),
      trades: [],
    })),
  };
}

export function parseYahooDaily(body) {
  const result = body?.chart?.result?.[0];
  const stamps = result?.timestamp;
  const quote = result?.indicators?.quote?.[0];
  if (!stamps || !quote) return [];
  const bars = [];
  for (let i = 0; i < stamps.length; i += 1) {
    const open = Number(quote.open?.[i]);
    const close = Number(quote.close?.[i]);
    if (!(open > 0) || !(close > 0)) continue;
    bars.push({
      date: new Date(stamps[i] * 1000).toISOString().slice(0, 10),
      open,
      high: Number(quote.high?.[i]) || close,
      low: Number(quote.low?.[i]) || close,
      close,
      volume: Number(quote.volume?.[i]) || 0,
    });
  }
  return bars;
}

export function newestCompletedSession(bars, now = new Date()) {
  let newest = null;
  for (const bar of bars || []) {
    if (!bar?.date || !(bar.open > 0)) continue;
    if (now.getTime() <= etTimestamp(bar.date, 16, 0)) continue;
    if (!newest || bar.date > newest) newest = bar.date;
  }
  return newest;
}

export function sessionQuote(bars, session) {
  const index = (bars || []).findIndex(bar => bar.date === session);
  if (index < 0) return null;
  const bar = bars[index];
  const prior = index > 0 ? bars[index - 1] : null;
  return { open: bar.open, low: bar.low, close: bar.close, priorLow: prior?.low || 0 };
}

export function cardFromBars(bars, session) {
  const index = (bars || []).findIndex(bar => bar.date === session);
  if (index < 0 || !(bars[index].close > 0)) return null;
  const volume = bars[index].volume;
  return {
    session,
    close: bars[index].close,
    close60: index >= 60 ? bars[index - 60].close : null,
    close120: index >= 120 ? bars[index - 120].close : null,
    dollar: Number.isFinite(volume) ? bars[index].close * volume : null,
    low: bars[index].low,
  };
}

export function cardsFromSpark(body, session) {
  const cards = {};
  for (const [symbol, row] of Object.entries(body || {})) {
    if (!/^[A-Z][A-Z0-9.-]{0,8}$/.test(symbol) || !row?.timestamp || !row?.close) continue;
    const bars = [];
    for (let i = 0; i < row.timestamp.length; i += 1) {
      const close = Number(row.close[i]);
      if (!(close > 0)) continue;
      bars.push({ date: new Date(row.timestamp[i] * 1000).toISOString().slice(0, 10), close });
    }
    const card = cardFromBars(bars, session);
    if (card) cards[symbol.replace(/-/g, ".")] = card;
  }
  return cards;
}

function equityOf(book) {
  return book.cash + (book.positions || []).reduce((sum, position) => sum + position.dollars, 0);
}

function feeRate(kind, illiquid) {
  return (kind === "exit" ? EXIT : ENTRY) + (illiquid ? ILLIQUID : 0);
}

function closePosition(book, position, session, reason) {
  const charge = position.dollars * feeRate("exit", position.illiquid);
  const proceeds = position.dollars - charge;
  const pnl = proceeds - position.spent;
  book.cash += proceeds;
  book.costs += charge;
  book.sessionCosts += charge;
  book.realizedPnl += pnl;
  const trade = (book.trades || []).find(row => row.symbol === position.symbol && row.exit == null);
  const fields = {
    exit: session,
    exitPrice: position.lastOpen,
    pnl: cents(pnl),
    fees: cents((trade?.fees || 0) + charge),
    reason,
    recorded: true,
  };
  if (trade) Object.assign(trade, fields);
  else book.trades.push({ symbol: position.symbol, side: "long", strategy: book.id, entry: position.entry, entryPrice: position.entryPrice, size: cents(position.spent), ...fields });
  book.positions = book.positions.filter(row => row !== position);
}

function openPosition(book, symbol, quote, slot, session, illiquid) {
  if (!(slot > 0) || book.cash + 1e-9 < slot || !(quote?.open > 0)) return false;
  const charge = slot * feeRate("entry", illiquid);
  book.cash -= slot;
  book.costs += charge;
  book.sessionCosts += charge;
  book.positions.push({
    symbol,
    entry: session,
    entryPrice: quote.open,
    lastOpen: quote.open,
    spent: slot,
    dollars: slot - charge,
    illiquid: illiquid === true,
    entryFee: charge,
    priorLow: quote.low,
  });
  book.trades.push({
    symbol,
    side: "long",
    strategy: book.id,
    entry: session,
    entryPrice: quote.open,
    exit: null,
    exitPrice: null,
    size: cents(slot),
    spent: cents(slot),
    fees: cents(charge),
    pnl: null,
    reason: "Frozen rule selected this name at the prior close. The fill is this session's open.",
    risk: book.spec.stopPct > 0 ? `A ${book.spec.stopPct} stop is checked against the prior low.` : "This frozen rule has no stop.",
    recorded: true,
  });
  return true;
}

function markPositions(book, quotes, session) {
  for (const position of [...book.positions]) {
    const quote = quotes[position.symbol];
    if (!quote || !(quote.open > 0) || !(position.lastOpen > 0)) {
      const reason = "No completed open for an open position, so it was left unchanged.";
      book.misses.push({ session, symbol: position.symbol, reason, recorded: true });
      book.decisions = book.decisions || [];
      book.decisions.push({ session, symbol: position.symbol, action: "rejected", reason, recorded: true });
      continue;
    }
    const stopPct = Number(book.spec.stopPct) || 0;
    if (stopPct > 0 && position.priorLow > 0 && position.entryPrice > 0 && position.priorLow <= position.entryPrice * (1 - stopPct)) {
      const stopPx = Math.min(position.lastOpen, position.entryPrice * (1 - stopPct));
      position.dollars *= stopPx / position.lastOpen;
      position.lastOpen = stopPx;
      closePosition(book, position, session, "stop");
      continue;
    }
    position.dollars *= quote.open / position.lastOpen;
    position.lastOpen = quote.open;
    position.priorLow = quote.low;
  }
}

function eligibleRoster(book, roster) {
  if (book.universe === "etf") return roster.filter(row => row.asset === "etf" || row.asset === "commodity");
  return roster;
}

export function selectFromCards(book, roster, cards, session) {
  const universe = eligibleRoster(book, roster);
  const covered = [];
  for (const row of universe) {
    const card = cards?.[row.symbol];
    if (!card || card.session !== session || !Number.isFinite(card.dollar)) continue;
    covered.push({ ...row, ...card });
  }
  const coverage = universe.length ? covered.length / universe.length : 0;
  if (!(coverage >= COVERAGE)) return { ok: false, coverage, picks: [] };
  const lookback = Number(book.spec.lookback) || 120;
  const momentum = row => {
    const base = lookback >= 120 ? row.close120 : row.close60;
    return row.close > 0 && base > 0 ? row.close / base - 1 : NaN;
  };
  const sectorSum = new Map();
  const sectorCount = new Map();
  for (const row of covered) {
    const value = momentum(row);
    if (!Number.isFinite(value)) continue;
    sectorSum.set(row.sector, (sectorSum.get(row.sector) || 0) + value);
    sectorCount.set(row.sector, (sectorCount.get(row.sector) || 0) + 1);
  }
  const rankedDollar = [...covered].sort((a, b) => (b.dollar || 0) - (a.dollar || 0));
  const dollarRank = new Map(rankedDollar.map((row, index) => [row.symbol, index]));
  const width = rankedDollar.length;
  const gate = Number(book.spec.minScore) || 0;
  const cap = book.spec.cap;
  const scored = covered.map(row => {
    const value = momentum(row);
    const count = sectorCount.get(row.sector) || 0;
    const sectorMom = count ? sectorSum.get(row.sector) / count : NaN;
    const score = book.spec.signal === "relative_strength" && Number.isFinite(value) && Number.isFinite(sectorMom) ? value - sectorMom : value;
    const rank = dollarRank.get(row.symbol) || 0;
    const percentile = width > 1 ? rank / (width - 1) : 0;
    return { ...row, score, percentile, illiquid: rank > width * 0.7 };
  });
  scored.sort((a, b) => {
    const aOk = Number.isFinite(a.score);
    const bOk = Number.isFinite(b.score);
    if (aOk && bOk) return b.score - a.score;
    if (aOk) return -1;
    if (bOk) return 1;
    return 0;
  });
  const picks = [];
  const topK = Math.max(1, book.spec.topK | 0);
  for (const row of scored) {
    if (picks.length >= topK) break;
    if (!(row.score > gate)) break;
    if (cap === "large" && row.cap !== "large") continue;
    if (cap === "mid" && row.cap !== "mid") continue;
    if (cap === "small" && row.cap !== "small") continue;
    if (!(row.close >= MIN_PRICE) || !(row.dollar >= MIN_DOLLAR)) continue;
    if (book.spec.liquidity === "liquid" && row.percentile > 0.5) continue;
    if (book.spec.liquidity === "very_liquid" && row.percentile > 0.2) continue;
    picks.push({ symbol: row.symbol, illiquid: row.illiquid, score: row.score });
  }
  return { ok: true, coverage, picks };
}

function deployCash(book, picks, quotes, session) {
  const topK = Math.max(1, book.spec.topK | 0);
  const gross = Math.min(1, Math.max(0, Number(book.spec.gross) || 0));
  const equity = equityOf(book);
  const budget = equity * gross / topK;
  const held = new Set(book.positions.map(position => position.symbol));
  for (const pick of picks) {
    if (held.has(pick.symbol)) continue;
    const quote = quotes[pick.symbol];
    if (!quote) {
      const reason = "No completed open for a new position, so the name was not bought.";
      book.misses.push({ session, symbol: pick.symbol, reason, recorded: true });
      book.decisions = book.decisions || [];
      book.decisions.push({ session, symbol: pick.symbol, action: "rejected", reason, recorded: true });
      continue;
    }
    const slot = Math.min(budget, book.cash);
    openPosition(book, pick.symbol, quote, slot, session, pick.illiquid);
  }
}

function rebalance(book, quotes, session, roster, cards) {
  const signalSession = book.lastMarkedSession;
  const ranked = selectFromCards(book, roster, cards, signalSession);
  book.decisions = book.decisions || [];
  if (!ranked.ok) {
    const reason = "The frozen hold ended, but the cross-section for that session was incomplete. Open positions stayed open.";
    book.rebalanceDeferred = { session, signalSession, coverage: ranked.coverage, reason };
    book.decisions.push({ session, symbol: null, action: "no_trade", reason, recorded: true });
    return;
  }
  book.decisions.push({
    session,
    symbol: null,
    action: "evaluated",
    kept: ranked.picks.map(pick => pick.symbol),
    reason: "Names outside the selected list did not clear the frozen score, liquidity, price, or dollar-volume gate.",
    recorded: true,
  });
  const keep = new Set(ranked.picks.map(pick => pick.symbol));
  for (const position of [...book.positions]) {
    if (!keep.has(position.symbol)) closePosition(book, position, session, "rebalance");
  }
  deployCash(book, ranked.picks, quotes, session);
  book.since = 0;
  book.rebalanceDeferred = null;
}

function rollPeriods(rows) {
  const weeks = new Map();
  const months = new Map();
  for (const row of rows) {
    const week = weekKey(row.date);
    const month = row.date.slice(0, 7);
    for (const [map, key] of [[weeks, week], [months, month]]) {
      const current = map.get(key) || { pnl: 0, costs: 0, endEquity: row.equity };
      current.pnl += row.pnl;
      current.costs += row.costs;
      current.endEquity = row.equity;
      map.set(key, current);
    }
  }
  return {
    weeks: [...weeks.entries()].map(([week, row]) => ({ week, pnl: cents(row.pnl), costs: cents(row.costs), endEquity: cents(row.endEquity) })),
    months: [...months.entries()].map(([month, row]) => ({ month, pnl: cents(row.pnl), costs: cents(row.costs), endEquity: cents(row.endEquity), partial: true })),
  };
}

function rememberDay(book, session, before) {
  const equity = cents(equityOf(book));
  book.cash = cents(book.cash);
  book.costs = cents(book.costs);
  book.realizedPnl = cents(book.realizedPnl);
  for (const position of book.positions) position.dollars = cents(position.dollars);
  const marked = cents(equityOf(book));
  book.equity = marked;
  book.peakEquity = Math.max(book.peakEquity || marked, marked);
  book.maxDrawdown = book.peakEquity > 0 ? Math.max(book.maxDrawdown || 0, (book.peakEquity - marked) / book.peakEquity) : 0;
  book.daily.push({
    date: session,
    equity: marked,
    pnl: cents(marked - before),
    returnPct: before > 0 ? marked / before - 1 : 0,
    costs: cents(book.sessionCosts || 0),
    drawdown: book.maxDrawdown,
    positions: book.positions.length,
  });
  const periods = rollPeriods(book.daily);
  book.weeks = periods.weeks;
  book.months = periods.months;
  book.lastMarkedSession = session;
}

function markBenchmark(state, quote, session) {
  const bench = state.benchmark;
  const before = bench.equity;
  if (!(bench.shares > 0)) {
    const charge = 10000 * ENTRY;
    bench.shares = (10000 - charge) / quote.open;
    bench.equity = bench.shares * quote.open;
    bench.lastOpen = quote.open;
  } else if (quote.open > 0 && bench.lastOpen > 0) {
    bench.equity *= quote.open / bench.lastOpen;
    bench.lastOpen = quote.open;
  }
  bench.equity = cents(bench.equity);
  bench.daily.push({
    date: session,
    equity: bench.equity,
    pnl: cents(bench.equity - before),
    returnPct: before > 0 ? bench.equity / before - 1 : 0,
  });
  bench.weeks = rollPeriods(bench.daily.map(row => ({ ...row, costs: 0 }))).weeks;
}

export function applyCompletedSession(state, quotes, session, roster = []) {
  if (!session || session <= state.scoredThrough) return { applied: false, reason: "Session is inside the historical test." };
  if (state.lastSession && session <= state.lastSession) return { applied: false, reason: "Session was already applied." };
  const spy = quotes.SPY;
  if (!spy?.open) return { applied: false, reason: "SPY has no completed open for that session." };
  for (const book of state.books) {
    const before = equityOf(book);
    book.sessionCosts = 0;
    if (!book.opened) {
      const targets = (book.pendingTargets || []).map(target => ({ symbol: target.symbol, illiquid: false }));
      book.decisions = book.decisions || [];
      if (!targets.length) {
        book.decisions.push({ session, symbol: null, action: "no_trade", reason: "The frozen rule selected no name.", recorded: true });
      }
      deployCash(book, targets, quotes, session);
      if (book.positions.length || !targets.length) {
        book.opened = true;
        book.since = 0;
      }
    } else {
      markPositions(book, quotes, session);
      book.since += 1;
      if (book.since >= Math.max(1, book.spec.hold | 0)) rebalance(book, quotes, session, roster, state.cards || {});
    }
    rememberDay(book, session, before);
  }
  markBenchmark(state, spy, session);
  state.lastSession = session;
  state.scan = { session: null, cursor: 0, covered: 0 };
  state.cards = {};
  state.status = state.books.some(book => book.rebalanceDeferred) ? "rebalance_deferred" : "marked";
  state.note = state.status === "rebalance_deferred"
    ? "A frozen hold ended without a complete cross-section. Those positions stayed open. No rule was refit."
    : "Filled and marked from the completed session open. Rules are unchanged. Real money remains off.";
  return { applied: true, session };
}

function needsRank(book) {
  return book.opened && (book.rebalanceDeferred || book.since + 1 >= Math.max(1, book.spec.hold | 0));
}

function yahooSymbol(symbol) {
  return String(symbol || "").replace(/\./g, "-");
}

async function yahooBars(symbol, fetchImpl, now, spanDays = 420) {
  const end = Math.floor(now.getTime() / 1000);
  const start = end - spanDays * 24 * 60 * 60;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol(symbol))}?interval=1d&period1=${start}&period2=${end}&events=div%7Csplit`;
  const response = await fetchImpl(url, {
    headers: { "User-Agent": "Jarvis research https://buxme.co", Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  if (!response?.ok) return [];
  const body = await response.json();
  return parseYahooDaily(body);
}

async function sparkCards(symbols, fetchImpl, session, deadline) {
  const cards = {};
  const chunks = [];
  for (let i = 0; i < symbols.length; i += 20) chunks.push(symbols.slice(i, i + 20));
  await pool(chunks, 4, async chunk => {
    if (Date.now() > deadline) return;
    const url = `https://query1.finance.yahoo.com/v8/finance/spark?symbols=${chunk.map(yahooSymbol).join(",")}&range=1y&interval=1d`;
    try {
      const response = await fetchImpl(url, {
        headers: { "User-Agent": "Jarvis research https://buxme.co", Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });
      if (!response?.ok) return;
      Object.assign(cards, cardsFromSpark(await response.json(), session));
    } catch { /* a missed chunk is left uncovered */ }
  });
  return cards;
}

async function pool(items, width, task) {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(width, queue.length) }, async () => {
    while (queue.length) await task(queue.shift());
  });
  await Promise.all(workers);
}

async function fillDollars(cards, fetchImpl, now, session, deadline) {
  const missing = Object.keys(cards).filter(symbol => cards[symbol]?.session === session && !Number.isFinite(cards[symbol].dollar));
  await pool(missing, 12, async symbol => {
    if (Date.now() > deadline) return;
    try {
      const bar = (await yahooBars(symbol, fetchImpl, now, 20)).find(row => row.date === session);
      if (bar && Number.isFinite(bar.volume)) cards[symbol].dollar = bar.close * bar.volume;
    } catch { /* leave the dollar unknown so the name stays uncovered */ }
  });
}

export async function prepareBreadthForward({ state, fetchImpl = fetch, now = new Date(), budgetMs = SCAN_BUDGET_MS, roster = null } = {}) {
  const current = state?.books ? state : seedBreadthState();
  let probe = [];
  try {
    probe = await yahooBars("SPY", fetchImpl, now);
  } catch {
    return { session: null, newestCompleted: null, reason: "The SPY daily probe failed. Books were left unchanged.", scan: current.scan, cards: current.cards };
  }
  const completed = newestCompletedSession(probe, now);
  const floor = current.lastSession || current.scoredThrough;
  const session = completed && completed > floor ? completed : null;
  const signalSession = current.lastSession;
  const ranking = (current.books || []).some(needsRank);
  if (!session && !(ranking && signalSession)) {
    return {
      session: null,
      reason: completed && completed <= current.scoredThrough
        ? "The newest completed session is still inside the historical test."
        : "No completed session is newer than the last mark.",
      newestCompleted: completed,
      scan: current.scan,
      cards: current.cards,
    };
  }
  const names = roster || loadRoster();
  const deadline = Date.now() + budgetMs;
  let cards = { ...(current.cards || {}) };
  if (ranking && signalSession) {
    const haveClose = new Set(Object.keys(cards).filter(symbol => cards[symbol]?.session === signalSession));
    const missing = names.map(row => row.symbol).filter(symbol => !haveClose.has(symbol));
    cards = { ...cards, ...(await sparkCards(missing, fetchImpl, signalSession, deadline)) };
    await fillDollars(cards, fetchImpl, now, signalSession, deadline);
    cards = Object.fromEntries(Object.entries(cards).filter(([, card]) => card?.session === signalSession));
  }
  if (!session) {
    const covered = names.filter(row => Number.isFinite(cards[row.symbol]?.dollar) && cards[row.symbol]?.session === signalSession).length;
    return {
      session: null,
      newestCompleted: completed,
      reason: "Cross-section scan advanced. No new session to mark.",
      scan: { session: signalSession, cursor: covered, covered: names.length ? covered / names.length : 0 },
      cards,
    };
  }
  const quotes = { SPY: sessionQuote(probe, session) };
  const symbols = new Set();
  for (const book of current.books) {
    if (!book.opened) for (const target of book.pendingTargets || []) symbols.add(target.symbol);
    for (const position of book.positions || []) symbols.add(position.symbol);
    if (needsRank(book)) {
      for (const pick of selectFromCards(book, names, cards, signalSession).picks || []) symbols.add(pick.symbol);
    }
  }
  await pool([...symbols], SCAN_WIDTH, async symbol => {
    try {
      quotes[symbol] = sessionQuote(await yahooBars(symbol, fetchImpl, now, 20), session);
    } catch {
      quotes[symbol] = null;
    }
  });
  const covered = names.filter(row => Number.isFinite(cards[row.symbol]?.dollar) && cards[row.symbol]?.session === signalSession).length;
  return {
    session,
    newestCompleted: completed,
    quotes,
    roster: names,
    cards,
    scan: { session: signalSession, cursor: covered, covered: names.length ? covered / names.length : 0 },
    reason: "Newer completed session.",
  };
}

export function durableBreadth(state) {
  if (!state || !Array.isArray(state.books)) return null;
  const copy = structuredClone(state);
  delete copy.cards;
  copy.realMoney = false;
  copy.leverage = false;
  copy.ordersPlaced = 0;
  copy.aiSpendCents = 0;
  return copy;
}

export function preferBreadth(local, durable) {
  const saved = durableBreadth(durable);
  if (!saved) return local?.books ? local : null;
  if (!local?.books) return saved;
  const localSession = String(local.lastSession || "");
  const savedSession = String(saved.lastSession || "");
  if (savedSession > localSession) return saved;
  if (savedSession === localSession && String(saved.lastCheckAt || "") > String(local.lastCheckAt || "")) return saved;
  return local;
}

export function commitBreadthForward(state, prepared, now = new Date()) {
  if (!state.breadthForward) state.breadthForward = seedBreadthState();
  const book = state.breadthForward;
  book.realMoney = false;
  book.leverage = false;
  book.ordersPlaced = 0;
  book.aiSpendCents = 0;
  book.lastCheckAt = now.toISOString();
  book.worker = "hosted-autonomy-tick";
  if (prepared && "newestCompleted" in prepared) {
    book.lastProbe = { at: now.toISOString(), newestCompleted: prepared.newestCompleted || null, source: "yahoo_spy", recorded: true };
  }
  if (prepared?.cards) book.cards = prepared.cards;
  if (prepared?.scan) book.scan = prepared.scan;
  if (!prepared?.session) {
    if (prepared?.reason) book.note = prepared.reason;
    return { applied: false, note: book.note };
  }
  const result = applyCompletedSession(book, prepared.quotes || {}, prepared.session, prepared.roster || loadRoster());
  if (!result.applied && result.reason) book.note = result.reason;
  return result;
}

function periodReturn(rows) {
  const last = rows?.at?.(-1);
  if (!last || !Number.isFinite(last.pnl)) return null;
  const base = last.endEquity - last.pnl;
  return base > 0 ? last.pnl / base : null;
}

function bookView(book) {
  const invested = (book.positions || []).reduce((sum, position) => sum + (Number(position.dollars) || 0), 0);
  const basis = (book.positions || []).reduce((sum, position) => sum + (Number(position.spent) || 0), 0);
  const equity = Number(book.equity) || Number(book.startingCash) || 0;
  const starting = Number(book.startingCash) || 0;
  return {
    id: book.id,
    label: book.label,
    startingCash: starting,
    equity,
    cash: Number(book.cash) || 0,
    invested,
    realizedPnl: Number(book.realizedPnl) || 0,
    unrealizedPnl: invested - basis,
    costs: Number(book.costs) || 0,
    maxDrawdown: book.maxDrawdown || 0,
    exposure: equity > 0 ? invested / equity : 0,
    plannedGross: Number(book.spec?.gross) || 0,
    dayReturn: book.daily?.at?.(-1)?.returnPct ?? null,
    weekReturn: periodReturn(book.weeks),
    monthReturn: periodReturn(book.months),
    allTimeReturn: starting > 0 ? equity / starting - 1 : null,
    opened: book.opened === true,
    positions: (book.positions || []).map(position => ({
      symbol: position.symbol,
      side: "long",
      entry: position.entry,
      entryPrice: position.entryPrice,
      size: position.spent,
      dollars: position.dollars,
      unrealizedPnl: (Number(position.dollars) || 0) - (Number(position.spent) || 0),
      fees: position.entryFee || 0,
      strategy: book.id,
      recorded: true,
      weight: equity > 0 ? position.dollars / equity : 0,
    })),
    pendingTargets: (book.opened ? [] : book.pendingTargets || []).map(target => ({
      ...target,
      status: "planned",
      recorded: false,
    })),
    daily: book.daily || [],
    weeks: (book.daily || []).length ? book.weeks || [] : [],
    months: (book.daily || []).length ? book.months || [] : [],
    trades: book.trades || [],
    decisions: book.decisions || [],
    losses: (book.trades || []).filter(trade => trade.exit && !(trade.pnl > 0)),
    rebalanceDeferred: book.rebalanceDeferred || null,
    rule: `${book.spec.signal} ${book.spec.lookback}d, hold ${book.spec.hold}, ${book.spec.topK} names`,
  };
}

export function breadthPublic(state) {
  const source = state?.books ? state : seedBreadthState();
  const books = source.books.map(bookView);
  const roster = loadRoster();
  const byAsset = {};
  for (const row of roster) byAsset[row.asset] = (byAsset[row.asset] || 0) + 1;
  const weeks = new Map();
  for (const book of books) {
    for (const row of book.weeks || []) {
      const current = weeks.get(row.week) || { week: row.week };
      current[book.id] = row.pnl;
      weeks.set(row.week, current);
    }
  }
  for (const row of source.benchmark?.weeks || []) {
    const current = weeks.get(row.week) || { week: row.week };
    current.SPY = row.pnl;
    weeks.set(row.week, current);
  }
  const dates = [...new Set(books.flatMap(book => book.daily.map(row => row.date)))].sort();
  const curve = dates.map(date => {
    let equity = 0;
    let pnl = 0;
    for (const book of books) {
      const row = book.daily.find(item => item.date === date);
      equity += row ? row.equity : book.startingCash;
      pnl += row ? row.pnl : 0;
    }
    const spy = (source.benchmark?.daily || []).find(row => row.date === date);
    return { date, equity: cents(equity), pnl: cents(pnl), spy: spy?.equity ?? null };
  });
  let peak = 40000;
  let maxDrawdown = 0;
  for (const point of curve) {
    peak = Math.max(peak, point.equity);
    if (peak > 0) maxDrawdown = Math.max(maxDrawdown, (peak - point.equity) / peak);
  }
  const starting = books.reduce((sum, book) => sum + book.startingCash, 0);
  const equity = books.reduce((sum, book) => sum + book.equity, 0);
  const last = curve.at(-1);
  const combinedPeriods = rollPeriods(curve.map(point => ({ date: point.date, equity: point.equity, pnl: point.pnl, costs: 0 })));
  return {
    realMoney: false,
    leverage: false,
    ordersPlaced: 0,
    aiSpendCents: 0,
    scoredThrough: source.scoredThrough,
    horizonThrough: source.horizonThrough,
    lastCheckAt: source.lastCheckAt || null,
    lastSession: source.lastSession || null,
    lastProbe: source.lastProbe || null,
    status: source.status,
    note: source.note,
    worker: "The hosted autonomy tick runs this check. The owner's computer does not have to be on.",
    benchmark: {
      symbol: "SPY",
      startingCash: 10000,
      equity: source.benchmark?.equity ?? 10000,
      allTimeReturn: source.benchmark?.equity ? source.benchmark.equity / 10000 - 1 : 0,
      daily: source.benchmark?.daily || [],
      recorded: Boolean(source.benchmark?.daily?.length),
    },
    weeks: [...weeks.values()],
    curve,
    combined: {
      label: "Four books combined",
      startingCash: starting,
      equity: cents(equity),
      cash: cents(books.reduce((sum, book) => sum + book.cash, 0)),
      invested: cents(books.reduce((sum, book) => sum + book.invested, 0)),
      realizedPnl: cents(books.reduce((sum, book) => sum + book.realizedPnl, 0)),
      unrealizedPnl: cents(books.reduce((sum, book) => sum + book.unrealizedPnl, 0)),
      costs: cents(books.reduce((sum, book) => sum + book.costs, 0)),
      maxDrawdown,
      exposure: equity > 0 ? books.reduce((sum, book) => sum + book.invested, 0) / equity : 0,
      dayReturn: last && last.equity - last.pnl > 0 ? last.pnl / (last.equity - last.pnl) : null,
      weekReturn: periodReturn(combinedPeriods.weeks),
      monthReturn: periodReturn(combinedPeriods.months),
      allTimeReturn: starting > 0 ? equity / starting - 1 : null,
      recorded: true,
    },
    books,
    roster: {
      count: roster.length,
      byAsset,
      recorded: true,
      note: "This is the committed frozen roster. A tick records a scan only when it writes coverage.",
    },
  };
}
