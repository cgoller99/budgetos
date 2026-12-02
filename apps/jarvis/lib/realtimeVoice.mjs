import { gatewayHeaders } from "./gatewayAuth.mjs";

// Catalog prices on 2 Dec 2026, dollars per token. gpt-realtime-2 is the gateway model tagged websocket-realtime.
export const REALTIME_MODEL = "openai/gpt-realtime-2";
const PRICE = {
  textIn: 0.000004,
  textOut: 0.000024,
  audioIn: 0.000032,
  audioOut: 0.000064,
};
const SAFETY = 1.5;
export const SESSION_MAX_MS = 45_000;
export const SESSION_RESERVE_CENTS = 20;
const WS_TOKEN = /^[!#$%&'*+\-.0-9A-Z^_`a-z|~]+$/;

export function semanticSessionConfig(instructions) {
  return {
    instructions: String(instructions || "").slice(0, 2000),
    voice: "ballad",
    outputModalities: ["audio", "text"],
    inputAudioFormat: { type: "audio/pcm", rate: 24000 },
    outputAudioFormat: { type: "audio/pcm", rate: 24000 },
    turnDetection: {
      type: "semantic-vad",
      eagerness: "low",
      createResponse: true,
      interruptResponse: true,
    },
    inputAudioTranscription: { model: "gpt-4o-mini-transcribe", language: "en" },
  };
}

export function sessionAllowance(spentCents, ceilingCents = 500) {
  const spent = Math.max(0, Number(spentCents) || 0);
  const ceiling = Number(ceilingCents) || 0;
  if (!Number.isFinite(ceiling) || spent + SESSION_RESERVE_CENTS + 10 > ceiling) {
    return { ok: false, reserveCents: 0, maxMs: 0, reason: "The $5 daily ceiling does not have room for a live voice session." };
  }
  return { ok: true, reserveCents: SESSION_RESERVE_CENTS, maxMs: SESSION_MAX_MS, reason: "" };
}

export function estimateRealtimeCents({
  inputAudioTokens = 0,
  outputAudioTokens = 0,
  inputTextTokens = 0,
  outputTextTokens = 0,
  durationMs = 0,
} = {}) {
  const dollars = Math.max(0, Number(inputAudioTokens) || 0) * PRICE.audioIn
    + Math.max(0, Number(outputAudioTokens) || 0) * PRICE.audioOut
    + Math.max(0, Number(inputTextTokens) || 0) * PRICE.textIn
    + Math.max(0, Number(outputTextTokens) || 0) * PRICE.textOut;
  const fromTokens = dollars > 0 ? Math.max(1, Math.ceil(dollars * 100 * SAFETY)) : 0;
  const seconds = Math.max(0, Number(durationMs) || 0) / 1000;
  const fromClock = seconds < 1 ? 0 : Math.min(SESSION_RESERVE_CENTS, Math.max(1, Math.ceil(seconds / 2)));
  return Math.max(fromTokens, fromClock);
}

export function usageFromRealtimeEvent(event) {
  const usage = event?.usage || event?.response?.usage || null;
  if (!usage || typeof usage !== "object") return null;
  const input = usage.inputTokenDetails || usage.input_token_details || {};
  const output = usage.outputTokenDetails || usage.output_token_details || {};
  const detailed = input.audioTokens != null || input.audio_tokens != null || input.textTokens != null || input.text_tokens != null
    || output.audioTokens != null || output.audio_tokens != null || output.textTokens != null || output.text_tokens != null;
  return {
    inputAudioTokens: detailed
      ? Number(input.audioTokens ?? input.audio_tokens ?? 0) || 0
      : Number(usage.inputTokens ?? usage.input_tokens ?? 0) || 0,
    outputAudioTokens: detailed
      ? Number(output.audioTokens ?? output.audio_tokens ?? 0) || 0
      : Number(usage.outputTokens ?? usage.output_tokens ?? 0) || 0,
    inputTextTokens: detailed ? Number(input.textTokens ?? input.text_tokens ?? 0) || 0 : 0,
    outputTextTokens: detailed ? Number(output.textTokens ?? output.text_tokens ?? 0) || 0 : 0,
  };
}

export function realtimeProtocols(token) {
  return ["ai-gateway-realtime.v1", `ai-gateway-auth.${token}`];
}

export function realtimeSocketUrl(model = REALTIME_MODEL) {
  const url = new URL("wss://ai-gateway.vercel.sh/v4/ai/realtime-model");
  url.searchParams.set("ai-model-id", model);
  return url.toString();
}

function redact(value) {
  return String(value ?? "")
    .replace(/bearer\s+[a-z0-9._~+/-]+=*/gi, "bearer [redacted]")
    .replace(/sk-[a-z0-9_-]{8,}/gi, "[redacted]")
    .replace(/vcst_[a-z0-9_-]{8,}/gi, "[redacted]")
    .slice(0, 240);
}

export async function mintRealtimeClientSecret({ credential, fetchImpl, model = REALTIME_MODEL, expiresIn = 90 }) {
  const headers = gatewayHeaders(credential);
  if (!headers) {
    const error = new Error("No gateway credential.");
    error.status = 401;
    throw error;
  }
  const response = await fetchImpl("https://ai-gateway.vercel.sh/v1/realtime/client-secrets", {
    method: "POST",
    headers,
    body: JSON.stringify({ model, expiresIn }),
    signal: AbortSignal.timeout(15000),
  });
  const payload = await response.json().catch(() => ({}));
  const token = String(payload?.token ?? "");
  if (!response.ok || !token) {
    const error = new Error(redact(payload?.error?.message || payload?.message || response.statusText || "Realtime session was not issued."));
    error.status = response.status || 502;
    throw error;
  }
  if (!WS_TOKEN.test(token)) {
    const error = new Error("The realtime client secret was not safe to hand to the browser.");
    error.status = 502;
    throw error;
  }
  return { token, expiresAt: payload.expiresAt ?? null, model };
}
