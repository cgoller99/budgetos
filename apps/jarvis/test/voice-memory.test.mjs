import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../lib/app.mjs";

const access = { buxme: "required", userId: "owner-1" };
const headers = { "content-type": "application/json", "x-jarvis-client": "dashboard" };

test("neural speech without a gateway returns no audio and spends nothing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-voice-"));
  const local = createApp({ dataDir: dir, env: {}, now: () => Date.parse("2026-12-01T15:00:00Z"), fetchImpl: async () => { throw new Error("should not call the provider"); } });
  const denied = await local.handle(new Request("http://local/api/speech", { method: "POST", headers, body: JSON.stringify({ text: "Hello" }) }));
  assert.equal(denied.status, 401);
  const response = await local.handle(new Request("http://local/api/speech", {
    method: "POST", headers, body: JSON.stringify({ text: "Hello from Jarvis" }),
  }), access);
  assert.equal(response.status, 503);
  assert.match(response.headers.get("content-type"), /json/);
  const body = await response.json();
  assert.equal(body.fallback, "browser");
});

test("neural speech uses documented Gateway protocol, retains budget on uncertain failures", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-voice-"));
  const mp3 = new Uint8Array(128);
  mp3.set([0x49, 0x44, 0x33]);
  let calls = 0;
  const local = createApp({
    dataDir: dir,
    env: { AI_GATEWAY_API_KEY: "test-gateway-key", JARVIS_DAILY_REQUEST_CAP: "2" },
    now: () => Date.parse("2026-12-01T15:00:00Z"),
    fetchImpl: async (url,opts) => {
      calls += 1;
      assert.equal(url,"https://ai-gateway.vercel.sh/v4/ai/speech-model");
      assert.equal(opts.headers["ai-model-id"],"elevenlabs/eleven-flash-v2.5");
      assert.equal(opts.headers["ai-speech-model-specification-version"],"4");
      assert.equal(JSON.parse(opts.body).voice,"JBFqnCBsd6RMkjVDRZzb");
      if (calls === 1) return new Response(JSON.stringify({audio:Buffer.from(mp3).toString("base64")}), { status: 200, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ error: "nope" }), { status: 500, headers: { "content-type": "application/json" } });
    },
  });
  const ok = await local.handle(new Request("http://local/api/speech", {
    method: "POST", headers, body: JSON.stringify({ text: "Jarvis online.", speed: 4 }),
  }), access);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("content-type"), /audio\/mpeg/);
  const bytes = new Uint8Array(await ok.arrayBuffer());
  assert.equal(bytes.length, 128);
  assert.equal(bytes[0], 0x49);
  const report = await local.handle(new Request("http://local/api/voice/diagnostics"), access);
  const diag = await report.json();
  assert.equal(diag.last.ok, true);
  assert.equal(diag.last.bytes, 128);
  assert.equal(diag.requests, 1);
  const failed = await local.handle(new Request("http://local/api/speech", {
    method: "POST", headers, body: JSON.stringify({ text: "Try again." }),
  }), access);
  assert.equal(failed.status, 502);
  const after = await (await local.handle(new Request("http://local/api/voice/diagnostics"), access)).json();
  assert.equal(after.requests, 2);
  const capped=await local.handle(new Request("http://local/api/speech",{method:"POST",headers,body:JSON.stringify({text:"No third call"})}),access);
  assert.equal(capped.status,429); assert.equal(calls,2);
  assert.equal(after.last.ok, false);
});

test("memory can be saved, edited, deleted, and refuses credentials", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-memory-"));
  const local = createApp({ dataDir: dir, env: {}, now: () => Date.parse("2026-12-01T15:00:00Z") });
  const secret = await local.handle(new Request("http://local/api/memory", {
    method: "POST", headers, body: JSON.stringify({ text: "api key sk-live-secret" }),
  }), access);
  assert.equal(secret.status, 400);
  const saved = await local.handle(new Request("http://local/api/memory", {
    method: "POST", headers, body: JSON.stringify({ text: "Prefer concise reports for Vexora Digital." }),
  }), access);
  assert.equal(saved.status, 201);
  const body = await saved.json();
  const id = body.memory.at(-1).id;
  const edited = await local.handle(new Request(`http://local/api/memory/${id}`, {
    method: "POST", headers, body: JSON.stringify({ text: "Prefer concise morning reports." }),
  }), access);
  assert.equal(edited.status, 200);
  assert.match((await edited.json()).memory.find(item => item.id === id).text, /morning reports/);
  const restarted = createApp({ dataDir: dir, env: {}, now: () => Date.parse("2026-12-01T16:00:00Z") });
  const listed = await (await restarted.handle(new Request("http://local/api/memory"), access)).json();
  assert.equal(listed.memory.some(item => item.text.includes("morning reports")), true);
  const removed = await restarted.handle(new Request(`http://local/api/memory/${id}`, { method: "DELETE", headers }), access);
  assert.equal((await removed.json()).memory.some(item => item.id === id), false);
});
