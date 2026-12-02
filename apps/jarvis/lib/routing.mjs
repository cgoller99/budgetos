/** Task classification and provider order. No network calls and no credentials. */
const MODEL_ENV_KEYS = {
  coding: "JARVIS_CODING_MODEL",
  business: "JARVIS_BUSINESS_MODEL",
  research: "JARVIS_RESEARCH_MODEL",
  routine: "JARVIS_ROUTINE_MODEL",
};

const MODEL_ID = /^[a-z0-9][a-z0-9-]*\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

// Identifiers were listed by the unauthenticated AI Gateway catalog on 1 Dec 2026.
// Prices there, per million tokens: Sol $2/$10, Astra $8/$40, Sonnet 5.5 $2/$10, Luna $0.10/$0.50, GPT-4o $2.50/$10.
export const MODEL_CATALOG = {
  conversation: "openai/gpt-6.2-sol",
  reasoning: "openai/gpt-6.2-astra",
  analysis: "anthropic/claude-opus-5.5",
  background: "openai/gpt-6-luna",
  fallback: "openai/gpt-4o",
  cheap: "openai/gpt-4o-mini",
};

const DEFAULT_BY_KIND = {
  coding: MODEL_CATALOG.analysis,
  research: MODEL_CATALOG.analysis,
  business: MODEL_CATALOG.conversation,
  routine: MODEL_CATALOG.conversation,
};

export const DAILY_SPEND_CEILING_CENTS = 1000;
export const SPEND_ALERT_CENTS = [500, 800, 900];
export const SPEND_CALL_HOLD_CENTS = 25;
const REASONING_ROOM_CENTS = 100;

const NO_TEMPERATURE = new Set([
  MODEL_CATALOG.conversation,
  MODEL_CATALOG.reasoning,
  MODEL_CATALOG.analysis,
  "anthropic/claude-haiku-5.5",
  "anthropic/claude-opus-5.5",
]);

// Used only after the selected model fails. GPT-4o stays in every chain.
const FALLBACKS = {
  coding: ["anthropic/claude-sonnet-5.5", MODEL_CATALOG.conversation, MODEL_CATALOG.fallback, MODEL_CATALOG.cheap],
  research: ["anthropic/claude-sonnet-5.5", MODEL_CATALOG.conversation, "google/gemini-3.8-flash", MODEL_CATALOG.fallback],
  business: [MODEL_CATALOG.fallback, MODEL_CATALOG.cheap, "google/gemini-3.8-flash"],
  routine: [MODEL_CATALOG.fallback, MODEL_CATALOG.background, MODEL_CATALOG.cheap],
};

export function classifyJarvisTask(message) {
  const value = String(message ?? "").toLowerCase();
  if (/\b(code|coding|debug|bug|typescript|refactor|pull request|repository|compile|website build)\b/.test(value)) return "coding";
  if (/\b(research|compare sources|summarize documents|large document|market research|sources)\b/.test(value)) return "research";
  if (/\b(revenue|profit|conversion|pricing|marketing|business|subscription|budget|financial|strategy|sales|customer|booking)\b/.test(value)) return "business";
  return "routine";
}

export function isValidJarvisModel(model) {
  return MODEL_ID.test(String(model ?? ""));
}

export function selectJarvisModel(kind, env = process.env) {
  if (!Object.hasOwn(MODEL_ENV_KEYS, kind)) throw new Error("Unsupported Jarvis task kind");
  const configured = env[MODEL_ENV_KEYS[kind]]?.trim();
  const model = configured || env.JARVIS_CHAT_MODEL?.trim() || DEFAULT_BY_KIND[kind];
  if (!isValidJarvisModel(model)) throw new Error("Invalid Jarvis model identifier");
  return { kind, model, configured: Boolean(configured) };
}

export function modelChain(kind, env = process.env) {
  const primary = selectJarvisModel(kind, env).model;
  const chain = [];
  for (const model of [primary, ...(FALLBACKS[kind] ?? [])]) {
    if (isValidJarvisModel(model) && !chain.includes(model)) chain.push(model);
  }
  return chain;
}

export function modelSupportsTemperature(model) {
  return !NO_TEMPERATURE.has(model);
}

function uniqueModels(models) {
  const chain = [];
  for (const model of models) {
    if (isValidJarvisModel(model) && !chain.includes(model)) chain.push(model);
  }
  return chain;
}

export function formatSpendDollars(cents) {
  const dollars = Math.max(0, Number(cents) || 0) / 100;
  return `$${Number.isInteger(dollars) ? dollars.toFixed(0) : dollars.toFixed(2)}`;
}

/** Thresholds already crossed, excluding the hard cutoff itself. */
export function crossedSpendAlerts(spentCents, ceilingCents = DAILY_SPEND_CEILING_CENTS) {
  const spent = Math.max(0, Number(spentCents) || 0);
  const ceiling = Number(ceilingCents) || 0;
  return SPEND_ALERT_CENTS.filter(cents => cents < ceiling && spent >= cents);
}

/** Record each $5, $8, and $9 crossing once. Returns the new thresholds. */
export function recordSpendAlerts(usage, ceilingCents = DAILY_SPEND_CEILING_CENTS, now = new Date()) {
  if (!usage || typeof usage !== "object") return [];
  const seen = new Set((Array.isArray(usage.spendAlerts) ? usage.spendAlerts : []).map(item => Number(item?.cents)));
  const fresh = crossedSpendAlerts(usage.spendCents, ceilingCents).filter(cents => !seen.has(cents));
  if (!fresh.length) return [];
  const at = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  usage.spendAlerts = [...(usage.spendAlerts || []), ...fresh.map(cents => ({ cents, at }))].slice(-6);
  return fresh;
}

/** Pick a model chain from the task, the mode, and the remaining daily ceiling. */
export function routeJarvisTurn({ text = "", mode = "chat", env = {}, spentCents = 0, ceilingCents = DAILY_SPEND_CEILING_CENTS, kind: requestedKind } = {}) {
  const classified = classifyJarvisTask(text);
  const kind = ["coding", "business", "research", "routine"].includes(requestedKind) ? requestedKind : classified;
  const configured = env[MODEL_ENV_KEYS[kind]]?.trim() || env.JARVIS_CHAT_MODEL?.trim();
  if (configured) {
    if (!isValidJarvisModel(configured)) throw new Error("Invalid Jarvis model identifier");
    return { kind, role: "configured", models: uniqueModels([configured, ...(FALLBACKS[kind] ?? [])]) };
  }
  const tail = [MODEL_CATALOG.fallback, MODEL_CATALOG.background, MODEL_CATALOG.cheap];
  if (mode === "task") {
    if (kind === "coding" || kind === "research") {
      return { kind, role: "analysis", models: uniqueModels([MODEL_CATALOG.analysis, "anthropic/claude-sonnet-5.5", MODEL_CATALOG.conversation, MODEL_CATALOG.background, ...tail]) };
    }
    return { kind, role: "background", models: uniqueModels([MODEL_CATALOG.background, MODEL_CATALOG.cheap, MODEL_CATALOG.fallback]) };
  }
  const hard = /\b(decide|decision|trade-?off|architecture|critically|which option)\b/i.test(text);
  const roomForReasoning = Number(spentCents) + REASONING_ROOM_CENTS <= Number(ceilingCents);
  if ((kind === "coding" || kind === "research") && mode !== "voice") {
    return { kind, role: "analysis", models: uniqueModels([MODEL_CATALOG.analysis, "anthropic/claude-sonnet-5.5", MODEL_CATALOG.conversation, ...tail]) };
  }
  if (hard && mode !== "voice" && roomForReasoning) {
    return { kind, role: "reasoning", models: uniqueModels([MODEL_CATALOG.reasoning, MODEL_CATALOG.conversation, ...tail]) };
  }
  if (hard && mode !== "voice") {
    return { kind, role: "budget-held", models: uniqueModels([MODEL_CATALOG.conversation, ...tail]) };
  }
  return { kind, role: "conversation", models: uniqueModels([MODEL_CATALOG.conversation, ...tail]) };
}

export function spendCap(env = process.env) {
  if (env.JARVIS_DAILY_REQUEST_CAP == null || String(env.JARVIS_DAILY_REQUEST_CAP).trim() === "") {
    return { authorized: false, cap: 0, reason: "Set JARVIS_DAILY_REQUEST_CAP to an integer from 1 to 2000 before Jarvis calls a model." };
  }
  const cap = Number(env.JARVIS_DAILY_REQUEST_CAP);
  if (!Number.isInteger(cap) || cap < 1 || cap > 2000) {
    return { authorized: false, cap: 0, reason: "JARVIS_DAILY_REQUEST_CAP must be an integer from 1 to 2000." };
  }
  return { authorized: true, cap, reason: "" };
}

/** Conservative $15/1M input and $75/1M output, above the routed model prices. */
export function estimateSpendCents(tokens) {
  const prompt = Math.max(0, Number(tokens?.prompt) || 0);
  const completion = Math.max(0, Number(tokens?.completion) || 0);
  const cents = Math.ceil((prompt * 15 + completion * 75) / 10_000);
  return Math.max(1, cents);
}

export function spendCeiling(env = process.env) {
  const raw = env.JARVIS_DAILY_SPEND_CENTS;
  const cents = raw == null || String(raw).trim() === "" ? DAILY_SPEND_CEILING_CENTS : Number(raw);
  if (!Number.isInteger(cents) || cents < 1 || cents > DAILY_SPEND_CEILING_CENTS) {
    return { ok: false, cents: 0, reason: "The spending ceiling is $10. JARVIS_DAILY_SPEND_CENTS must be an integer from 1 to 1000." };
  }
  return { ok: true, cents, alerts: SPEND_ALERT_CENTS.filter(level => level < cents), reason: "" };
}

export function riskFor(text) {
  const value = String(text ?? "");
  if (/\b(payment|bank|banking|charge|purchase|buy|ads|advertising|ad spend|spend|deploy|production|customer data|password|secret|bulk outreach|send email|send the email|text customer)\b/i.test(value)) return "high";
  if (/\b(code|coding|website build|marketing|pricing|sales|booking|pull request|commit|publish)\b/i.test(value)) return "medium";
  return "low";
}
