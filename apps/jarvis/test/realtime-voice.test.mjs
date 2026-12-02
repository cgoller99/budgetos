import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../lib/app.mjs";
import { estimateRealtimeCents, semanticSessionConfig, sessionAllowance, usageFromRealtimeEvent } from "../lib/realtimeVoice.mjs";
import { createRealtimeClient, downsampleToPcm16 } from "../public/realtime-voice.mjs";

const access = { buxme: "required", userId: "owner-1" };
const headers = { "content-type": "application/json", "x-jarvis-client": "dashboard" };

test("semantic turn detection waits on meaning and has no silence timer", () => {
  const config = semanticSessionConfig("Be brief.");
  assert.equal(config.turnDetection.type, "semantic-vad");
  assert.equal(config.turnDetection.eagerness, "low");
  assert.equal(config.turnDetection.interruptResponse, true);
  assert.equal(config.turnDetection.silenceDurationMs, undefined);
  assert.equal(sessionAllowance(0, 500).reserveCents, 20);
  assert.equal(sessionAllowance(480, 500).ok, false);
  const usage = usageFromRealtimeEvent({
    usage: { input_token_details: { audio_tokens: 1000, text_tokens: 10 }, output_token_details: { audio_tokens: 500, text_tokens: 20 } },
  });
  assert.equal(usage.inputAudioTokens, 1000);
  assert.ok(estimateRealtimeCents(usage) >= 1);
  assert.ok(estimateRealtimeCents(usage) < 20);
  const totals = usageFromRealtimeEvent({ usage: { input_tokens: 100, output_tokens: 100 } });
  assert.equal(totals.inputAudioTokens, 100);
  assert.equal(totals.inputTextTokens, 0);
  assert.equal(estimateRealtimeCents({ durationMs: 9000 }), 5);
  assert.equal(estimateRealtimeCents({ durationMs: 1000 }), 1);
  assert.equal(estimateRealtimeCents({ durationMs: 400 }), 0);
});

test("a live voice session reserves the ceiling, hides the gateway key, and refunds a short close", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-realtime-"));
  let auth = "";
  const app = createApp({
    dataDir: dir,
    env: { AI_GATEWAY_API_KEY: "test-gateway-key", JARVIS_DAILY_REQUEST_CAP: "6" },
    now: () => Date.parse("2026-12-02T15:00:00Z"),
    fetchImpl: async (url, options) => {
      auth = options.headers["ai-gateway-auth-method"];
      assert.equal(options.headers.Authorization, "Bearer test-gateway-key");
      assert.match(String(url), /realtime\/client-secrets/);
      return new Response(JSON.stringify({ token: "vcst_example_token", expiresAt: 1 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  const opened = await app.handle(new Request("http://local/api/voice/realtime", { method: "POST", headers, body: "{}" }), access);
  assert.equal(opened.status, 200);
  const body = await opened.json();
  assert.equal(auth, "api-key");
  assert.equal(body.sessionConfig.turnDetection.type, "semantic-vad");
  assert.equal(body.model, "openai/gpt-realtime-2");
  assert.deepEqual(body.protocols, ["ai-gateway-realtime.v1", "ai-gateway-auth.vcst_example_token"]);
  assert.doesNotMatch(JSON.stringify(body), /test-gateway-key/);
  const day = await app.store.read("2026-12-02");
  assert.equal(day.usage.spendCents, 20);
  const settled = await app.handle(new Request("http://local/api/voice/realtime/settle", {
    method: "POST",
    headers,
    body: JSON.stringify({ id: body.id, durationMs: 500, userText: "Are you there?", assistantText: "I am." }),
  }), access);
  assert.equal(settled.status, 200);
  const after = await settled.json();
  assert.equal(after.cents, 0);
  assert.equal(after.refundedCents, 20);
  const saved = await app.store.read("2026-12-02");
  assert.equal(saved.usage.spendCents, 0);
  assert.match(saved.messages.map(item => item.content).join(" "), /Are you there/);
});

test("a failed realtime mint refunds the reservation", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-realtime-fail-"));
  const app = createApp({
    dataDir: dir,
    env: { AI_GATEWAY_API_KEY: "test-gateway-key", JARVIS_DAILY_REQUEST_CAP: "4" },
    now: () => Date.parse("2026-12-02T15:00:00Z"),
    fetchImpl: async () => new Response(JSON.stringify({ error: { message: "no session" } }), { status: 401, headers: { "content-type": "application/json" } }),
  });
  const opened = await app.handle(new Request("http://local/api/voice/realtime", { method: "POST", headers, body: "{}" }), access);
  assert.equal(opened.status, 503);
  const saved = await app.store.read("2026-12-02");
  assert.equal(saved.usage.spendCents, 0);
  assert.equal(saved.usage.requests, 0);
});

test("the browser client sends semantic config and stops playback when speech starts", async () => {
  const samples = new Float32Array(48);
  samples.fill(0.5);
  assert.equal(downsampleToPcm16(samples, 48000, 24000).length, 24);
  let sent = [];
  const socket = {
    send(payload) { sent.push(JSON.parse(payload)); },
    close() {},
    onopen: null,
    onmessage: null,
  };
  let played = 0;
  let stopped = 0;
  const play = () => { played += 1; };
  play.stop = () => { stopped += 1; };
  const stopping = createRealtimeClient({
    session: { id: "s2", url: "wss://example.test", protocols: [], maxMs: 60000, sessionConfig: semanticSessionConfig("Be brief.") },
    openSocket() { return socket; },
    play,
    now: () => 0,
  });
  stopping.start();
  assert.equal(socket.onopen(), undefined);
  assert.equal(sent[0].type, "session-update");
  assert.equal(sent[0].config.turnDetection.type, "semantic-vad");
  socket.onmessage({ data: JSON.stringify({ type: "speech-started" }) });
  assert.equal(stopped, 1);
  const summary = stopping.stop("interrupt");
  assert.equal(summary.reason, "interrupt");
  assert.equal(played, 0);
});
