/**
 * Asks each model for one cross-sectional paper rule and stores it.
 * The wide simulation runs locally. This script never places an order.
 * A failure exits 0 so the site build can continue.
 */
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
import { parseBreadthSpec } from "../lib/trading/breadthEngine.mjs";

const VERSION = 1;
const STUDY_KEY = "aiPaperBreadthRevision";
const SPEND_SOURCE = "ai_paper_v5";
const RUN_CAP_CENTS = 140;
const GATEWAY = "https://ai-gateway.vercel.sh/v1/chat/completions";
const MODELS = [
  "openai/gpt-6-luna",
  "openai/gpt-4o-mini",
  "anthropic/claude-sonnet-5.5",
  "openai/gpt-6.2-sol",
  "anthropic/claude-opus-5.5",
  "openai/gpt-6.2-astra",
];
const PROMPT = [
  "Revise your paper rule using only these training results. Training ends before 2024. The later test is hidden. Do not name a ticker.",
  "The same engine ranks the universe and holds the top names. Stocks under $5 and bars under $1,000,000 of dollar volume are skipped. No leverage.",
  "Your previous rule's training result, on $10,000:",
  "luna relative_strength lookback 60 hold 20 names 20 invested 0.75: net +6926, max drawdown 36.7%, win rate 41%, profit factor 1.21, costs 1182, positive months 38 of 78, Sharpe 0.41.",
  "mini relative_strength lookback 20 hold 20 names 10 invested 1: net +2292, max drawdown 41.5%, win rate 42%, profit factor 1.06, costs 1807, positive months 35 of 78, Sharpe 0.18.",
  "sol relative_strength lookback 120 hold 20 names 20 invested 0.75: net +32474, max drawdown 36.7%, win rate 51%, profit factor 1.82, positive months 49 of 78, Sharpe 0.81.",
  "astra momentum lookback 120 hold 20 names 20 invested 1: net +51328, max drawdown 41.7%, win rate 54%, profit factor 1.95, positive months 51 of 78, Sharpe 0.87.",
  "sonnet momentum lookback 60 hold 20 names 20 risk_on invested 0.75: net +8349, max drawdown 30.1%, win rate 47%, profit factor 1.31, positive months 40 of 78, Sharpe 0.44.",
  "opus momentum lookback 120 hold 20 names 20 large cap risk_on invested 1: net +19533, max drawdown 27.1%, win rate 52%, profit factor 1.82, positive months 42 of 78, Sharpe 0.76.",
  "Shared weakness: every rule still had a large training drawdown, and none was positive in every month. High turnover spent more on costs than it gained for the weaker rules.",
  "Reply with one revised JSON object and no markdown. If you need news or earnings, reply {\"unavailable\":\"news\"}.",
  "{\"market\":\"stocks\",\"rank\":\"momentum\",\"lookback\":120,\"holdBars\":60,\"names\":10,\"regime\":\"any\",\"liquidity\":\"liquid\",\"cap\":\"any\",\"stopLoss\":0.1,\"minScore\":0,\"invested\":1,\"note\":\"what you changed\"}",
].join("\n");

export function shouldRun(env = process.env) {
  if (String(env.AI_GATEWAY_API_KEY || "").trim()) return true;
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "production") return false;
  return String(env.VERCEL_PROJECT_NAME || "") === "budgetos";
}

function redact(value) {
  return String(value || "").replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]").replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "sk-[redacted]").slice(0, 300);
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

export async function runBreadth(env = process.env) {
  const url = String(env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !key) {
    console.log("ai breadth study skipped: Jarvis state store is not configured");
    return { ok: false, reason: "store" };
  }
  const store = createSupabaseStore({ url, key });
  const day = new Date().toISOString().slice(0, 10);
  const existing = await store.read(day);
  const prior = existing.settings?.aiPaperBreadthRevision;
  const fresh = prior?.version === VERSION && prior?.status === "running" && Date.now() - Date.parse(prior.startedAt) < 20 * 60 * 1000;
  if (prior?.version === VERSION && (prior.status === "complete" || fresh || (prior.attempts || 0) >= 2)) {
    console.log("ai breadth study skipped: already recorded");
    return { ok: false, reason: "done" };
  }
  const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let claimed = false;
  await store.update(day, state => {
    const current = state.settings?.aiPaperBreadthRevision;
    const same = current?.version === VERSION;
    const running = same && current?.status === "running" && Date.now() - Date.parse(current.startedAt) < 20 * 60 * 1000;
    if (same && (current?.status === "complete" || running || (current?.attempts || 0) >= 2)) return;
    state.settings.aiPaperBreadthRevision = {
      status: "running",
      version: VERSION,
      token,
      attempts: same ? (current?.attempts || 0) + 1 : 1,
      startedAt: current?.startedAt || new Date().toISOString(),
      realMoney: false,
      resume: same ? {
        spendCents: Number(current.spendCents) || 0,
        calls: current.calls || [],
        specs: current.specs || [],
        misses: current.misses || [],
      } : null,
    };
    claimed = true;
  });
  const after = await store.read(day);
  if (!claimed || after.settings?.aiPaperBreadthRevision?.token !== token) return { ok: false, reason: "locked" };
  const study = {
    kind: "paper_ai_breadth",
    version: VERSION,
    status: "running",
    realMoney: false,
    ordersPlaced: 0,
    leverage: false,
    autoReload: "left_disabled",
    startingCash: 10000,
    startedAt: new Date().toISOString(),
    ceilings: { dailyCents: DAILY_SPEND_CEILING_CENTS, monthlyCents: MONTHLY_SPEND_CEILING_CENTS, runCents: RUN_CAP_CENTS },
    calls: Array.isArray(after.settings?.aiPaperBreadthRevision?.resume?.calls) ? after.settings.aiPaperBreadthRevision.resume.calls : [],
    specs: Array.isArray(after.settings?.aiPaperBreadthRevision?.resume?.specs) ? after.settings.aiPaperBreadthRevision.resume.specs : [],
    misses: Array.isArray(after.settings?.aiPaperBreadthRevision?.resume?.misses) ? after.settings.aiPaperBreadthRevision.resume.misses : [],
    spendCents: Number(after.settings?.aiPaperBreadthRevision?.resume?.spendCents) || 0,
    errors: [],
    preserved: ["settings.aiPaperStudy", "settings.aiPaperDesign", "settings.aiPaperBreadth"],
    note: "Model specs only. The deterministic search and the untouched test are scored outside this build.",
  };
  const usage = openUsage(after.usage, new Date());
  const priorDaily = usage.spendCents;
  const priorMonth = usage.monthSpendCents;

  async function persist(status) {
    study.status = status;
    study.updatedAt = new Date().toISOString();
    await store.update(day, state => {
      state.settings.aiPaperBreadthRevision = study;
      const live = openUsage(state.usage, new Date());
      const source = SPEND_SOURCE;
      const already = Number(live.bySource?.[source]) || 0;
      const delta = study.spendCents - already;
      if (delta > 0) recordSpend(live, delta, source);
      applyModelUsage(live, study.calls, source);
      state.usage = live;
    });
  }

  function roomFor(model) {
    const estimate = estimateSpendCents({ prompt: 2500, completion: 600 }, model);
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
    const finished = new Set([...study.specs.map(row => row.model), ...study.misses.map(row => row.model)]);
    for (const model of MODELS) {
      if (finished.has(model)) continue;
      if (!roomFor(model)) {
        study.misses.push({ model, error: "Stopped to stay inside the spending limits." });
        continue;
      }
      const result = await complete(credential, model, PROMPT);
      const billed = MODELS.includes(result.model) ? result.model : model;
      const costCents = estimateSpendCents({ prompt: result.promptTokens, completion: result.completionTokens }, billed);
      study.spendCents += costCents;
      study.calls.push({ ...result, model: billed, returnedModel: result.model, reply: result.reply.slice(0, 2000), purpose: "breadth-design", costCents });
      if (result.status === 401) throw new Error("The AI Gateway rejected the production login.");
      const parsed = result.status === 200 ? parseBreadthSpec(result.reply) : null;
      if (parsed?.unavailable) study.misses.push({ model: billed, unavailable: parsed.unavailable });
      else if (!parsed) study.misses.push({ model: billed, error: result.error || "The reply was not a usable rule." });
      else study.specs.push({ model: billed, spec: parsed, finishReason: result.finishReason });
      await persist("running");
    }
    await persist(study.specs.length ? "complete" : "failed");
    console.log(`ai breadth study ${study.status}: ${study.spendCents} cents, specs ${study.specs.length}, misses ${study.misses.length}`);
    return { ok: study.specs.length > 0, spendCents: study.spendCents, specs: study.specs.length };
  } catch (error) {
    study.errors.push(redact(error?.message || error));
    try { await persist("failed"); } catch { /* the site build still continues */ }
    console.error(`ai breadth study failed open: ${redact(error?.message || error)}`);
    return { ok: false, reason: "failed" };
  }
}

async function main() {
  if (!shouldRun(process.env)) {
    console.log("ai breadth study skipped: not the budgetos production build");
    return;
  }
  await runBreadth(process.env);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(`ai breadth study failed open: ${redact(error?.message || error)}`);
  });
}
