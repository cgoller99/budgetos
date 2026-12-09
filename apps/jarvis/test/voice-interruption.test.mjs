import assert from "node:assert/strict";
import test from "node:test";
import { createRealtimeClient, INTERRUPT_GUARD_MS, player } from "../public/realtime-voice.mjs";

function harness() {
  let clock = 10_000;
  const played = [];
  let stops = 0;
  const play = chunk => played.push(chunk);
  play.stop = () => { stops += 1; };
  let socket = null;
  const client = createRealtimeClient({
    session: { id: "s1", url: "wss://example.test/1", protocols: ["p"], maxMs: 120000, sessionConfig: {} },
    openSocket() {
      socket = { send() {}, close() {}, onopen: null, onmessage: null, onclose: null };
      return socket;
    },
    now: () => clock,
    play,
    schedule() { return 1; },
    cancel() {},
  });
  client.start();
  const send = event => socket.onmessage({ data: JSON.stringify(event) });
  return { send, played, stops: () => stops, advance: ms => { clock += ms; } };
}

test("audio from a response the owner talked over is dropped, then a new reply plays", () => {
  const h = harness();
  h.send({ type: "audio-delta", delta: "a1" });
  assert.deepEqual(h.played, ["a1"], "ordinary speech plays");

  h.send({ type: "speech-started" });
  assert.equal(h.stops(), 1, "queued audio is stopped at once");

  h.advance(100);
  h.send({ type: "audio-delta", delta: "stale-1" });
  h.advance(300);
  h.send({ type: "response.audio.delta", delta: "stale-2" });
  assert.deepEqual(h.played, ["a1"], "stale chunks still in flight are not played");

  h.advance(INTERRUPT_GUARD_MS);
  h.send({ type: "audio-delta", delta: "fresh" });
  assert.deepEqual(h.played, ["a1", "fresh"], "the next reply is not clipped");
});

test("a second interruption opens a fresh guard window", () => {
  const h = harness();
  h.send({ type: "speech-started" });
  h.advance(INTERRUPT_GUARD_MS + 50);
  h.send({ type: "audio-delta", delta: "reply" });
  h.send({ type: "speech-started" });
  h.advance(10);
  h.send({ type: "audio-delta", delta: "stale-again" });
  assert.deepEqual(h.played, ["reply"]);
  assert.equal(h.stops(), 2);
});

function fakeContext() {
  const created = [];
  return {
    created,
    currentTime: 0,
    destination: {},
    createBuffer: (_channels, length) => ({ duration: length / 24000, getChannelData: () => new Float32Array(length) }),
    createBufferSource() {
      const source = { stopped: 0, connect() {}, start() {}, stop() { this.stopped += 1; }, buffer: null, onended: null };
      created.push(source);
      return source;
    },
  };
}

test("a finished audio chunk is released and is not stopped again later", () => {
  const context = fakeContext();
  const output = player(context);
  const base64 = btoa(String.fromCharCode(0, 0, 0, 0));
  output.push(base64);
  output.push(base64);
  assert.equal(context.created.length, 2);

  context.created[0].onended();
  output.stop();
  assert.equal(context.created[0].stopped, 0, "an ended chunk is not kept or stopped");
  assert.equal(context.created[1].stopped, 1, "a still-queued chunk is stopped on interruption");
});
