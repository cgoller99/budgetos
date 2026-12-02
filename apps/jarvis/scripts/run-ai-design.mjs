/**
 * Paper study where each model writes a rule. A deterministic engine then
 * searches that rule on the training window only. The test window is scored once.
 * It never places an order. A failure exits 0 so the site build can continue.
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
import { fetchHistory, parseNasdaqDaily, parseNasdaqDividends } from "../lib/trading/marketData.mjs";
import { closedBars } from "../lib/trading/simulation.mjs";
import {
  UTILIZATIONS,
  parseLock,
  parseSpec,
  precomputeSymbol,
  roundMetric,
  scoreSpec,
  searchTraining,
  snapSpec,
  windowProfile,
} from "../lib/trading/specEngine.mjs";

try { setDefaultResultOrder("ipv4first"); } catch { /* quote hosts are retried */ }

const VERSION = 1;
const RUN_CAP_CENTS = 150;
const GATEWAY = "https://ai-gateway.vercel.sh/v1/chat/completions";
const MODELS = [
  "openai/gpt-6-luna",
  "openai/gpt-4o-mini",
  "openai/gpt-6.2-sol",
  "anthropic/claude-sonnet-5.5",
  "anthropic/claude-opus-5.5",
  "openai/gpt-6.2-astra",
];
const MAJORS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT"];
const MEMES = ["DOGEUSDT", "SHIBUSDT", "PEPEUSDT", "BONKUSDT"];
const STOCKS = ["AAPL", "MSFT", "NVDA", "TSLA", "AMZN", "GOOGL", "META"];
const ETFS = ["SPY", "QQQ", "VOO", "VTI", "SCHD"];
const TRAIN_CUT = Date.parse("2024-07-01T00:00:00.000Z");
const TEST_CUT = Date.parse("2025-01-01T00:00:00.000Z");
const THREE_CUT = Date.parse("2024-01-01T00:00:00.000Z");
const CASH = 10000;
const NASDAQ = { Accept: "application/json", Origin: "https://www.nasdaq.com", Referer: "https://www.nasdaq.com/" };
const COSTS = {
  crypto: { fee: 10, sell: 10, slip: 5, spread: 4, borrow: 3 },
  "us-equity": { fee: 1, sell: 1.278, slip: 2, spread: 2, borrow: 0.3 },
};

export function shouldRun(env = process.env) {
  if (String(env.AI_GATEWAY_API_KEY || "").trim()) return true;
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "production") return false;
  return String(env.VERCEL_PROJECT_NAME || "") === "budgetos";
}

function redact(value) {
  return String(value || "").replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]").replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "sk-[redacted]").slice(0, 300);
}

function packet(seriesMap, from, to) {
  const rows = [];
  for (const [symbol, series] of seriesMap) {
    const profile = windowProfile(series.prep, from, to);
    if (!profile) continue;
    rows.push({
      symbol,
      bars: profile.bars,
      returnPct: roundMetric(profile.trainReturn * 100) / 100,
      maxDrawdown: roundMetric(profile.maxDrawdown * 100) / 100,
      last60: roundMetric(profile.last60 * 100) / 100,
    });
  }
  return rows;
}

function designPrompt(rows, label) {
  return [
    "Design one original paper-trading rule. You control the symbols, the core holding, the active signal, position holding time, and the stop.",
    "Use only the training profiles below. Do not invent prices, headlines, or later results.",
    "A core sleeve buys and holds. An active sleeve enters and exits. coreWeight is the share of deployed capital in the core. The rest is active.",
    "No leverage. Deployed capital will later be tested at 25, 50, 75, and 100 percent. Design the rule, not the idle-cash percentage.",
    "The objective is to beat both a fully invested buy-and-hold of your symbols and a buy-and-hold scaled to the same average exposure, after costs.",
    "Allowed symbols are the profiles. entry is sma_cross, rsi, breakout, momentum, pullback, or trend. side is long or long_short. fast is 10, 20, or 40. slow is 50, 100, or 150. hold is 10, 20, 60, or 120 bars. stopAtr is 0, 2, or 4. rsi is 25, 35, or 45. coreWeight is 0, 0.25, 0.5, 0.75, or 1.",
    label,
    "Reply with one compact JSON object and no markdown:",
    "{\"coreSymbols\":[\"SPY\"],\"coreWeight\":0.5,\"activeSymbols\":[\"AAPL\"],\"side\":\"long\",\"entry\":\"pullback\",\"fast\":20,\"slow\":100,\"hold\":60,\"stopAtr\":2,\"rsi\":35,\"note\":\"short reason\"}",
    JSON.stringify(rows),
  ].join("\n");
}

function revisionPrompt(table) {
  return [
    "These rows were produced by a deterministic search of your rule on the training window only. worstFold is the weakest of four chronological training folds. The final test is hidden.",
    "confirmationNet is the following training segment, still before the final test. Use it to reject a rule that already failed. Do not invent a new rule.",
    "Reply with {\"lock\":\"the id\"} or {\"lock\":\"cash\"}.",
    JSON.stringify(table),
  ].join("\n");
}

function slim(score) {
  if (!score) return null;
  return {
    net: roundMetric(score.net),
    ending: roundMetric(score.ending),
    returnPct: Math.round((score.returnPct || 0) * 10000) / 10000,
    trades: score.trades,
    winRate: Math.round((score.winRate || 0) * 1000) / 1000,
    costs: roundMetric(score.costs),
    maxDrawdown: Math.round((score.maxDrawdown || 0) * 10000) / 10000,
    avgExposure: Math.round((score.avgExposure || 0) * 1000) / 1000,
    fullyInvestedNet: roundMetric(score.fullyInvestedNet),
    matchedNet: roundMetric(score.matchedNet),
    excessVsFull: roundMetric(score.excessVsFull),
    excessVsMatched: roundMetric(score.excessVsMatched),
    tStat: score.tStat == null ? null : Math.round(score.tStat * 100) / 100,
    pValue: score.pValue == null ? null : Math.round(score.pValue * 1000) / 1000,
    tStatVsFull: score.tStatVsFull == null ? null : Math.round(score.tStatVsFull * 100) / 100,
    pValueVsFull: score.pValueVsFull == null ? null : Math.round(score.pValueVsFull * 1000) / 1000,
    daysCompared: score.daysCompared || 0,
    positiveMonths: score.positiveMonths || 0,
    months: score.months || 0,
  };
}

function cashScore(benchmark) {
  return {
    net: 0,
    ending: CASH,
    returnPct: 0,
    trades: 0,
    winRate: 0,
    costs: 0,
    maxDrawdown: 0,
    avgExposure: 0,
    fullyInvestedNet: benchmark.fullyInvestedNet,
    matchedNet: 0,
    excessVsFull: roundMetric(0 - benchmark.fullyInvestedNet),
    excessVsMatched: 0,
    tStat: null,
    pValue: null,
    tStatVsFull: null,
    pValueVsFull: null,
    daysCompared: 0,
    positiveMonths: 0,
    months: benchmark.months,
    locked: "cash",
  };
}

function leader(row) {
  return {
    id: row.id,
    entry: row.spec.entry,
    side: row.spec.side,
    coreSymbols: row.spec.coreSymbols,
    activeSymbols: row.spec.activeSymbols,
    coreWeight: row.spec.coreWeight,
    fast: row.spec.fast,
    slow: row.spec.slow,
    hold: row.spec.hold,
    stopAtr: row.spec.stopAtr,
    rsi: row.spec.rsi,
    worstFold: roundMetric(row.worstFold),
    trainNet: roundMetric(row.trainNet),
    trades: row.trades,
  };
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

async function loadCrypto(symbol) {
  return closedBars(await fetchHistory({ symbol, interval: "1d", bars: 1200 }));
}

async function loadEquity(symbol, assetClass) {
  const to = new Date().toISOString().slice(0, 10);
  const url = `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/historical?assetclass=${assetClass}&fromdate=2023-01-01&todate=${to}&limit=1200`;
  let last = "no response";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, { headers: NASDAQ, signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error(`Nasdaq ${symbol} ${response.status}`);
      const history = closedBars(parseNasdaqDaily(await response.json(), symbol));
      let dividends = [];
      try {
        const div = await fetch(`https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/dividends?assetclass=${assetClass}`, { headers: NASDAQ, signal: AbortSignal.timeout(15000) });
        if (div.ok) dividends = parseNasdaqDividends(await div.json());
      } catch { /* price history still stands */ }
      return { history, dividends };
    } catch (error) {
      last = redact(error?.message || error);
      await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  throw new Error(last);
}

function asSeries(symbol, history, dividends) {
  const crypto = symbol.endsWith("USDT");
  return {
    prep: precomputeSymbol(history),
    cost: crypto ? COSTS.crypto : COSTS["us-equity"],
    liquidityBps: MEMES.includes(symbol) ? 50 : 0,
    dividends: dividends || [],
  };
}

async function complete(credential, model, content) {
  const response = await fetch(GATEWAY, {
    method: "POST",
    headers: gatewayHeaders(credential),
    body: JSON.stringify({ model, messages: [{ role: "user", content }], max_tokens: 700 }),
    signal: AbortSignal.timeout(45000),
  });
  const text = await response.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = null; }
  return {
    requested: model,
    model: body?.model || model,
    status: response.status,
    finishReason: String(body?.choices?.[0]?.finish_reason || ""),
    reply: String(body?.choices?.[0]?.message?.content || ""),
    promptTokens: Number(body?.usage?.prompt_tokens) || 0,
    completionTokens: Number(body?.usage?.completion_tokens) || 0,
    error: response.ok ? "" : redact(body?.error?.message || text),
  };
}

export async function runDesign(env = process.env) {
  const url = String(env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !key) {
    console.log("ai design study skipped: Jarvis state store is not configured");
    return { ok: false, reason: "store" };
  }
  const store = createSupabaseStore({ url, key });
  const day = new Date().toISOString().slice(0, 10);
  const existing = await store.read(day);
  const prior = existing.settings?.aiPaperDesign;
  const fresh = prior?.version === VERSION && prior?.status === "running" && Date.now() - Date.parse(prior.startedAt) < 20 * 60 * 1000;
  if (prior?.version === VERSION && (prior.status === "complete" || fresh || (prior.attempts || 0) >= 2)) {
    console.log("ai design study skipped: already recorded");
    return { ok: false, reason: "done" };
  }
  const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let claimed = false;
  await store.update(day, state => {
    const current = state.settings?.aiPaperDesign;
    const same = current?.version === VERSION;
    const running = same && current?.status === "running" && Date.now() - Date.parse(current.startedAt) < 20 * 60 * 1000;
    if (same && (current?.status === "complete" || running || (current?.attempts || 0) >= 2)) return;
    state.settings.aiPaperDesign = {
      status: "running",
      version: VERSION,
      token,
      attempts: same ? (current?.attempts || 0) + 1 : 1,
      startedAt: current?.startedAt || new Date().toISOString(),
      realMoney: false,
      resume: same ? {
        spendCents: Number(current.spendCents) || 0,
        calls: current.calls || [],
        protocols: current.protocols || [],
        misses: current.misses || [],
        readyModels: current.readyModels || [],
        simulationCount: Number(current.simulationCount) || 0,
      } : null,
    };
    claimed = true;
  });
  const after = await store.read(day);
  if (!claimed || after.settings?.aiPaperDesign?.token !== token) return { ok: false, reason: "locked" };

  const study = {
    kind: "paper_ai_design",
    version: VERSION,
    status: "running",
    realMoney: false,
    ordersPlaced: 0,
    leverage: false,
    autoReload: "left_disabled",
    startingCash: CASH,
    utilizations: UTILIZATIONS,
    startedAt: new Date().toISOString(),
    ceilings: { dailyCents: DAILY_SPEND_CEILING_CENTS, monthlyCents: MONTHLY_SPEND_CEILING_CENTS, runCents: RUN_CAP_CENTS },
    calls: Array.isArray(after.settings?.aiPaperDesign?.resume?.calls) ? after.settings.aiPaperDesign.resume.calls : [],
    misses: Array.isArray(after.settings?.aiPaperDesign?.resume?.misses) ? after.settings.aiPaperDesign.resume.misses : [],
    spendCents: Number(after.settings?.aiPaperDesign?.resume?.spendCents) || 0,
    errors: [],
    preservedStudy: "settings.aiPaperStudy",
    significance: "A p-value is a two-sided normal approximation and is present only when at least 60 daily excess returns exist.",
  };
  const usage = openUsage(after.usage, new Date());
  const priorDaily = usage.spendCents;
  const priorMonth = usage.monthSpendCents;
  const deadline = Date.now() + 12 * 60 * 1000;

  async function persist(status) {
    study.status = status;
    study.updatedAt = new Date().toISOString();
    await store.update(day, state => {
      state.settings.aiPaperDesign = study;
      const live = openUsage(state.usage, new Date());
      const source = "ai_paper_v3";
      const already = Number(live.bySource?.[source]) || 0;
      const delta = study.spendCents - already;
      if (delta > 0) recordSpend(live, delta, source);
      applyModelUsage(live, study.calls, source);
      state.usage = live;
    });
  }

  function roomFor(model) {
    const estimate = estimateSpendCents({ prompt: 4000, completion: 800 }, model);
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
      try { loaded.set(symbol, asSeries(symbol, await loadCrypto(symbol), [])); }
      catch (error) { failures.push({ symbol, error: redact(error?.message || error) }); }
    }
    for (const symbol of STOCKS) {
      try {
        const equity = await loadEquity(symbol, "stocks");
        loaded.set(symbol, asSeries(symbol, equity.history, equity.dividends));
      } catch (error) { failures.push({ symbol, error: redact(error?.message || error) }); }
    }
    for (const symbol of ETFS) {
      try {
        const equity = await loadEquity(symbol, "etf");
        loaded.set(symbol, asSeries(symbol, equity.history, equity.dividends));
      } catch (error) { failures.push({ symbol, error: redact(error?.message || error) }); }
    }
    study.market = { loaded: [...loaded.keys()], failures };
    const universe = new Set(loaded.keys());
    if (!universe.size) {
      study.errors.push("No market history loaded.");
      await persist("failed");
      return { ok: false, reason: "market" };
    }
    const end = Math.max(...[...loaded.values()].map(series => series.prep.time[series.prep.n - 1] || 0));
    const protocols = [
      { id: "held_out_from_2025", trainFrom: 0, trainTo: TRAIN_CUT, confirmTo: TEST_CUT, testFrom: TEST_CUT, testTo: end, revise: true },
      { id: "three_year_from_2024", trainFrom: 0, trainTo: THREE_CUT, confirmTo: null, testFrom: THREE_CUT, testTo: end, revise: false },
    ];

    async function ask(model, content, purpose) {
      if (Date.now() > deadline || !roomFor(model)) {
        study.calls.push({ model, purpose, status: 0, error: "Stopped to stay inside the time and spending limits.", promptTokens: 0, completionTokens: 0, costCents: 0 });
        return null;
      }
      const result = await complete(credential, model, content);
      const billed = MODELS.includes(result.model) ? result.model : model;
      const costCents = estimateSpendCents({ prompt: result.promptTokens, completion: result.completionTokens }, billed);
      study.spendCents += costCents;
      study.calls.push({ ...result, model: billed, returnedModel: result.model, reply: result.reply.slice(0, 2000), purpose, costCents });
      if (result.status === 401) throw new Error("The AI Gateway rejected the production login.");
      return result;
    }

    const ready = Array.isArray(after.settings?.aiPaperDesign?.resume?.readyModels)
      ? after.settings.aiPaperDesign.resume.readyModels.filter(model => MODELS.includes(model))
      : [];
    if (!ready.length) {
      for (const model of MODELS) {
        const probe = await ask(model, "Reply with the single word ready.", "probe");
        if (probe?.status === 200) ready.push(model);
      }
    }
    study.readyModels = ready;
    await persist("running");

    const baselineSpec = snapSpec({
      coreSymbols: ["SPY", "QQQ"].filter(symbol => universe.has(symbol)),
      activeSymbols: ["AAPL", "MSFT", "NVDA", "BTCUSDT"].filter(symbol => universe.has(symbol)),
      coreWeight: 0.5,
      entry: "trend",
      side: "long",
      fast: 20,
      slow: 100,
      hold: 60,
      stopAtr: 2,
      rsi: 35,
      note: "pre-registered grid baseline",
    }, universe);

    const dayMs = 24 * 60 * 60 * 1000;
    function testWindows(from, to) {
      return [
        ["30d", from, Math.min(to, from + 30 * dayMs)],
        ["90d", from, Math.min(to, from + 90 * dayMs)],
        ["365d", from, Math.min(to, from + 365 * dayMs)],
        ["full", from, to],
      ];
    }
    function scoreLocked(spec, protocol, cashOnly = false) {
      const byUtilization = {};
      for (const utilization of UTILIZATIONS) {
        const windows = {};
        for (const [label, start, end] of testWindows(protocol.testFrom, protocol.testTo)) {
          const scored = slim(scoreSpec(loaded, spec, { from: start, to: end, cash: CASH, utilization }));
          windows[label] = cashOnly ? cashScore(scored) : scored;
        }
        byUtilization[String(utilization)] = windows;
      }
      return byUtilization;
    }
    function protocolRecord(protocol, models) {
      return {
        id: protocol.id,
        trainTo: new Date(protocol.trainTo).toISOString().slice(0, 10),
        testFrom: new Date(protocol.testFrom).toISOString().slice(0, 10),
        testTo: new Date(protocol.testTo).toISOString().slice(0, 10),
        note: protocol.revise
          ? "The model wrote the rule from training profiles through 2024-06-30, saw the training search and the second half of 2024, then locked an id. The 2025 window was scored once at 25, 50, 75, and 100 percent."
          : "The model wrote the rule from profiles before 2024 only. The window from 2024 onward was scored once at 25, 50, 75, and 100 percent.",
        models,
      };
    }
    const results = (Array.isArray(after.settings?.aiPaperDesign?.resume?.protocols) ? after.settings.aiPaperDesign.resume.protocols : [])
      .map(row => ({ ...row, models: [...(row.models || [])] }));
    for (const protocol of protocols) {
      const profiles = packet(loaded, protocol.trainFrom, protocol.trainTo);
      const priorRow = results.find(row => row.id === protocol.id);
      const scored = priorRow ? [...priorRow.models] : [];
      const finished = new Set(scored.map(row => row.model));
      const trainTo = protocol.trainTo - 1;
      if (baselineSpec && !finished.has("deterministic_grid")) {
        try {
          const baseline = searchTraining(loaded, baselineSpec, { from: protocol.trainFrom, to: trainTo, cash: CASH });
          if (baseline.winner) {
            scored.push({
              model: "deterministic_grid",
              simulations: baseline.simulations,
              lock: baseline.winner.id,
              spec: baseline.winner.spec,
              byUtilization: scoreLocked(baseline.winner.spec, protocol),
            });
          }
        } catch (error) {
          study.misses.push({ model: "deterministic_grid", protocol: protocol.id, error: redact(error?.message || error) });
        }
      }
      for (const model of ready) {
        if (finished.has(model)) continue;
        const reply = await ask(model, designPrompt(profiles, `Training window ends ${new Date(protocol.trainTo).toISOString().slice(0, 10)}. Later prices are hidden.`), `${protocol.id}_design`);
        const spec = reply?.status === 200 ? parseSpec(reply.reply, universe) : null;
        if (!spec) {
          study.misses.push({ model, protocol: protocol.id, error: reply?.error || "The reply was not a usable rule." });
          continue;
        }
        let search;
        try {
          search = searchTraining(loaded, spec, { from: protocol.trainFrom, to: trainTo, cash: CASH });
        } catch (error) {
          study.misses.push({ model, protocol: protocol.id, error: redact(error?.message || error) });
          continue;
        }
        try {
          const ids = new Set(search.rows.map(row => row.id));
          let lockId = search.winner?.id || "cash";
          if (protocol.revise && search.winner) {
            const top = search.rows.slice(0, 8).map(leader);
            const bottom = search.rows.slice(-3).map(leader);
            for (const row of [...top, ...bottom]) {
              const found = search.rows.find(item => item.id === row.id);
              const confirm = scoreSpec(loaded, found.spec, {
                from: protocol.trainTo,
                to: protocol.confirmTo - 1,
                cash: CASH,
                utilization: 1,
              });
              row.confirmationNet = roundMetric(confirm.net);
              row.confirmationDrawdown = Math.round((confirm.maxDrawdown || 0) * 1000) / 1000;
            }
            const revision = await ask(model, revisionPrompt({ simulations: search.simulations, leaders: top, laggards: bottom }), `${protocol.id}_lock`);
            const lock = revision?.status === 200 ? parseLock(revision.reply, ids) : null;
            lockId = lock?.id || lockId;
          }
          const chosen = lockId === "cash" ? spec : search.rows.find(row => row.id === lockId)?.spec;
          scored.push({
            model,
            simulations: search.simulations,
            lock: lockId,
            proposed: spec,
            spec: chosen,
            byUtilization: chosen ? scoreLocked(chosen, protocol, lockId === "cash") : null,
          });
          const record = protocolRecord(protocol, scored);
          const index = results.findIndex(row => row.id === protocol.id);
          if (index >= 0) results[index] = record;
          else results.push(record);
          study.protocols = results;
          study.simulationCount = study.protocols.reduce((sum, protocolRow) => sum + protocolRow.models.reduce((inner, modelRow) => inner + (modelRow.simulations || 0), 0), 0);
          await persist("running");
        } catch (error) {
          study.misses.push({ model, protocol: protocol.id, error: redact(error?.message || error) });
        }
      }
      const record = protocolRecord(protocol, scored);
      const index = results.findIndex(row => row.id === protocol.id);
      if (index >= 0) results[index] = record;
      else results.push(record);
      study.protocols = results;
      study.simulationCount = results.reduce((sum, protocolRow) => sum + protocolRow.models.reduce((inner, modelRow) => inner + (modelRow.simulations || 0), 0), 0);
      await persist("running");
    }
    await persist("complete");
    const summary = (study.protocols || []).map(protocolRow => ({
      id: protocolRow.id,
      models: (protocolRow.models || []).map(modelRow => ({
        model: modelRow.model,
        lock: modelRow.lock,
        simulations: modelRow.simulations,
        full: Object.fromEntries(Object.entries(modelRow.byUtilization || {}).map(([utilization, windows]) => [utilization, windows?.full || null])),
      })),
    }));
    console.log(`ai design study complete: ${study.spendCents} cents, simulations ${study.simulationCount}`);
    console.log(JSON.stringify(summary));
    return { ok: true, spendCents: study.spendCents, simulations: study.simulationCount };
  } catch (error) {
    study.errors.push(redact(error?.message || error));
    try { await persist("failed"); } catch { /* the site build still continues */ }
    console.error(`ai design study failed open: ${redact(error?.message || error)}`);
    return { ok: false, reason: "failed" };
  }
}

async function main() {
  if (!shouldRun(process.env)) {
    console.log("ai design study skipped: not the budgetos production build");
    return;
  }
  await runDesign(process.env);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(`ai design study failed open: ${redact(error?.message || error)}`);
  });
}
