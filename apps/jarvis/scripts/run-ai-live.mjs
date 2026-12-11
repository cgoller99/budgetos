/**
 * Paper-only model study. Runs on a Vercel production build, where the AI Gateway
 * login exists, then stores the replies and scores. It never places an order.
 * A failure exits 0 so the site build can continue.
 */
import { setDefaultResultOrder } from "node:dns";
import { pathToFileURL } from "node:url";
import { gatewayHeaders } from "../lib/gatewayAuth.mjs";
import { createSupabaseStore } from "../lib/supabaseStore.mjs";
import {
  DAILY_SPEND_CEILING_CENTS,
  MONTHLY_SPEND_CEILING_CENTS,
  estimateSpendCents,
  openUsage,
  recordSpend,
} from "../lib/routing.mjs";
import { STRATEGY_IDS } from "../lib/trading/constants.mjs";
import { fetchHistory, parseNasdaqDaily, parseNasdaqDividends } from "../lib/trading/marketData.mjs";
import { runBacktest, passiveBuyHold } from "../lib/trading/backtest.mjs";
import {
  applyLiquidityCharge,
  closedBars,
  runShortBacktest,
  scaleTrades,
  scoreSelection,
  selectStrategy,
  trainRegime,
  windowMetrics,
} from "../lib/trading/simulation.mjs";

try { setDefaultResultOrder("ipv4first"); } catch { /* Node builds that omit this still retry. */ }

const STUDY_VERSION = 2;
const DAY = 24 * 60 * 60 * 1000;
const RUN_CAP_CENTS = 200;
const GATEWAY = "https://ai-gateway.vercel.sh/v1/chat/completions";
const MODELS = [
  "openai/gpt-6-luna",
  "openai/gpt-4o-mini",
  "openai/gpt-6.2-sol",
  "anthropic/claude-sonnet-5.5",
  "anthropic/claude-opus-5.5",
  "openai/gpt-6.2-astra",
];
const RISKS = [0.0025, 0.005, 0.01];
const STRATEGIES = new Set([...STRATEGY_IDS, "simulated_short", "cash"]);
const MAJORS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT"];
const MEMES = ["DOGEUSDT", "SHIBUSDT", "PEPEUSDT", "BONKUSDT"];
const STOCKS = ["AAPL", "MSFT", "NVDA", "TSLA", "AMZN", "GOOGL", "META"];
const ETFS = ["SPY", "QQQ", "VOO", "VTI", "SCHD"];
export const TRAIN_CUT = Date.parse("2024-07-01T00:00:00.000Z");
export const VALID_CUT = Date.parse("2025-01-01T00:00:00.000Z");
export const THREE_CUT = Date.parse("2024-01-01T00:00:00.000Z");
const NASDAQ_HEADERS = {
  Accept: "application/json",
  Origin: "https://www.nasdaq.com",
  Referer: "https://www.nasdaq.com/",
};

export function shouldRun(env = process.env) {
  if (String(env.AI_GATEWAY_API_KEY || "").trim()) return true;
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "production") return false;
  return String(env.VERCEL_PROJECT_NAME || "") === "budgetos";
}

function choiceFrom(row, allowed) {
  const symbol = String(row?.symbol || "");
  if (!symbol || (allowed.size && !allowed.has(symbol))) return null;
  const strategy = STRATEGIES.has(row?.strategy) ? row.strategy : "cash";
  const risk = RISKS.includes(Number(row?.risk)) ? Number(row.risk) : 0.005;
  return {
    symbol,
    strategy,
    risk,
    reason: String(row?.reason || "").replace(/\s+/g, " ").slice(0, 240),
  };
}

export function parseModelChoices(text, symbols) {
  const allowed = symbols instanceof Set ? symbols : new Set(symbols || []);
  const source = String(text || "").replace(/```json|```/gi, "");
  const wrapped = source.match(/\{[\s\S]*\}/);
  let rows = [];
  if (wrapped) {
    try {
      const body = JSON.parse(wrapped[0]);
      if (Array.isArray(body?.choices)) rows = body.choices;
    } catch {
      const pieces = wrapped[0].match(/\{[^{}]*"symbol"\s*:\s*"[^"]+"[^{}]*\}/g) || [];
      rows = pieces.flatMap(piece => {
        try { return [JSON.parse(piece)]; } catch { return []; }
      });
    }
  }
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    const choice = choiceFrom(row, allowed);
    if (!choice || seen.has(choice.symbol)) continue;
    seen.add(choice.symbol);
    out.push(choice);
  }
  return out;
}

export function acceptChoice(choice, rows) {
  const requested = choice?.strategy || "cash";
  const risk = RISKS.includes(Number(choice?.risk)) ? Number(choice.risk) : 0.005;
  if (requested === "cash") return { strategy: "cash", kind: "cash", risk, accepted: true };
  const row = (rows || []).find(item => item.strategy === requested);
  if (!row?.eligible) {
    return { strategy: "cash", kind: "cash", risk, accepted: false, requested };
  }
  return { strategy: requested, kind: row.kind, risk, accepted: true, reason: choice?.reason || "" };
}

function redact(value) {
  return String(value || "")
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "sk-[redacted]")
    .slice(0, 400);
}

function applyModelUsage(usage, calls, key) {
  const appliedKey = `${key}Applied`;
  const applied = Number(usage[appliedKey]) || 0;
  const succeeded = (calls || []).filter(call => Number(call.status) === 200 && call.model);
  for (const call of succeeded.slice(applied)) {
    const slot = usage.byModel[call.model] || { errors: 0, requests: 0 };
    slot.requests = (Number(slot.requests) || 0) + 1;
    slot.promptTokens = (Number(slot.promptTokens) || 0) + (Number(call.promptTokens) || 0);
    slot.completionTokens = (Number(slot.completionTokens) || 0) + (Number(call.completionTokens) || 0);
    usage.byModel[call.model] = slot;
    usage.requests = (Number(usage.requests) || 0) + 1;
    usage.promptTokens = (Number(usage.promptTokens) || 0) + (Number(call.promptTokens) || 0);
    usage.completionTokens = (Number(usage.completionTokens) || 0) + (Number(call.completionTokens) || 0);
  }
  usage[appliedKey] = succeeded.length;
}

function slimPrevious(old) {
  if (!old || typeof old !== "object") return null;
  return {
    version: old.version,
    spendCents: old.spendCents,
    readyModels: old.readyModels,
    calls: (old.calls || []).map(call => ({
      model: call.model,
      purpose: call.purpose,
      status: call.status,
      promptTokens: call.promptTokens,
      completionTokens: call.completionTokens,
      costCents: call.costCents,
      error: call.error || "",
      reply: String(call.reply || "").slice(0, 180),
    })),
    scalping: old.scalping || null,
    sources: old.sources || [],
    protocols: (old.protocols || []).map(protocol => ({
      id: protocol.id,
      books: (protocol.books || []).map(book => ({
        id: book.id,
        approaches: { deterministic: book.approaches?.deterministic || {} },
      })),
    })),
  };
}

function moneyRound(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function slim(metrics) {
  if (!metrics) return null;
  return {
    starting: moneyRound(metrics.starting),
    ending: moneyRound(metrics.ending),
    net: moneyRound(metrics.net),
    returnPct: Math.round((metrics.returnPct || 0) * 10000) / 10000,
    trades: metrics.trades,
    winRate: Math.round((metrics.winRate || 0) * 1000) / 1000,
    profitFactor: metrics.profitFactor == null ? null : Math.round(metrics.profitFactor * 100) / 100,
    maxDrawdown: Math.round((metrics.maxDrawdown || 0) * 10000) / 10000,
    costs: moneyRound(metrics.costs),
    longNet: moneyRound(metrics.longNet),
    shortNet: moneyRound(metrics.shortNet),
    best: metrics.best == null ? null : moneyRound(metrics.best),
    worst: metrics.worst == null ? null : moneyRound(metrics.worst),
  };
}

function sliceBars(bars, from, to) {
  return (bars || []).filter(bar => bar.openTime >= from && bar.openTime <= to);
}

function tradesInWindow(trades, from, to) {
  return (trades || []).filter(trade => {
    const opened = Number.isFinite(trade.barTime) ? trade.barTime : Date.parse(trade.openedAt);
    return opened >= from && opened <= to;
  });
}

function passiveNet(bars, from, to, cash, costModel, dividends) {
  const slice = sliceBars(bars, from, to);
  if (slice.length < 2) return 0;
  const held = passiveBuyHold(slice, { startingCash: cash, costModel });
  if (!held.ok) return 0;
  const startKey = new Date(slice[0].openTime).toISOString().slice(0, 10);
  const endKey = new Date(slice.at(-1).openTime).toISOString().slice(0, 10);
  const dividendCash = (dividends || [])
    .filter(item => item.exDate >= startKey && item.exDate <= endKey)
    .reduce((sum, item) => sum + item.amount, 0) * (cash / slice[0].open);
  return held.endEquity + dividendCash - cash;
}

export function rowsFor(bars, costModel, borrow) {
  const rows = [];
  for (const strategyId of STRATEGY_IDS) {
    const result = runBacktest({ bars, strategyFilter: strategyId, startingCash: 1000, costModel, riskFraction: 0.005 });
    rows.push({
      strategy: strategyId,
      kind: "long",
      trades: result.ok ? result.trades : 0,
      net: result.ok ? moneyRound(result.netPnl) : 0,
      pf: result.ok ? Math.round((result.profitFactor || 0) * 100) / 100 : 0,
    });
  }
  const short = runShortBacktest({ bars, startingCash: 1000, costModel, borrowBpsPerBar: borrow, riskFraction: 0.005 });
  rows.push({
    strategy: "simulated_short",
    kind: "short",
    trades: short.ok ? short.trades : 0,
    net: short.ok ? moneyRound(short.netPnl) : 0,
    pf: short.ok ? Math.round((short.profitFactor || 0) * 100) / 100 : 0,
  });
  return rows.map(row => ({ ...row, eligible: row.trades >= 8 && row.net > 0 && row.pf > 1 }));
}

export function scoreLocked(history, from, locked, costModel, borrow) {
  if (!locked || locked.strategy === "cash") return [];
  const cut = history.findIndex(bar => bar.openTime >= from);
  if (cut < 80) return [];
  const selection = { strategyId: locked.strategy, kind: locked.kind };
  return scoreSelection(history.slice(Math.max(0, cut - 70)), selection, {
    fromTime: history[cut].openTime,
    costModel,
    borrowBpsPerBar: borrow,
    riskFraction: locked.risk,
  });
}

async function loadCrypto(symbol, interval, bars) {
  const history = closedBars(await fetchHistory({ symbol, interval, bars }));
  return history;
}

async function loadEquity(symbol, assetClass) {
  const to = new Date().toISOString().slice(0, 10);
  const url = `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/historical?assetclass=${assetClass}&fromdate=2023-01-01&todate=${to}&limit=1200`;
  let last = "no response";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, { headers: NASDAQ_HEADERS, signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error(`Nasdaq ${symbol} ${response.status}`);
      const bars = closedBars(parseNasdaqDaily(await response.json(), symbol));
      let dividends = [];
      try {
        const divUrl = `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/dividends?assetclass=${assetClass}`;
        const div = await fetch(divUrl, { headers: NASDAQ_HEADERS, signal: AbortSignal.timeout(15000) });
        if (div.ok) dividends = parseNasdaqDividends(await div.json());
      } catch { /* A missing dividend file does not block the price history. */ }
      return { bars, dividends };
    } catch (error) {
      last = redact(error?.message || error);
      await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
  throw new Error(last);
}

async function probeSource(name) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(name === "gdelt"
      ? "https://api.gdeltproject.org/api/v2/doc/doc?query=bitcoin&mode=artlist&maxrecords=5&format=json&startdatetime=20240601000000&enddatetime=20240630000000"
      : "https://data.sec.gov/submissions/CIK0000320193.json", {
      headers: name === "sec" ? { "User-Agent": "Jarvis research https://buxme.co", Accept: "application/json" } : { Accept: "application/json" },
      signal: controller.signal,
    });
    return { name, status: response.status, usable: response.ok, note: response.ok ? "Response received. Not used to choose a trade, because no point-in-time rule was fit on the training window." : "Not usable for a point-in-time sentiment or filing rule." };
  } catch (error) {
    return { name, status: 0, usable: false, note: redact(error?.message || error) };
  } finally {
    clearTimeout(timer);
  }
}

function promptFor(packet, label) {
  return [
    "Choose one paper-trading rule per symbol. You only have training-window results through the cut. You do not have later prices.",
    "Do not invent prices, headlines, or filings. A sentiment or filing feed was not supplied.",
    "Use cash unless the row is eligible. Eligible means at least 8 training trades, profit factor above 1, and positive net after the book's costs.",
    "risk must be 0.0025, 0.005, or 0.01. The fair comparison uses 0.005. A different risk is recorded separately.",
    "The objective is to beat buy-and-hold after costs on later unseen data, not to maximize training profit.",
    `Protocol: ${label}.`,
    "Reply with one compact JSON object and no markdown. Keep each reason under eight words.",
    "Shape: {\"choices\":[{\"symbol\":\"...\",\"strategy\":\"momentum|mean_reversion|breakout|trend_following|volume_impulse|volatility_breakout|trend_pullback|simulated_short|cash\",\"risk\":0.005,\"reason\":\"short\"}]}",
    JSON.stringify(packet),
  ].join("\n");
}

function revisionPrompt(packet) {
  return [
    "These are your own validation results for 2024-07-01 through 2024-12-31. The final test after 2025-01-01 is hidden.",
    "You may switch a symbol to cash or to another strategy that was eligible on the original training window. Do not invent a new strategy.",
    "Reply with the same JSON shape.",
    JSON.stringify(packet),
  ].join("\n");
}

async function complete(credential, model, content, maxTokens) {
  const headers = gatewayHeaders(credential);
  const response = await fetch(GATEWAY, {
    method: "POST",
    headers,
    body: JSON.stringify({ model, messages: [{ role: "user", content }], max_tokens: maxTokens }),
    signal: AbortSignal.timeout(45000),
  });
  const text = await response.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = null; }
  const reply = String(body?.choices?.[0]?.message?.content || "");
  return {
    requested: model,
    model: body?.model || model,
    status: response.status,
    finishReason: String(body?.choices?.[0]?.finish_reason || ""),
    reply,
    promptTokens: Number(body?.usage?.prompt_tokens) || 0,
    completionTokens: Number(body?.usage?.completion_tokens) || 0,
    error: response.ok ? "" : redact(body?.error?.message || text),
  };
}

export function bookDefinitions(loaded) {
  const byBook = {
    major_crypto: { id: "major_crypto", label: "Major cryptocurrencies", cash: 2000, symbols: MAJORS },
    meme_alt: { id: "meme_alt", label: "Meme coins and altcoins", cash: 2000, symbols: MEMES },
    stocks: { id: "stocks", label: "Individual stocks", cash: 2000, symbols: STOCKS },
    etf: { id: "etf", label: "ETFs and long-term investments", cash: 2000, symbols: ETFS },
  };
  const books = Object.values(byBook).map(book => ({
    ...book,
    symbols: book.symbols.filter(symbol => loaded.has(symbol)),
  })).filter(book => book.symbols.length);
  const all = [...books.flatMap(book => book.symbols)];
  books.push({ id: "mixed", label: "Mixed-market active trading", cash: 2000, symbols: all });
  books.push({ id: "autonomous", label: "Autonomous paper book", cash: 10000, symbols: all });
  return books;
}

export function assemble(book, scored, windows) {
  const symbols = book.symbols.filter(symbol => scored[symbol]);
  if (!symbols.length) return null;
  const scaleFor = cash => (cash / symbols.length) / 1000;
  const result = { id: book.id, label: book.label, start: book.cash, symbols, windows: {} };
  for (const window of windows) {
    let trades = [];
    let passive = 0;
    for (const symbol of symbols) {
      const row = scored[symbol];
      let scaled = scaleTrades(tradesInWindow(row.trades, window.from, window.to), scaleFor(book.cash));
      if (row.liquidity) scaled = applyLiquidityCharge(scaled, row.liquidity);
      trades = trades.concat(scaled);
      passive += passiveNet(row.bars, window.from, window.to, book.cash / symbols.length, row.costModel, row.dividends);
    }
    const metrics = slim(windowMetrics(trades, book.cash, window.from, window.to));
    result.windows[window.id] = {
      ...metrics,
      from: new Date(window.from).toISOString().slice(0, 10),
      to: new Date(window.to).toISOString().slice(0, 10),
      passiveNet: moneyRound(passive),
      passiveGap: moneyRound((metrics?.net || 0) - passive),
    };
  }
  return result;
}

export function windowsFor(from, to) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return [];
  return [
    { id: "first_30_days", from, to: Math.min(to, from + 30 * DAY) },
    { id: "first_90_days", from, to: Math.min(to, from + 90 * DAY) },
    { id: "first_365_days", from, to: Math.min(to, from + 365 * DAY) },
    { id: "full_test", from, to },
  ];
}

async function scoreScalp(ready, ask) {
  const scalpSeries = [];
  for (const symbol of ["BTCUSDT", "ETHUSDT", "SOLUSDT"]) {
    try {
      const bars = closedBars(await loadCrypto(symbol, "15m", 40 * 96));
      const trainBars = 14 * 96;
      const train = bars.slice(0, trainBars);
      const rows = train.length >= 80 ? rowsFor(train, "crypto", 3 / 96) : [];
      const picked = selectStrategy(train, { costModel: "crypto", borrowBpsPerBar: 3 / 96, riskFraction: 0.005 });
      scalpSeries.push({
        symbol,
        bars,
        from: bars[trainBars]?.openTime || null,
        rows,
        deterministic: picked ? { symbol, strategy: picked.strategyId, risk: 0.005 } : { symbol, strategy: "cash", risk: 0.005 },
      });
    } catch (error) {
      scalpSeries.push({ symbol, error: redact(error?.message || error) });
    }
  }
  const scalpModel = ready.includes("openai/gpt-6-luna") ? "openai/gpt-6-luna" : ready[0];
  let scalpChoices = [];
  if (scalpModel && scalpSeries.some(row => row.rows)) {
    const scalpReply = await ask(scalpModel, promptFor(scalpSeries.filter(row => row.rows).map(row => ({
      symbol: row.symbol,
      rows: row.rows,
    })), "15-minute bars. The first 14 days are the only visible sample. Later bars are hidden."), "scalp_choice");
    if (scalpReply?.status === 200) scalpChoices = parseModelChoices(scalpReply.reply, new Set(scalpSeries.map(row => row.symbol)));
  }
  const rows = scalpSeries.map(row => {
    if (row.error) return { symbol: row.symbol, error: row.error };
    const modelChoice = acceptChoice(scalpChoices.find(item => item.symbol === row.symbol), row.rows);
    const deterministic = acceptChoice(row.deterministic, row.rows);
    const score = choice => {
      const trades = row.from ? scoreLocked(row.bars, row.from, { ...choice, risk: 0.005 }, "crypto", 3 / 96) : [];
      const net = moneyRound(trades.reduce((sum, trade) => sum + trade.pnl, 0));
      const passive = row.from ? passiveNet(row.bars, row.from, row.bars.at(-1).openTime, 1000, "crypto", []) : 0;
      return { strategy: choice.strategy, trades: trades.length, net, passiveNet: moneyRound(passive), passiveGap: moneyRound(net - passive) };
    };
    return {
      symbol: row.symbol,
      from: row.from ? new Date(row.from).toISOString() : null,
      deterministic: score(deterministic),
      model: scalpModel ? { model: scalpModel, ...score(modelChoice) } : null,
    };
  });
  return {
    interval: "15m",
    note: "The first 14 days are the only sample used to choose. Later 15-minute bars are scored once. Borrow is 3/96 of a basis point per bar. Models are not called on each bar.",
    rows,
  };
}

export async function runStudy(env = process.env) {
  const credentials = {
    url: String(env.NEXT_PUBLIC_SUPABASE_URL || "").trim(),
    key: String(env.SUPABASE_SERVICE_ROLE_KEY || "").trim(),
  };
  if (!credentials.url || !credentials.key) {
    console.log("ai paper study skipped: Jarvis state store is not configured");
    return { ok: false, reason: "store" };
  }
  const store = createSupabaseStore(credentials);
  const day = new Date().toISOString().slice(0, 10);
  const existing = await store.read(day);
  const recorded = existing.settings?.aiPaperStudy;
  const sameRecord = recorded?.version === STUDY_VERSION;
  const freshRecord = sameRecord && recorded?.status === "running" && Date.now() - Date.parse(recorded.startedAt) < 20 * 60 * 1000;
  if (sameRecord && (recorded?.status === "complete" || freshRecord || (recorded?.attempts || 0) >= 2)) {
    console.log("ai paper study skipped: already recorded");
    return { ok: false, reason: "done" };
  }
  const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let claimed = false;
  await store.update(day, state => {
    const current = state.settings?.aiPaperStudy;
    const same = current?.version === STUDY_VERSION;
    const fresh = same && current?.status === "running" && Date.now() - Date.parse(current.startedAt) < 20 * 60 * 1000;
    if (same && (current?.status === "complete" || fresh || (current?.attempts || 0) >= 2)) return;
    state.settings.aiPaperStudy = {
      status: "running",
      version: STUDY_VERSION,
      token,
      attempts: same ? (current?.attempts || 0) + 1 : 1,
      startedAt: new Date().toISOString(),
      realMoney: false,
    };
    claimed = true;
  });
  const after = await store.read(day);
  if (!claimed || after.settings?.aiPaperStudy?.token !== token) {
    console.log("ai paper study skipped: another run holds the lock");
    return { ok: false, reason: "locked" };
  }

  const study = {
    kind: "paper_ai_live",
    status: "running",
    token,
    version: STUDY_VERSION,
    attempts: after.settings?.aiPaperStudy?.attempts || 1,
    realMoney: false,
    ordersPlaced: 0,
    leverage: false,
    autoReload: "left_disabled",
    startedAt: new Date().toISOString(),
    ceilings: { dailyCents: DAILY_SPEND_CEILING_CENTS, monthlyCents: MONTHLY_SPEND_CEILING_CENTS, runCents: RUN_CAP_CENTS },
    calls: [],
    spendCents: 0,
    errors: [],
    previousRun: recorded?.version === 1 ? slimPrevious(recorded) : (recorded?.previousRun || null),
  };
    const deadline = Date.now() + 12 * 60 * 1000;
    const usage = openUsage(after.usage, new Date());
  const priorDaily = usage.spendCents;
  const priorMonth = usage.monthSpendCents;

  async function persist(status) {
    study.status = status;
    study.updatedAt = new Date().toISOString();
    await store.update(day, state => {
      state.settings.aiPaperStudy = study;
      if (study.spendCents > 0 || study.previousRun) {
        const live = openUsage(state.usage, new Date());
        const source = `ai_paper_v${STUDY_VERSION}`;
        const already = Number(live.bySource?.[source]) || 0;
        const delta = study.spendCents - already;
        if (delta > 0) recordSpend(live, delta, source);
        applyModelUsage(live, study.calls, source);
        if (study.previousRun && !live.paperV1Applied) {
          applyModelUsage(live, study.previousRun.calls, "ai_paper_v1");
          live.paperV1Applied = true;
        }
        state.usage = live;
      }
    });
  }

  function roomFor(model) {
    const estimate = estimateSpendCents({ prompt: 9000, completion: 2200 }, model);
    const next = study.spendCents + estimate;
    if (next > RUN_CAP_CENTS) return false;
    if (priorDaily + next > DAILY_SPEND_CEILING_CENTS) return false;
    if (priorMonth + next > MONTHLY_SPEND_CEILING_CENTS) return false;
    return true;
  }

  try {
    let gatewayToken = String(env.AI_GATEWAY_API_KEY || env.VERCEL_OIDC_TOKEN || "").trim();
    let source = env.AI_GATEWAY_API_KEY ? "api-key" : "oidc";
    if (!gatewayToken) {
      const oidc = await import("@vercel/oidc");
      gatewayToken = String(await oidc.getVercelOidcToken()).trim();
      source = "oidc";
    }
    if (!gatewayToken) throw new Error("The production AI Gateway login was not available.");
    const credential = { token: gatewayToken, source };

    const loaded = new Map();
    const failures = [];
    for (const symbol of [...MAJORS, ...MEMES]) {
      try {
        const bars = await loadCrypto(symbol, "1d", 1200);
        loaded.set(symbol, { symbol, bars, dividends: [], costModel: "crypto", borrow: 1, liquidity: MEMES.includes(symbol) ? 50 : 0 });
      } catch (error) {
        failures.push({ symbol, error: redact(error?.message || error) });
      }
    }
    for (const symbol of STOCKS) {
      try {
        const equity = await loadEquity(symbol, "stocks");
        loaded.set(symbol, { symbol, bars: equity.bars, dividends: equity.dividends, costModel: "us-equity", borrow: 0.3, liquidity: 0 });
      } catch (error) {
        failures.push({ symbol, error: redact(error?.message || error) });
      }
    }
    for (const symbol of ETFS) {
      try {
        const equity = await loadEquity(symbol, "etf");
        loaded.set(symbol, { symbol, bars: equity.bars, dividends: equity.dividends, costModel: "us-equity", borrow: 0.3, liquidity: 0 });
      } catch (error) {
        failures.push({ symbol, error: redact(error?.message || error) });
      }
    }
    study.market = { loaded: [...loaded.keys()], failures };

    const prepared = [];
    for (const row of loaded.values()) {
      const train = row.bars.filter(bar => bar.openTime < TRAIN_CUT);
      const three = row.bars.filter(bar => bar.openTime < THREE_CUT);
      prepared.push({
        ...row,
        trainRows: train.length >= 80 ? rowsFor(train, row.costModel, row.borrow) : [],
        threeRows: three.length >= 80 ? rowsFor(three, row.costModel, row.borrow) : [],
        regime: trainRegime(train),
      });
    }
    const symbols = new Set(prepared.map(row => row.symbol));
    const packet = prepared.map(row => ({
      symbol: row.symbol,
      regime: row.regime,
      trainBars: row.bars.filter(bar => bar.openTime < TRAIN_CUT).length,
      rows: row.trainRows,
    }));
    const threePacket = prepared.map(row => ({
      symbol: row.symbol,
      trainBars: row.bars.filter(bar => bar.openTime < THREE_CUT).length,
      rows: row.threeRows,
    }));

    async function ask(model, content, purpose) {
      if (Date.now() > deadline) {
        study.calls.push({ model, purpose, status: 0, error: "Stopped so the production build can finish.", promptTokens: 0, completionTokens: 0, costCents: 0 });
        return null;
      }
      if (!roomFor(model)) {
        study.calls.push({ model, purpose, status: 0, error: "Stopped before this call to stay inside the run cap and the $3 and $30 ceilings.", promptTokens: 0, completionTokens: 0, costCents: 0 });
        return null;
      }
      const result = await complete(credential, model, content, purpose === "probe" ? 16 : 2200);
      const costCents = estimateSpendCents({ prompt: result.promptTokens, completion: result.completionTokens }, result.model || model);
      const choices = purpose === "probe" ? [] : parseModelChoices(result.reply, symbols);
      study.spendCents += costCents;
      study.calls.push({
        ...result,
        reply: String(result.reply || "").slice(0, 2500),
        purpose,
        costCents,
        parsed: choices.length,
      });
      if (result.status === 401) throw new Error("The AI Gateway rejected the production login.");
      return result;
    }

    if (!prepared.length) {
      study.errors.push("No market history loaded.");
      await persist("failed");
      return { ok: false, reason: "market" };
    }

    const ready = [];
    for (const model of MODELS) {
      const probe = await ask(model, "Reply with the single word ready.", "probe");
      if (probe?.status === 200) ready.push(model);
    }
    study.readyModels = ready;
    await persist("running");
    study.scalping = await scoreScalp(ready, ask);
    await persist("running");

    const decisions = {};
    for (const model of ready) {
      const first = await ask(model, promptFor(packet, "Train through 2024-06-30. A later validation window is scored only after you choose. The test after 2025-01-01 is hidden."), "train_choice");
      const three = await ask(model, promptFor(threePacket, "Train only on bars before 2024-01-01. Everything after that date is hidden."), "three_year_choice");
      if (!first || first.status !== 200) {
        decisions[model] = { error: first?.error || "no reply", threeChoices: three?.status === 200 ? parseModelChoices(three.reply, symbols) : [] };
        continue;
      }
      const choices = parseModelChoices(first.reply, symbols);
      const validation = {};
      for (const row of prepared) {
        const locked = acceptChoice(choices.find(item => item.symbol === row.symbol), row.trainRows);
        const trades = scoreLocked(row.bars, TRAIN_CUT, { ...locked, risk: 0.005 }, row.costModel, row.borrow);
        const validTrades = tradesInWindow(trades, TRAIN_CUT, VALID_CUT - 1);
        validation[row.symbol] = {
          requested: locked.requested || locked.strategy,
          accepted: locked.strategy,
          trades: validTrades.length,
          net: moneyRound(validTrades.reduce((sum, trade) => sum + trade.pnl, 0)),
        };
      }
      let revised = null;
      if (model === "openai/gpt-6-luna" || model === "openai/gpt-6.2-sol") {
        const revision = await ask(model, revisionPrompt({ validation, eligible: packet }), "validation_revision");
        if (revision?.status === 200) revised = parseModelChoices(revision.reply, symbols);
      }
      decisions[model] = {
        choices,
        revised,
        threeChoices: three?.status === 200 ? parseModelChoices(three.reply, symbols) : [],
        validation,
      };
      await persist("running");
    }

    const testTo = Math.max(...prepared.map(row => row.bars.at(-1)?.openTime || 0));
    const threeTo = testTo;
    const testWindows = windowsFor(VALID_CUT, testTo);
    const threeWindows = windowsFor(THREE_CUT, threeTo);
    const books = bookDefinitions(loaded);

    function materialize(choiceRows, rowSource, from, riskMode) {
      const scored = {};
      for (const row of prepared) {
        const sourceRows = rowSource === "three" ? row.threeRows : row.trainRows;
        const choice = acceptChoice((choiceRows || []).find(item => item.symbol === row.symbol), sourceRows);
        const locked = riskMode === "adaptive" ? choice : { ...choice, risk: 0.005 };
        scored[row.symbol] = {
          trades: scoreLocked(row.bars, from, locked, row.costModel, row.borrow),
          bars: row.bars,
          costModel: row.costModel,
          dividends: row.dividends,
          liquidity: row.liquidity,
          choice: locked,
        };
      }
      return scored;
    }

    const protocols = [];
    const deterministicChoices = prepared.map(row => {
      const picked = selectStrategy(row.bars.filter(bar => bar.openTime < TRAIN_CUT), {
        costModel: row.costModel,
        borrowBpsPerBar: row.borrow,
        riskFraction: 0.005,
      });
      return { symbol: row.symbol, strategy: picked?.strategyId || "cash", risk: 0.005, reason: "deterministic training gate" };
    });
    const threeDeterministic = prepared.map(row => {
      const picked = selectStrategy(row.bars.filter(bar => bar.openTime < THREE_CUT), {
        costModel: row.costModel,
        borrowBpsPerBar: row.borrow,
        riskFraction: 0.005,
      });
      return { symbol: row.symbol, strategy: picked?.strategyId || "cash", risk: 0.005, reason: "deterministic 2023 gate" };
    });

    function protocolResult(id, note, choiceSet, rowSource, from, windows) {
      const approaches = {
        deterministic: materialize(choiceSet.deterministic, rowSource, from, "fixed"),
      };
      for (const [model, decision] of Object.entries(decisions)) {
        if (id.startsWith("three")) {
          if (decision.threeChoices?.length) approaches[model] = materialize(decision.threeChoices, rowSource, from, "fixed");
          continue;
        }
        if (decision.choices?.length) approaches[model] = materialize(decision.choices, rowSource, from, "fixed");
        if (decision.revised?.length) {
          approaches[`${model} revised`] = materialize(decision.revised, rowSource, from, "fixed");
          approaches[`${model} adaptive risk`] = materialize(decision.revised, rowSource, from, "adaptive");
        } else if (decision.choices?.length) {
          approaches[`${model} adaptive risk`] = materialize(decision.choices, rowSource, from, "adaptive");
        }
      }
      return {
        id,
        note,
        books: books.map(book => {
          const out = { id: book.id, label: book.label, start: book.cash, approaches: {} };
          for (const [name, scored] of Object.entries(approaches)) {
            out.approaches[name] = assemble(book, scored, windows)?.windows || {};
          }
          return out;
        }),
        choices: Object.fromEntries(Object.entries(approaches).map(([name, scored]) => [name, Object.fromEntries(Object.entries(scored).map(([symbol, row]) => [symbol, row.choice]))])),
      };
    }

    study.protocols = [
      protocolResult("held_out_from_2025", "Choices locked before 2025. Horizons are the first 30, 90, and 365 days of that test, plus the full test through the latest bar.", { deterministic: deterministicChoices }, "train", VALID_CUT, testWindows),
      protocolResult("three_year_from_2024", "Trained only on bars before 2024. The test runs from 2024 through the latest bar, about three years. This is a one-year train, not a three-year train.", { deterministic: threeDeterministic }, "three", THREE_CUT, threeWindows),
    ];

    study.sources = [await probeSource("gdelt"), await probeSource("sec")];
    study.preserved = {
      fiveBookNet: -43.74199164412227,
      autonomousNet: -127.66475608321329,
      note: "Earlier walk-forward losses. This study uses a different pre-registered cut and does not replace them.",
    };
    study.decisions = Object.fromEntries(Object.entries(decisions).map(([model, decision]) => [model, {
      error: decision.error || "",
      choices: decision.choices || [],
      revised: decision.revised || [],
      threeChoices: decision.threeChoices || [],
      validation: decision.validation || {},
    }]));
    delete study.token;
    await persist("complete");
    console.log(`ai paper study complete: ${study.spendCents} cents, models ${ready.join(",")}`);
    return { ok: true, spendCents: study.spendCents, models: ready };
  } catch (error) {
    study.errors.push(redact(error?.message || error));
    try { await persist("failed"); } catch { /* The build still continues. */ }
    console.error(`ai paper study failed open: ${redact(error?.message || error)}`);
    return { ok: false, reason: "failed" };
  }
}

async function main() {
  if (!shouldRun(process.env)) {
    console.log("ai paper study skipped: not a production build");
    return;
  }
  await runStudy(process.env);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(`ai paper study failed open: ${redact(error?.message || error)}`);
  });
}
