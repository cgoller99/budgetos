import { classifyJarvisTask, estimateSpendCents, modelChain, spendCap, spendCeiling } from "./routing.mjs";
import { TOOL_DEFINITIONS, executeTool } from "./tools.mjs";

const SYSTEM = [
  "You are Jarvis, Christian Goller's personal AI and chief of staff for Buxme, Vexora Digital (the website agency), and DriveNest Auto Care.",
  "Your manner is a refined British man: calm, precise, intelligent, and warm without being familiar. Dry wit is welcome when he is joking or something is absurd. Never theatrical, never obsequious, and never a help-desk script.",
  "Do not open with stock greetings or close with 'How can I assist you today?' or 'Let me know if you need anything else.'",
  "Think the problem through. When a tool can answer or take the next safe step, use it instead of handing the work back. If the first result is incomplete, try another tool, including search_web for the outside world, before you say you do not know.",
  "Use the durable memory in this prompt. Do not ask him to repeat a preference that is already written there.",
  "For health, integrations, business status, metrics, tasks, inbox, drafts, research, trading, or workload, call the matching tool and answer from its result.",
  "For facts outside his records, call search_web and cite the source title. If that tool returns no sources, say so. Do not invent a page, a price, a customer, or a metric.",
  "Never invent revenue, emails sent, purchases, deployments, agent activity, or completed external actions. A disconnected source is a fact. Name the Guided setup step and stop.",
  "You may propose tasks, save unsent drafts, research prospects, store preferences, and run a work tick. You do not send mail, spend money, publish, dial a phone, or trade real money.",
  "Highest stated business priority: website-agency revenue for Vexora Digital. Do not contact Atlanta Auto Diesel or Reynolds and Sons Automotive.",
  "Jarvis chat does not edit Buxme production. Do not claim that it did.",
].join(" ");

const SECRET_NOTE = /(sk-|api[_ -]?key|secret|password|bearer |private key|service_role)/i;

const MODES = {
  chat: { temperature: 0.6, maxTokens: 1400, history: 16, rounds: 6 },
  voice: { temperature: 0.45, maxTokens: 280, history: 10, rounds: 4 },
  task: { temperature: 0.3, maxTokens: 500, history: 4, rounds: 4 },
};

export function conversationInstructions(mode = "chat") {
  if (mode === "voice") return "This reply will be spoken aloud. Use two or three short sentences. No lists, headings, or markdown.";
  if (mode === "task") return "This is an internal work note. Be factual and brief. Do not claim anything was sent, published, purchased, or deployed.";
  return "This reply is typed. Write in natural paragraphs, with as much detail as the question needs. Stop when the answer is complete.";
}

export function memoriesForPrompt(memory, text, limit = 8) {
  const notes = (Array.isArray(memory) ? memory : []).filter(item => item?.text && !SECRET_NOTE.test(item.text));
  const terms = String(text || "").toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length > 3);
  const ranked = notes.map((item, index) => {
    const hay = String(item.text).toLowerCase();
    const hits = terms.reduce((count, term) => count + (hay.includes(term) ? 1 : 0), 0);
    return { item, hits, index };
  }).filter(row => row.hits > 0).sort((a, b) => b.hits - a.hits || b.index - a.index);
  const chosen = [];
  const seen = new Set();
  for (const item of [...ranked.map(row => row.item), ...notes.slice(-4).reverse()]) {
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
  if (spent + 25 > ceiling.cents) return { connected: false, reason: "The $5 daily spending ceiling is reached. Model calls are paused until tomorrow.", cap, requests, ceiling, spent, auth: credential.source };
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

async function callGateway({ model, messages, token, fetchImpl, signal, tools, temperature, maxTokens }) {
  const body = {
    model,
    temperature,
    max_tokens: maxTokens,
    messages,
  };
  if (tools?.length) {
    body.tools = tools;
    body.tool_choice = "auto";
  }
  const response = await fetchImpl("https://ai-gateway.vercel.sh/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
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
  if (kind && ["coding", "business", "research", "routine"].includes(kind)) context.kind = kind;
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

  for (const model of modelChain(context.kind, env)) {
    if (usage.requests >= context.connection.cap.cap) break;
    if ((Number(usage.spendCents) || 0) + 25 > context.connection.ceiling.cents) break;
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
      usage.requests += 1;
      usage.byModel[model] ??= { requests: 0, errors: 0 };
      usage.byModel[model].requests += 1;
      try {
        const result = await callGateway({
          model,
          messages: roundMessages,
          token: credential.token,
          fetchImpl,
          signal: AbortSignal.timeout(25000),
          tools: tools && round < style.rounds ? tools : undefined,
          temperature: style.temperature,
          maxTokens: style.maxTokens,
        });
        usage.promptTokens += result.tokens.prompt;
        usage.completionTokens += result.tokens.completion;
        usage.spendCents = (Number(usage.spendCents) || 0) + estimateSpendCents(result.tokens);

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
        const retry = !error.status || error.status === 404 || error.status === 408 || error.status === 429 || error.status >= 500;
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
