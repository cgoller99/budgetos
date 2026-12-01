import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parse } from "acorn";

test("the dashboard client is valid ES module syntax", async () => {
  const script = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.doesNotThrow(() => parse(script, { ecmaVersion: 2022, sourceType: "module" }));
});

test("the dashboard client keeps voice, model display, and live updates", async () => {
  const script = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(script, /function handleTranscript/);
  assert.match(script, /SpeechRecognition/);
  assert.match(script, /getUserMedia/);
  assert.match(script, /speechSynthesis/);
  assert.match(script, /Interrupt/);
  assert.match(script, /source === "gateway"/);
  assert.match(script, /setInterval/);
  assert.match(script, /Command/);
  assert.match(script, /Activity/);
  assert.match(script, /Inbox/);
  assert.match(script, /class: "dock"/);
  assert.match(script, /Guided setup/);
  assert.match(script, /Authorize on provider page/);
  assert.match(script, /Save and verify/);
  assert.match(script, /hero-orb/);
  assert.match(script, /live-strip/);
  assert.match(script, /biz-rail/);
  assert.match(script, /phone-composer/);
  assert.match(script, /opsStatus/);
  assert.match(script, /maybeTick/);
  assert.match(script, /\/api\/work\/tick/);
  assert.match(script, /AI engine off/);
  assert.match(script, /phone-composer compact/);
  assert.match(script, /AbortController/);
  assert.match(script, /renderBooting/);
  assert.match(script, /bootReady/);
  assert.match(script, /Tap Retry/);
  assert.match(script, /refreshSafe/);
  assert.match(script, /bootStage/);
  assert.match(script, /Integrations are not required to open Jarvis/);
  assert.match(script, /Loading your command session/);
});
