import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../lib/app.mjs";
import { memoriesForPrompt, think } from "../lib/brain.mjs";
import { executeTool } from "../lib/tools.mjs";
import { parseDuckAnswer, parseWikiSearch } from "../lib/webSearch.mjs";

const day = "2026-12-01";
const access = { buxme: "required", userId: "owner-1" };
const headers = { "content-type": "application/json", "x-jarvis-client": "dashboard" };

function usage() {
  return { day, requests: 0, promptTokens: 0, completionTokens: 0, spendCents: 0, errors: [], byModel: {} };
}

function answer(content) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { role: "assistant", content } }],
      usage: { prompt_tokens: 20, completion_tokens: 10 },
    }),
  };
}

test("relevant memories are selected and credentials are left out", () => {
  const memory = [
    { id: "old", text: "Old note about the office kettle." },
    { id: "secret", text: "The api key is sk-live-not-for-the-prompt" },
    { id: "city", text: "Owner prefers Decatur agency leads first." },
    { id: "recent", text: "Morning reports should stay short." },
  ];
  const picked = memoriesForPrompt(memory, "Which agency leads should we call in Decatur?");
  const texts = picked.map(item => item.text);
  assert.equal(texts[0].includes("Decatur"), true);
  assert.equal(texts.some(text => /sk-live/.test(text)), false);
  assert.equal(texts.includes("Morning reports should stay short."), true);
  assert.equal(memoriesForPrompt(memory, "hello", 1).length, 1);
});

test("public search parsers keep titles and drop empty answers", () => {
  const wiki = parseWikiSearch({
    pages: [{ key: "Federal_Reserve", title: "Federal Reserve", excerpt: "The <span>Federal</span> Reserve System." }],
  });
  assert.equal(wiki[0].url, "https://en.wikipedia.org/wiki/Federal_Reserve");
  assert.equal(wiki[0].snippet.includes("<"), false);
  assert.equal(parseDuckAnswer({ AbstractText: "short" }).length, 0);
  const duck = parseDuckAnswer({
    Heading: "Federal Reserve",
    AbstractText: "The Federal Reserve System is the central banking system of the United States.",
    AbstractURL: "https://en.wikipedia.org/wiki/Federal_Reserve",
  });
  assert.equal(duck[0].source, "duckduckgo");
  assert.equal(parseDuckAnswer({ AbstractText: "A long enough answer that is not a real citation.", AbstractURL: "http://insecure.example" })[0].url, "");
});

test("search_web reports an empty result instead of inventing one", async () => {
  const state = { memory: [], tasks: [] };
  const raw = await executeTool("search_web", JSON.stringify({ query: "obscure missing topic" }), {
    state,
    env: {},
    now: new Date("2026-12-01T15:00:00Z"),
    fetchImpl: async () => ({ ok: true, json: async () => ({}) }),
  });
  const found = JSON.parse(raw);
  assert.equal(found.ok, true);
  assert.equal(found.sources.length, 0);
  assert.match(found.note, /Do not invent/);
  assert.equal(found.contacted, false);
});

test("a repeated tool call is not executed twice", async () => {
  let searches = 0;
  const state = { tasks: [], messages: [], memory: [], usage: usage() };
  let step = 0;
  await think({
    text: "What is the Federal Reserve?",
    state,
    env: { AI_GATEWAY_API_KEY: "test-key", JARVIS_DAILY_REQUEST_CAP: "6" },
    now: new Date("2026-12-01T15:00:00Z"),
    toolCtx: { state, env: {}, now: new Date("2026-12-01T15:00:00Z") },
    fetchImpl: async (url) => {
      if (String(url).includes("wikipedia.org") || String(url).includes("duckduckgo.com")) {
        searches += 1;
        return { ok: true, json: async () => ({}) };
      }
      step += 1;
      if (step === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  { id: "a", type: "function", function: { name: "search_web", arguments: "{\"query\":\"Federal Reserve\"}" } },
                  { id: "b", type: "function", function: { name: "search_web", arguments: "{\"query\":\"Federal Reserve\"}" } },
                ],
              },
            }],
            usage: { prompt_tokens: 10, completion_tokens: 8 },
          }),
        };
      }
      return answer("The search returned no sourced snippet.");
    },
  });
  assert.equal(searches, 2);
});

test("typed chat uses the stronger model, longer reply budget, and stored memory", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-mind-"));
  const bodies = [];
  const local = createApp({
    dataDir: dir,
    env: { AI_GATEWAY_API_KEY: "test-key", JARVIS_DAILY_REQUEST_CAP: "8" },
    now: () => Date.parse("2026-12-01T15:00:00Z"),
    fetchImpl: async (_url, options) => {
      bodies.push(JSON.parse(options.body));
      return answer("Decatur stays first. I have not contacted anyone.");
    },
  });
  const saved = await local.handle(new Request("http://local/api/memory", {
    method: "POST", headers, body: JSON.stringify({ text: "Owner prefers Decatur agency leads first." }),
  }), access);
  assert.equal(saved.status, 201);
  const chat = await local.handle(new Request("http://local/api/chat", {
    method: "POST", headers, body: JSON.stringify({ text: "Where should the next agency leads come from?" }),
  }), access);
  assert.equal(chat.status, 200);
  const typed = bodies.at(-1);
  assert.equal(typed.model, "openai/gpt-4o");
  assert.equal(typed.max_tokens, 1400);
  assert.equal(typed.temperature, 0.6);
  assert.match(typed.messages[0].content, /Decatur agency leads/);
  assert.match(typed.messages[0].content, /typed/);
  const voice = await local.handle(new Request("http://local/api/voice/turn", {
    method: "POST", headers, body: JSON.stringify({ transcript: "Where should the next agency leads come from?" }),
  }), access);
  assert.equal(voice.status, 200);
  const spoken = bodies.at(-1);
  assert.equal(spoken.max_tokens, 280);
  assert.match(spoken.messages[0].content, /spoken aloud/);
  const reply = await chat.json();
  assert.match(reply.reply, /Decatur/);
  assert.equal(reply.reply.includes("$"), false);
});
