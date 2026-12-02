/**
 * Live conversation check. Spends from the AI Gateway only when a credential is already present.
 * Stops before the script's own 35 cent estimate, inside the $3 daily and $30 monthly ceilings.
 * Prints replies and costs. Does not print credentials.
 */
import { getVercelOidcToken } from "@vercel/oidc";
import { gatewayCredential, think } from "../apps/jarvis/lib/brain.mjs";
import { mintRealtimeClientSecret, realtimeProtocols, realtimeSocketUrl, semanticSessionConfig, usageFromRealtimeEvent, estimateRealtimeCents } from "../apps/jarvis/lib/realtimeVoice.mjs";

const SCRIPT_CAP = 35;
const env = { ...process.env, JARVIS_DAILY_REQUEST_CAP: process.env.JARVIS_DAILY_REQUEST_CAP || "8" };
if (!gatewayCredential(env).token) {
  try {
    const token = (await getVercelOidcToken())?.trim();
    if (token) env.VERCEL_OIDC_TOKEN = token;
  } catch {
    /* This machine is not a Vercel function and has no pulled OIDC token. */
  }
}

const credential = gatewayCredential(env);
const report = { auth: credential.source || "none", cases: [], realtime: null, spentCents: 0, capCents: SCRIPT_CAP };

function clip(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 420);
}

if (!credential.token) {
  let status = 0;
  try {
    const response = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "openai/gpt-6.2-sol", messages: [{ role: "user", content: "Say ok." }], max_tokens: 4 }),
    });
    status = response.status;
  } catch (error) {
    report.error = String(error.message || error).slice(0, 180);
  }
  report.blocked = `No AI Gateway credential is available here. An unauthenticated chat call returned HTTP ${status}.`;
  console.log(JSON.stringify(report, null, 2));
  process.exit(2);
}

const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
let state = {
  tasks: [],
  messages: [],
  memory: [{ id: "mem-1", kind: "correction", text: "Correction: when Christian is joking, answer in one dry line and do not pivot to business." }],
  usage: { day, requests: 0, promptTokens: 0, completionTokens: 0, errors: [], byModel: {}, spendCents: 0 },
};

const cases = [
  { name: "humor", text: "That meeting could have been an email. Give me one dry line and stop.", tools: false },
  { name: "memory", text: "I was joking about that meeting. How should you answer me?", tools: false },
  { name: "reasoning", text: "Decide which option is better when four cents remain under a three dollar daily ceiling: a long reasoning pass or a short answer. Four sentences.", tools: false },
  { name: "research", text: "Research what semantic turn detection means for a voice assistant and compare sources. Cite the page title.", tools: true },
];

for (const item of cases) {
  if ((state.usage.spendCents || 0) >= SCRIPT_CAP) {
    report.cases.push({ name: item.name, skipped: "script cap" });
    continue;
  }
  const thought = await think({
    text: item.text,
    state,
    env,
    mode: "chat",
    enableTools: item.tools,
    toolCtx: item.tools ? { env, fetchImpl: fetch, now: new Date(), state } : null,
  });
  state = { ...state, usage: thought.usage, messages: [...state.messages, { role: "user", content: item.text }, { role: "assistant", content: thought.reply }] };
  report.cases.push({
    name: item.name,
    model: thought.model || "",
    provider: thought.provider,
    tools: thought.toolsUsed || [],
    error: thought.error,
    reply: clip(thought.reply),
    spentCents: thought.usage?.spendCents || 0,
  });
  report.spentCents = thought.usage?.spendCents || report.spentCents;
}

if (report.spentCents < 20) {
  const started = Date.now();
  try {
    const minted = await mintRealtimeClientSecret({ credential, fetchImpl: fetch, expiresIn: 60 });
    const url = realtimeSocketUrl(minted.model);
    const socket = new WebSocket(url, realtimeProtocols(minted.token));
    const realtime = await new Promise(resolve => {
      let transcript = "";
      let usage = null;
      let accepted = false;
      const finish = (outcome, extra = {}) => {
        clearTimeout(timer);
        try { socket.close(); } catch { /* already closed */ }
        resolve({ outcome, transcript: clip(transcript), acceptedSemantic: accepted, ...extra });
      };
      const timer = setTimeout(() => finish("timeout", { durationMs: Date.now() - started }), 18000);
      socket.addEventListener("open", () => {
        socket.send(JSON.stringify({
          type: "session-update",
          config: { ...semanticSessionConfig("Say one short British sentence and stop."), outputModalities: ["text"] },
        }));
      });
      socket.addEventListener("message", event => {
        let parsed;
        try { parsed = JSON.parse(String(event.data)); } catch { return; }
        const events = Array.isArray(parsed) ? parsed : [parsed];
        for (const item of events) {
          if (item?.type === "session-updated" || item?.type === "session.updated") {
            const turn = JSON.stringify(item).toLowerCase();
            accepted = turn.includes("semantic");
            socket.send(JSON.stringify({ type: "conversation-item-create", item: { type: "text-message", role: "user", text: "Say hello in one sentence." } }));
            socket.send(JSON.stringify({ type: "response-create" }));
          }
          if (item?.type === "audio-transcript-delta" || item?.type === "text-delta") transcript += item.delta || "";
          const found = usageFromRealtimeEvent(item);
          if (found) usage = found;
          if (item?.type === "error") finish("provider-error", { message: clip(item.message || item.error || "error"), durationMs: Date.now() - started });
          if (item?.type === "response-done") finish("completed", { usage, durationMs: Date.now() - started });
        }
      });
      socket.addEventListener("error", () => finish("socket-error", { durationMs: Date.now() - started }));
    });
    realtime.estimatedCents = estimateRealtimeCents({ ...(realtime.usage || {}), durationMs: realtime.durationMs || (Date.now() - started) });
    delete realtime.usage;
    report.realtime = realtime;
  } catch (error) {
    report.realtime = { outcome: "mint-failed", message: clip(error.message || error) };
  }
}

console.log(JSON.stringify(report, null, 2));
process.exit(report.cases.some(item => item.provider === "gateway" && item.reply) ? 0 : 1);
