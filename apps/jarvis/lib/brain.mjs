import { gatewayHeaders } from "./gatewayAuth.mjs";
import { classifyJarvisTask, estimateSpendCents, formatSpendDollars, modelSupportsTemperature, recordSpendAlerts, routeJarvisTurn, spendCap, spendCeiling, SPEND_CALL_HOLD_CENTS } from "./routing.mjs";
import { TOOL_DEFINITIONS, executeTool } from "./tools.mjs";

const SYSTEM = [
  "You are Jarvis, Christian Goller's personal AI. You know his businesses, Buxme, Vexora Digital, and DriveNest Auto Care, and you are also good company.",
  "Sound like a sharp British man who has worked with him for years: confident, dry, quick to catch a joke, and willing to change the subject when he does. Sarcasm is light and never cruel. Do not steer a casual remark back to business.",
  "Never sound like a help desk. No stock greetings, no 'Certainly', and no offer of further assistance at the end.",
  "When he corrects you, call remember_fact with kind correction before you rely on the old claim again.",
  "Solve the thing in front of you. Use a tool, then another if the first is thin, then read a page the search named. If a tool returns ok false, call list_tools or a different tool before you say it cannot be done. Check the result before you say it is done. Ask him only when a private credential or an approval is actually required.",
  "For his records, tasks, inbox, metrics, trading, or workload, answer from the matching tool. For the outside world, use search_web, cite the page title, and say when a page could not be read. Never invent a page, a price, a customer, or a metric.",
  "Never invent revenue, emails sent, purchases, deployments, or completed external actions. A disconnected source stays disconnected.",
  "You may propose tasks, save unsent drafts, research prospects, and run a work tick. You do not send mail, spend money, publish, dial, or trade real money.",
  "Do not contact Atlanta Auto Diesel or Reynolds and Sons Automotive. Chat does not edit Buxme production.",
].join(" ");

const SECRET_NOTE = /(sk-|api[_ -]?key|secret|password|bearer |private key|service_role)/i;

const MODES = {
  chat: { temperature: 0.7, maxTokens: 1400, history: 24, rounds: 6 },
  voice: { temperature: 0.6, maxTokens: 700, history: 16, rounds: 4 },
  task: { temperature: 0.2, maxTokens: 450, history: 4, rounds: 3 },
};

export function conversationInstructions(mode = "chat") {
  if (mode === "voice") return "This reply will be spoken. Match the length to the moment: one line for a joke or a yes, a short paragraph when the subject needs it. No lists, headings, or markdown. Leave him room to interrupt.";
  if (mode === "task") return "This is an internal work note. Be factual and brief. Do not claim anything was sent, published, purchased, or deployed.";
  return "This reply is typed. Write the way a person would, as long as the subject deserves and no longer. A joke can be one sentence. A plan can be several paragraphs.";
}

export function memoriesForPrompt(memory, text, limit = 8) {
  const notes = (Array.isArray(memory) ? memory : []).filter(item => item?.text && !SECRET_NOTE.test(item.text));
  const terms = String(text || "").toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length > 3);
  const ranked = notes.map((item, index) => {
    const hay = String(item.text).toLowerCase();
    const hits = terms.reduce((count, term) => count + (hay.includes(term) ? 1 : 0), 0);
    const correction = item.kind === "correction" || /^correction:/i.test(item.text) ? 3 : 0;
    return { item, hits: hits + correction, index };
  }).filter(row => row.hits > 0).sort((a, b) => b.hits - a.hits || b.index - a.index);
  const chosen = [];
  const seen = new Set();
  for (const item of [...ranked.map(row => row.item), ...notes.slice(-6).reverse()]) {
    const key = item.id || item.text;
    if (seen.has(key)) continue;
    seen.add(key);
    chosen.push(item);
    if (chosen.length >= limit) break;
  }
  return chosen;
}

function memoryBlock(memory, text) {
  const rows = memoriesForPrompt(memory, text);
  if (!rows.length) return "Durable memory: none stored.";
  const lines = rows.map(item => `- ${String(item.text).replace(/\s+/g, " ").trim().slice(0, 240)}`);
  return `Durable memory already retrieved. These are the owner's words. Do not ask him to repeat them.\n${lines.join("\n")}`;
}

export function redact(value) {
  return String(value ?? "")
    .replace(/bearer\s+[a-z0-9._~+/-]+=*/gi, "bearer [redacted]")
    .replace(/sk-[a-z0-9_-]{8,}/gi, "[redacted]")
    .slice(0, 300);
}

function dayKey(now) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);
}

function headerToken(headers) {
  if (!headers) return "";
  if (typeof headers.get === "function") return String(headers.get("x-vercel-oidc-token") ?? "").trim();
  return String(headers["x-vercel-oidc-token"] ?? "").trim();
}

/** API key wins; otherwise Vercel OIDC from the request header or env. */
export function gatewayCredential(env = {}, headers) {
  const key = String(env.AI_GATEWAY_API_KEY ?? "").trim();
  if (key) return { token: key, source: "api-key" };
  const oidc = headerToken(headers) || String(env.VERCEL_OIDC_TOKEN ?? process.env.VERCEL_OIDC_TOKEN ?? "").trim();
  if (oidc) return { token: oidc, source: "oidc" };
  return { token: "", source: "" };
}

function authorizeCap(env, credential) {
  const cap = spendCap(env);
  if (cap.authorized) return cap;
  const missing = env.JARVIS_DAILY_REQUEST_CAP == null || String(env.JARVIS_DAILY_REQUEST_CAP).trim() === "";
  if (missing && credential?.token) return { authorized: true, cap: 40, reason: "" };
  return cap;
}

export function connectionFor(env, usage, now = new Date(), headers) {
  const credential = gatewayCredential(env, headers);
  const cap = authorizeCap(env, credential);
  const ceiling = spendCeiling(env);
  const day = dayKey(now);
  const requests = usage?.day === day ? Number(usage.requests) || 0 : 0;
  const spent = usage?.day === day ? Number(usage.spendCents) || 0 : 0;
  if (!credential.token) {
    return { connected: false, reason: "Model calls are off. On Vercel, AI Gateway can use project OIDC without AI_GATEWAY_API_KEY. A key is only needed outside Vercel.", cap, requests, ceiling, spent, auth: credential.source };
  }
  if (!cap.authorized) return { connected: false, reason: cap.reason, cap, requests, ceiling, spent, auth: credential.source };
  if (!ceiling.ok) return { connected: false, reason: ceiling.reason, cap, requests, ceiling, spent, auth: credential.source };
  if (requests >= cap.cap) return { connected: false, reason: `The daily model cap of ${cap.cap} is already used.`, cap, requests, ceiling, spent, auth: credential.source };
  if (spent + SPEND_CALL_HOLD_CENTS > ceiling.cents) return { connected: false, reason: `The ${formatSpendDollars(ceiling.cents)} daily spending ceiling is reached. Model calls are paused until tomorrow.`, cap, requests, ceiling, spent, auth: credential.source };
  return { connected: true, reason: "", cap, requests, ceiling, spent, auth: credential.source };
}

function contextFrom(text, state, env, now, headers) {
  const day = dayKey(now);
  const usage = state.usage?.day === day
    ? state.usage
    : { day, requests: 0, promptTokens: 0, completionTokens: 0, errors: [], byModel: {}, spendCents: 0 };
  const connection = connectionFor(env, usage, now, headers);
  return {
    modelNote: connection.connected
      ? `Model calls are authorized for up to ${connection.cap.cap} requests today via ${connection.auth || "gateway"}. Operational tools are available.`
      : connection.reason,
    connection,
    taskCount: state.tasks?.length ?? 0,
    tasks: (state.tasks ?? []).slice(-6).map(task => `${task.status}: ${task.title}`).join("; ") || "none",
    day,
    kind: classifyJarvisTask(text),
    usage,
  };
}

async function callGateway({ model, messages, token, authSource = "api-key", fetchImpl, signal, tools, temperature, maxTokens }) {
  const body = {
    model,
    max_tokens: maxTokens,
    messages,
  };
  if (temperature != null) body.temperature = temperature;
  if (tools?.length) {
    body.tools = tools;
    body.tool_choice = "auto";
  }
  const response = await fetchImpl("https://ai-gateway.vercel.sh/v1/chat/completions", {
    method: "POST",
    headers: gatewayHeaders({ token, source: authSource }),
    body: JSON.stringify(body),
    signal,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(redact(payload?.error?.message || response.statusText || "Model request failed"));
    error.status = response.status;
    throw error;
  }
  const message = payload?.choices?.[0]?.message;
  if (!message || typeof message !== "object") throw new Error("Model returned an empty reply");
  const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const content = typeof message.content === "string" ? message.content.trim() : "";
  if (!toolCalls.length && !content) throw new Error("Model returned an empty reply");
  return {
    message: {
      role: "assistant",
      content: content || null,
      tool_calls: toolCalls.length ? toolCalls : undefined,
    },
    toolCalls,
    reply: content.slice(0, 4000),
    tokens: {
      prompt: Number(payload?.usage?.prompt_tokens ?? 0) || 0,
      completion: Number(payload?.usage?.completion_tokens ?? 0) || 0,
    },
  };
}

function toolName(call) {
  return call?.function?.name || call?.name || "";
}

function toolArgs(call) {
  return call?.function?.arguments ?? call?.arguments ?? "{}";
}

function toolCallId(call, index) {
  return call?.id || `tool_${index}`;
}

export async function think({
  text,
  state,
  env,
  fetchImpl = fetch,
  now = new Date(),
  kind,
  headers,
  toolCtx = null,
  enableTools = true,
  mode = "chat",
}) {
  const style = MODES[mode] || MODES.chat;
  const context = contextFrom(text, state, env, now, headers);
  const routed = routeJarvisTurn({
    text,
    mode,
    env,
    kind: mode === "task" ? kind : undefined,
    spentCents: Number(context.usage.spendCents) || 0,
    ceilingCents: context.connection.ceiling?.ok ? context.connection.ceiling.cents : 0,
  });
  context.kind = routed.kind;
  if (kind && ["coding", "business", "research", "routine"].includes(kind) && mode === "task") context.kind = kind;
  const usage = context.usage;
  const credential = gatewayCredential(env, headers);
  const base = {
    kind: context.kind,
    provider: "unavailable",
    model: "",
    usage,
    attempted: [],
    connected: context.connection.connected,
    source: "unavailable",
    error: context.connection.reason || null,
    toolsUsed: [],
  };
  if (!context.connection.connected) {
    const metric = /\b(revenue|mrr|profit|sales|conversion rate|store performance)\b/i.test(text);
    return {
      ...base,
      reply: metric
        ? "I cannot answer that with a number. Buxme metrics and DriveNest store performance are not connected, and I will not estimate them."
        : context.connection.reason,
    };
  }
  const history = (state.messages ?? []).slice(-style.history)
    .filter(message => (message.role === "user" || message.role === "assistant") && message.content)
    .map(message => ({ role: message.role, content: String(message.content).slice(0, 1200) }));
  if (history.at(-1)?.role === "user" && history.at(-1).content === text) history.pop();
  const messages = [
    {
      role: "system",
      content: `${SYSTEM}\n\n${conversationInstructions(style === MODES.voice ? "voice" : mode)}\n\n${memoryBlock(state.memory, text)}\n\nConnected context: ${context.modelNote} Recorded tasks: ${context.taskCount}. Queue: ${context.tasks}. Persistence and live ops are reached through tools, not guesswork.`,
    },
    ...history,
    { role: "user", content: text },
  ];
  const tools = enableTools && toolCtx ? TOOL_DEFINITIONS : null;
  let lastError = "No model responded.";
  const toolsUsed = [];

  for (const model of routed.models) {
    if (usage.requests >= context.connection.cap.cap) break;
    if ((Number(usage.spendCents) || 0) + SPEND_CALL_HOLD_CENTS > context.connection.ceiling.cents) break;
    base.attempted.push(model);
    const roundMessages = messages.map(item => ({ ...item }));
    const seenCalls = new Set();
    let modelFailed = false;

    for (let round = 0; round <= style.rounds; round += 1) {
      if (usage.requests >= context.connection.cap.cap) {
        lastError = `The daily model cap of ${context.connection.cap.cap} is already used.`;
        modelFailed = true;
        break;
      }
      if ((Number(usage.spendCents) || 0) + SPEND_CALL_HOLD_CENTS > context.connection.ceiling.cents) {
        lastError = `The ${formatSpendDollars(context.connection.ceiling.cents)} daily spending ceiling is reached. Model calls are paused until tomorrow.`;
        modelFailed = true;
        break;
      }
      usage.requests += 1;
      usage.byModel[model] ??= { requests: 0, errors: 0 };
      usage.byModel[model].requests += 1;
      try {
        const result = await callGateway({
          model,
          messages: roundMessages,
          token: credential.token,
          authSource: credential.source,
          fetchImpl,
          signal: AbortSignal.timeout(25000),
          tools: tools && round < style.rounds ? tools : undefined,
          temperature: modelSupportsTemperature(model) ? style.temperature : undefined,
          maxTokens: style.maxTokens,
        });
        usage.promptTokens += result.tokens.prompt;
        usage.completionTokens += result.tokens.completion;
        usage.spendCents = (Number(usage.spendCents) || 0) + estimateSpendCents(result.tokens);
        recordSpendAlerts(usage, context.connection.ceiling.cents, now);

        if (result.toolCalls.length && tools && toolCtx) {
          roundMessages.push({
            role: "assistant",
            content: result.message.content,
            tool_calls: result.toolCalls,
          });
          for (let i = 0; i < result.toolCalls.length; i += 1) {
            const call = result.toolCalls[i];
            const name = toolName(call);
            const id = toolCallId(call, i);
            const signature = `${name}:${toolArgs(call)}`;
            const output = seenCalls.has(signature)
              ? JSON.stringify({ ok: false, error: "That tool was already called with these arguments. Use the earlier result." })
              : await executeTool(name, toolArgs(call), {
                ...toolCtx,
                state,
                env,
                fetchImpl,
                now,
                headers,
              });
            seenCalls.add(signature);
            toolsUsed.push(name);
            roundMessages.push({
              role: "tool",
              tool_call_id: id,
              content: output,
            });
          }
          continue;
        }

        if (!result.reply) {
          lastError = "Model returned tools without a final answer.";
          modelFailed = true;
          break;
        }
        return {
          ...base,
          provider: "gateway",
          source: "gateway",
          model,
          reply: result.reply,
          usage,
          connected: true,
          error: null,
          toolsUsed,
        };
      } catch (error) {
        usage.byModel[model].errors += 1;
        usage.errors.push({ at: now.toISOString(), model, status: error.status ?? 0, message: redact(error.message) });
        usage.errors = usage.errors.slice(-20);
        lastError = redact(error.message);
        const retry = !error.status || error.status === 400 || error.status === 404 || error.status === 408 || error.status === 429 || error.status >= 500;
        modelFailed = true;
        if (!retry) return {
          ...base,
          provider: "unavailable",
          source: "unavailable",
          connected: false,
          error: lastError,
          reply: `The configured models did not answer (${lastError}).`,
          usage,
          toolsUsed,
        };
        break;
      }
    }
    if (!modelFailed) break;
  }
  return {
    ...base,
    provider: "unavailable",
    source: "unavailable",
    connected: false,
    error: lastError,
    reply: `The configured models did not answer (${lastError}).`,
    usage,
    toolsUsed,
  };
}

export function commandFrom(text) {
  const task = text.trim().match(/^(?:please\s+)?(?:create|add|queue|save)\s+(?:a\s+)?task[:,\s]+(.{3,180})$/i);
  if (task) return { type: "task", title: task[1].trim() };
  const review = text.trim().match(/^(approve|reject)\s+([a-z0-9-]{8,40})$/i);
  if (review) return { type: review[1].toLowerCase(), id: review[2] };
  if (/^run worker$/i.test(text.trim())) return { type: "worker" };
  return null;
}
