/** Task classification and provider order. No network calls and no credentials. */
const MODEL_ENV_KEYS = {
  coding: "JARVIS_CODING_MODEL",
  business: "JARVIS_BUSINESS_MODEL",
  research: "JARVIS_RESEARCH_MODEL",
  routine: "JARVIS_ROUTINE_MODEL",
};

const MODEL_ID = /^[a-z0-9][a-z0-9-]*\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

// Identifiers and prices were read from the public AI Gateway catalog on 2 Dec 2026.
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
  routine: MODEL_CATALOG.background,
};

// Approved hard limits. Environment values may set a lower cap. A higher or invalid value is ignored.
export const DAILY_SPEND_CEILING_CENTS = 300;
export const MONTHLY_SPEND_CEILING_CENTS = 3000;
export const DAILY_SPEND_TARGET_CENTS = 100;
export const MONTHLY_ALERT_CENTS = [1500, 2500, 2800];
export const SPEND_ALERT_CENTS = MONTHLY_ALERT_CENTS;
export const SPEND_CALL_HOLD_CENTS = 25;
const REASONING_ROOM_CENTS = 40;

// Catalog prices on 2 Dec 2026, dollars per million tokens. Unknown models use the conservative pair.
const MODEL_PRICE_PER_MILLION = {
  "openai/gpt-6.2-sol": [2, 10],
  "openai/gpt-6.2-astra": [8, 40],
  "openai/gpt-6-luna": [0.1, 0.5],
  "anthropic/claude-opus-5.5": [4, 20],
  "anthropic/claude-sonnet-5.5": [2, 10],
  "anthropic/claude-haiku-5.5": [1, 5],
  "openai/gpt-4o": [2.5, 10],
  "openai/gpt-4o-mini": [0.15, 0.6],
  "google/gemini-3.8-flash": [0.75, 3.75],
};
const UNKNOWN_PRICE_PER_MILLION = [15, 75];
// openai/tts-1 is listed at $15 per million characters. gpt-4o-mini-tts is not in the catalog.
const SPEECH_CENTS_PER_MILLION_CHARS = 1500;

const NO_TEMPERATURE = new Set([
  MODEL_CATALOG.conversation,
  MODEL_CATALOG.reasoning,
  MODEL_CATALOG.analysis,
  "anthropic/claude-haiku-5.5",
  "anthropic/claude-opus-5.5",
  "anthropic/claude-sonnet-5.5",
]);

// Used only after the selected model fails. GPT-4o stays in every chain, after the cheaper options.
const FALLBACKS = {
  coding: ["anthropic/claude-sonnet-5.5", MODEL_CATALOG.conversation, MODEL_CATALOG.background, MODEL_CATALOG.cheap, MODEL_CATALOG.fallback],
  research: ["anthropic/claude-sonnet-5.5", MODEL_CATALOG.conversation, "google/gemini-3.8-flash", MODEL_CATALOG.background, MODEL_CATALOG.fallback],
  business: [MODEL_CATALOG.background, MODEL_CATALOG.cheap, MODEL_CATALOG.fallback],
  routine: [MODEL_CATALOG.cheap, MODEL_CATALOG.fallback],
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

export function dayKey(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);
}

export function monthKey(now = new Date()) {
  return dayKey(now).slice(0, 7);
}

/** Keep today's counters, and carry this month's spend into the next day. */
export function openUsage(previous, now = new Date()) {
  const day = dayKey(now);
  const month = monthKey(now);
  const prev = previous && typeof previous === "object" ? previous : {};
  const prevMonth = typeof prev.month === "string" && prev.month
    ? prev.month
    : (typeof prev.day === "string" ? prev.day.slice(0, 7) : "");
  const carriedMonth = prevMonth === month
    ? Math.max(0, Number(prev.monthSpendCents ?? prev.spendCents) || 0)
    : 0;
  if (prev.day === day) {
    prev.month = month;
    prev.spendCents = Math.max(0, Number(prev.spendCents) || 0);
    prev.monthSpendCents = Math.max(prev.spendCents, carriedMonth);
    prev.bySource = prev.bySource && typeof prev.bySource === "object" ? prev.bySource : {};
    prev.spendAlerts = Array.isArray(prev.spendAlerts) ? prev.spendAlerts : [];
    prev.byModel = prev.byModel && typeof prev.byModel === "object" ? prev.byModel : {};
    prev.errors = Array.isArray(prev.errors) ? prev.errors : [];
    prev.requests = Number(prev.requests) || 0;
    prev.promptTokens = Number(prev.promptTokens) || 0;
    prev.completionTokens = Number(prev.completionTokens) || 0;
    return prev;
  }
  return {
    day,
    month,
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    errors: [],
    byModel: {},
    bySource: {},
    spendCents: 0,
    monthSpendCents: carriedMonth,
    spendAlerts: prevMonth === month && Array.isArray(prev.spendAlerts) ? prev.spendAlerts : [],
  };
}

export function recordSpend(usage, cents, source) {
  const amount = Math.max(0, Math.round(Number(cents) || 0));
  usage.spendCents = Math.max(0, Number(usage.spendCents) || 0) + amount;
  usage.monthSpendCents = Math.max(0, Number(usage.monthSpendCents) || 0) + amount;
  if (source) {
    usage.bySource ??= {};
    usage.bySource[source] = Math.max(0, Number(usage.bySource[source]) || 0) + amount;
  }
  return amount;
}

export function releaseSpend(usage, cents, source) {
  const amount = Math.min(
    Math.max(0, Math.round(Number(cents) || 0)),
    Math.max(0, Number(usage.spendCents) || 0),
  );
  usage.spendCents = Math.max(0, (Number(usage.spendCents) || 0) - amount);
  usage.monthSpendCents = Math.max(0, (Number(usage.monthSpendCents) || 0) - amount);
  if (source && usage.bySource) usage.bySource[source] = Math.max(0, (Number(usage.bySource[source]) || 0) - amount);
  return amount;
}

/** True once today has passed $1 or the month is ahead of a $1-per-day pace. */
export function overSpendTarget({ spentCents = 0, monthSpentCents = 0, now = new Date() } = {}) {
  const dayOfMonth = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", day: "numeric" }).format(now));
  const pace = DAILY_SPEND_TARGET_CENTS * Math.max(1, dayOfMonth);
  const daily = Math.max(0, Number(spentCents) || 0);
  const month = Math.max(0, Number(monthSpentCents) || 0);
  return daily >= DAILY_SPEND_TARGET_CENTS || month >= pace;
}

/** Monthly thresholds already crossed, excluding the hard cutoff itself. */
export function crossedSpendAlerts(monthSpentCents, ceilingCents = MONTHLY_SPEND_CEILING_CENTS) {
  const spent = Math.max(0, Number(monthSpentCents) || 0);
  const ceiling = Number(ceilingCents) || 0;
  return MONTHLY_ALERT_CENTS.filter(cents => cents < ceiling && spent >= cents);
}

/** Record each $15, $25, and $28 monthly crossing once. Returns the new thresholds. */
export function recordSpendAlerts(usage, ceilingCents = MONTHLY_SPEND_CEILING_CENTS, now = new Date()) {
  if (!usage || typeof usage !== "object") return [];
  const seen = new Set((Array.isArray(usage.spendAlerts) ? usage.spendAlerts : []).map(item => Number(item?.cents)));
  const fresh = crossedSpendAlerts(usage.monthSpendCents, ceilingCents).filter(cents => !seen.has(cents));
  if (!fresh.length) return [];
  const at = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  usage.spendAlerts = [...(usage.spendAlerts || []), ...fresh.map(cents => ({ cents, at }))].slice(-6);
  return fresh;
}

export function budgetStop(spentCents, monthSpentCents, ceiling, hold = SPEND_CALL_HOLD_CENTS) {
  const daily = Math.max(0, Number(spentCents) || 0);
  const month = Math.max(0, Number(monthSpentCents) || 0);
  if (!ceiling?.ok) return { blocked: true, reason: ceiling?.reason || "The spending ceiling is unavailable." };
  if (daily + hold > ceiling.cents) {
    return { blocked: true, reason: `The ${formatSpendDollars(ceiling.cents)} daily spending ceiling is reached. Model calls are paused until tomorrow.` };
  }
  if (month + hold > ceiling.monthlyCents) {
    return { blocked: true, reason: `The ${formatSpendDollars(ceiling.monthlyCents)} monthly spending ceiling is reached. Model calls are paused until next month.` };
  }
  return { blocked: false, reason: "" };
}

/** Pick a model chain from the task, the mode, and the remaining budget. */
export function routeJarvisTurn({
  text = "",
  mode = "chat",
  env = {},
  spentCents = 0,
  ceilingCents = DAILY_SPEND_CEILING_CENTS,
  monthSpentCents = 0,
  monthCeilingCents = MONTHLY_SPEND_CEILING_CENTS,
  now = new Date(),
  kind: requestedKind,
} = {}) {
  const classified = classifyJarvisTask(text);
  const kind = ["coding", "business", "research", "routine"].includes(requestedKind) ? requestedKind : classified;
  const configured = env[MODEL_ENV_KEYS[kind]]?.trim() || env.JARVIS_CHAT_MODEL?.trim();
  if (configured) {
    if (!isValidJarvisModel(configured)) throw new Error("Invalid Jarvis model identifier");
    return { kind, role: "configured", models: uniqueModels([configured, ...(FALLBACKS[kind] ?? [])]) };
  }
  const economy = overSpendTarget({ spentCents, monthSpentCents, now });
  const tail = [MODEL_CATALOG.background, MODEL_CATALOG.cheap, MODEL_CATALOG.fallback];
  const analysis = economy
    ? ["anthropic/claude-sonnet-5.5", MODEL_CATALOG.conversation, ...tail]
    : [MODEL_CATALOG.analysis, "anthropic/claude-sonnet-5.5", MODEL_CATALOG.conversation, ...tail];
  if (mode === "task") {
    if (kind === "coding" || kind === "research") {
      return { kind, role: economy ? "economy-analysis" : "analysis", models: uniqueModels(analysis) };
    }
    return { kind, role: "background", models: uniqueModels([MODEL_CATALOG.background, MODEL_CATALOG.cheap, MODEL_CATALOG.fallback]) };
  }
  const hard = /\b(decide|decision|trade[ -]?offs?|architecture|critically|which option|think carefully|reason through|evaluate alternatives)\b/i.test(text);
    const deliberateVoice = mode === "voice" && /\b(think carefully|reason through|evaluate alternatives)\b/i.test(text);
  const roomForReasoning = Number(spentCents) + REASONING_ROOM_CENTS <= Number(ceilingCents)
    && Number(monthSpentCents) + REASONING_ROOM_CENTS <= Number(monthCeilingCents);
  if ((kind === "coding" || kind === "research") && mode !== "voice") {
    return { kind, role: economy ? "economy-analysis" : "analysis", models: uniqueModels(analysis) };
  }
  if (hard && (mode !== "voice" || deliberateVoice) && roomForReasoning && !economy) {
    return { kind, role: "reasoning", models: uniqueModels([MODEL_CATALOG.reasoning, MODEL_CATALOG.conversation, ...tail]) };
  }
  if (hard && (mode !== "voice" || deliberateVoice)) {
    return { kind, role: "budget-held", models: uniqueModels([MODEL_CATALOG.conversation, ...tail]) };
  }
  if (mode === "voice" && !hard && /^(?:(?:hey|hi|hello|good morning|good evening|thanks|thank you)(?:[, ]+jarvis)?|jarvis[, ]+(?:hi|hello|hey)|how are you(?:[, ]+jarvis)?)[.!? ]*$/i.test(text.trim())) {
    return { kind, role: "fast-voice", models: uniqueModels([MODEL_CATALOG.cheap, MODEL_CATALOG.background, MODEL_CATALOG.conversation, MODEL_CATALOG.fallback]) };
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

/** Catalog price for a known model. Unknown models use a higher rate so the ceiling is not undercounted. */
export function estimateSpendCents(tokens, model) {
  const prompt = Math.max(0, Number(tokens?.prompt) || 0);
  const completion = Math.max(0, Number(tokens?.completion) || 0);
  if (prompt + completion <= 0) return 0;
  const [input, output] = MODEL_PRICE_PER_MILLION[model] || UNKNOWN_PRICE_PER_MILLION;
  return Math.max(1, Math.ceil((prompt * input + completion * output) / 10_000));
}

/** Spoken replies are billed per character at the listed openai/tts-1 rate. */
export function estimateSpeechCents(characters) {
  const count = Math.max(0, Number(characters) || 0);
  if (!count) return 0;
  return Math.max(1, Math.ceil((count * SPEECH_CENTS_PER_MILLION_CHARS) / 1_000_000));
}

function readApprovedCeiling(raw, approved, label) {
  if (raw == null || String(raw).trim() === "") return { cents: approved, ignored: false, reason: "" };
  const shown = String(raw).trim().slice(0, 40);
  const cents = Number(shown);
  if (!Number.isInteger(cents) || cents < 1 || cents > approved) {
    return {
      cents: approved,
      ignored: true,
      reason: `${label} is ${shown}, which is not an approved ceiling of ${formatSpendDollars(approved)} or lower, so it is ignored.`,
    };
  }
  return { cents, ignored: false, reason: "" };
}

export function spendCeiling(env = process.env) {
  const daily = readApprovedCeiling(env.JARVIS_DAILY_SPEND_CENTS, DAILY_SPEND_CEILING_CENTS, "JARVIS_DAILY_SPEND_CENTS");
  const monthly = readApprovedCeiling(env.JARVIS_MONTHLY_SPEND_CENTS, MONTHLY_SPEND_CEILING_CENTS, "JARVIS_MONTHLY_SPEND_CENTS");
  const reason = [daily.reason, monthly.reason].filter(Boolean).join(" ");
  return {
    ok: true,
    cents: daily.cents,
    monthlyCents: monthly.cents,
    targetCents: DAILY_SPEND_TARGET_CENTS,
    alerts: MONTHLY_ALERT_CENTS.filter(level => level < monthly.cents),
    ignored: daily.ignored || monthly.ignored,
    reason,
  };
}

export function riskFor(text) {
  const value = String(text ?? "");
  if (/\b(payment|bank|banking|charge|purchase|buy|ads|advertising|ad spend|spend|deploy|production|customer data|password|secret|bulk outreach|send email|send the email|text customer)\b/i.test(value)) return "high";
  if (/\b(code|coding|website build|marketing|pricing|sales|booking|pull request|commit|publish)\b/i.test(value)) return "medium";
  return "low";
}
