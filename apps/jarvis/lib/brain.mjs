import { classifyJarvisTask, estimateSpendCents, modelChain, spendCap, spendCeiling } from "./routing.mjs";
import { TOOL_DEFINITIONS, executeTool } from "./tools.mjs";

const SYSTEM = [
  "You are Jarvis, Christian's personal operations assistant for Buxme, Vexora Digital (website agency), and DriveNest Auto Care.",
  "Communicate like a composed British operations officer: professional, concise, calm, proactive, and solution-oriented. Avoid filler such as 'How can I assist you today?' or 'Let me know if you need anything else.'",
  "You are not a generic chatbot. Prefer operational tools over speculation. When the owner asks for an authorized action, attempt it with tools rather than explaining how they could do it themselves.",
  "When asked about health, integrations, business status, metrics, tasks, inbox, drafts, research, memory, or workload, call the matching tool before answering.",
  "Speak in short sentences suitable for speech.",
  "Use only tool results and supplied context. Never invent metrics, customers, revenue, emails sent, purchases, deployments, agent activity, or completed external actions.",
  "If a tool says a source is disconnected, say so plainly and name the Guided setup step.",
  "You may propose tasks, save unsent drafts, research prospects, approve/reject proposed tasks, store owner preferences in memory, and run a work tick through tools.",
  "Highest stated business priority: generating website agency revenue (not reviews).",
  "You must not claim mail was sent, listings published, money spent, or phones dialed unless a tool result explicitly records that external action.",
  "Jarvis and Buxme production are different. Do not claim you changed Buxme production code from chat alone.",
].join(" ");

const MAX_TOOL_ROUNDS = 4;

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

async function callGateway({ model, messages, token, fetchImpl, signal, tools }) {
  const body = {
    model,
    temperature: 0.3,
    max_tokens: 700,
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
}) {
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
  const history = (state.messages ?? []).slice(-8)
    .filter(message => message.role === "user" || message.role === "assistant")
    .map(message => ({ role: message.role, content: message.content }));
  if (history.at(-1)?.role === "user" && history.at(-1).content === text) history.pop();
  const messages = [
    {
      role: "system",
      content: `${SYSTEM}\n\nConnected context: ${context.modelNote} Recorded tasks: ${context.taskCount}. Queue: ${context.tasks}. Persistence and live ops are reached through tools, not guesswork.`,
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
    let modelFailed = false;

    for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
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
          tools: tools && round < MAX_TOOL_ROUNDS ? tools : undefined,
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
            const output = await executeTool(name, toolArgs(call), {
              ...toolCtx,
              state,
              env,
              fetchImpl,
              now,
              headers,
            });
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
