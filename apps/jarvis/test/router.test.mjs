import assert from "node:assert/strict";
import test from "node:test";
import { connectionFor, gatewayCredential, think } from "../lib/brain.mjs";
import { classifyJarvisTask, crossedSpendAlerts, estimateSpendCents, modelChain, openUsage, recordSpendAlerts, routeJarvisTurn, selectJarvisModel, spendCap, spendCeiling } from "../lib/routing.mjs";

const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());

test("model routing selects providers and rejects an unauthorized spend cap", () => {
  const routed = {
    JARVIS_CODING_MODEL: "anthropic/claude-sonnet-4",
    JARVIS_RESEARCH_MODEL: "google/gemini-2.5-pro",
    JARVIS_ROUTINE_MODEL: "openai/gpt-4o-mini",
  };
  assert.equal(classifyJarvisTask("Fix the TypeScript bug"), "coding");
  assert.equal(classifyJarvisTask("Research and compare sources"), "research");
  assert.equal(selectJarvisModel("coding", routed).model, "anthropic/claude-sonnet-4");
  assert.equal(modelChain("research", routed)[0], "google/gemini-2.5-pro");
  assert.equal(selectJarvisModel("routine", {}).model, "openai/gpt-6-luna");
  assert.equal(selectJarvisModel("coding", {}).model, "anthropic/claude-opus-5.5");
  assert.equal(modelChain("routine", {})[0], "openai/gpt-6-luna");
  assert.equal(modelChain("coding", {}).includes("anthropic/claude-sonnet-5.5"), true);
  assert.equal(modelChain("routine", {}).includes("openai/gpt-4o"), true);
  assert.equal(modelChain("routine", {}).includes("openai/gpt-4o-mini"), true);
  const hard = routeJarvisTurn({ text: "Decide the architecture for the next release", spentCents: 0, ceilingCents: 500 });
  assert.equal(hard.models[0], "openai/gpt-6.2-astra");
  assert.equal(routeJarvisTurn({ text: "Decide the architecture", mode: "voice" }).models[0], "openai/gpt-6.2-sol");
  assert.equal(routeJarvisTurn({ text: "Decide the architecture", spentCents: 450, ceilingCents: 500 }).role, "budget-held");
  assert.equal(routeJarvisTurn({ text: "Decide the architecture", spentCents: 910, ceilingCents: 1000 }).role, "budget-held");
  assert.equal(routeJarvisTurn({ text: "Decide the architecture", spentCents: 0, monthSpentCents: 500, now: new Date("2026-12-02T15:00:00Z") }).role, "budget-held");
  assert.equal(routeJarvisTurn({ text: "Compare sources on this market", mode: "chat", spentCents: 120, now: new Date("2026-12-02T15:00:00Z") }).models[0], "anthropic/claude-sonnet-5.5");
  assert.equal(routeJarvisTurn({ text: "Compare sources on this market", mode: "chat" }).models[0], "anthropic/claude-opus-5.5");
  assert.equal(routeJarvisTurn({ text: "Compare sources on this market", mode: "chat" }).models[1], "anthropic/claude-sonnet-5.5");
  assert.equal(routeJarvisTurn({ text: "Draft the weekly note", mode: "task" }).models[0], "openai/gpt-6-luna");
  assert.equal(routeJarvisTurn({ text: "Fix the TypeScript bug", mode: "task", kind: "coding" }).models[0], "anthropic/claude-opus-5.5");
  assert.equal(routeJarvisTurn({ text: "How are you", mode: "chat" }).models[0], "openai/gpt-6.2-sol");
  assert.equal(modelChain("routine", {}).at(-1) !== "", true);
  assert.equal(spendCap({}).authorized, false);
  assert.equal(spendCap({ JARVIS_DAILY_REQUEST_CAP: "0" }).authorized, false);
  assert.throws(() => selectJarvisModel("coding", { JARVIS_CODING_MODEL: "not a model" }), /Invalid Jarvis model/);
});

test("chat refuses invented revenue and does not call a provider without a cap", async () => {
  let called = false;
  const result = await think({
    text: "What is Buxme revenue this month?",
    state: { tasks: [], messages: [], usage: { day, requests: 0, errors: [], byModel: {} } },
    env: { AI_GATEWAY_API_KEY: "test-key", JARVIS_DAILY_REQUEST_CAP: "0" },
    fetchImpl: async () => { called = true; throw new Error("should not spend"); },
    now: new Date(),
  });
  assert.equal(called, false);
  assert.match(result.reply, /not connected/i);
  assert.equal(result.reply.includes("$"), false);
});

test("provider errors fall back and are recorded", async () => {
  const calls = [];
  const result = await think({
    text: "Give me a status update",
    state: { tasks: [], messages: [], usage: { day, requests: 0, promptTokens: 0, completionTokens: 0, errors: [], byModel: {} } },
    env: { AI_GATEWAY_API_KEY: "test-key", JARVIS_DAILY_REQUEST_CAP: "3", JARVIS_ROUTINE_MODEL: "openai/gpt-4o-mini" },
    now: new Date(),
    fetchImpl: async (_url, options) => {
      const model = JSON.parse(options.body).model;
      calls.push(model);
      if (calls.length === 1) return { ok: false, status: 503, statusText: "unavailable", json: async () => ({ error: { message: "busy" } }) };
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "Queue is quiet." } }], usage: { prompt_tokens: 4, completion_tokens: 3 } }) };
    },
  });
  assert.equal(result.provider, "gateway");
  assert.equal(result.reply, "Queue is quiet.");
  assert.equal(calls.length, 2);
  assert.equal(result.usage.errors.length, 1);
  assert.equal(result.usage.byModel[calls[0]].errors, 1);
  assert.equal(result.usage.spendCents, 1);
});

test("the three dollar daily ceiling and thirty dollar monthly ceiling stop the next call", async () => {
  let called = false;
  const blocked = await think({
    text: "Give me a status update",
    state: { tasks: [], messages: [], usage: { day, requests: 1, spendCents: 280, monthSpendCents: 280, errors: [], byModel: {} } },
    env: { AI_GATEWAY_API_KEY: "test-key", JARVIS_DAILY_REQUEST_CAP: "20" },
    fetchImpl: async () => { called = true; throw new Error("should not spend"); },
    now: new Date(),
  });
  assert.equal(called, false);
  assert.match(blocked.reply, /\$3 daily spending ceiling/);
  const monthBlocked = await think({
    text: "Give me a status update",
    state: { tasks: [], messages: [], usage: { day, month: day.slice(0, 7), requests: 1, spendCents: 0, monthSpendCents: 2980, errors: [], byModel: {} } },
    env: { AI_GATEWAY_API_KEY: "test-key", JARVIS_DAILY_REQUEST_CAP: "20" },
    fetchImpl: async () => { called = true; throw new Error("should not spend"); },
    now: new Date(),
  });
  assert.equal(called, false);
  assert.match(monthBlocked.reply, /\$30 monthly spending ceiling/);
  const warned = await think({
    text: "Give me a status update",
    state: { tasks: [], messages: [], usage: { day, month: day.slice(0, 7), requests: 1, spendCents: 0, monthSpendCents: 1499, promptTokens: 0, completionTokens: 0, errors: [], byModel: {} } },
    env: { AI_GATEWAY_API_KEY: "test-key", JARVIS_DAILY_REQUEST_CAP: "20" },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "Still under the cutoff." } }], usage: { prompt_tokens: 4, completion_tokens: 3 } }) }),
    now: new Date(),
  });
  assert.equal(warned.reply, "Still under the cutoff.");
  assert.ok(warned.usage.monthSpendCents >= 1500);
  assert.equal(warned.usage.bySource.model >= 1, true);
  assert.ok(warned.usage.spendAlerts.some(item => item.cents === 1500));
  assert.deepEqual(crossedSpendAlerts(1499, 3000), []);
  assert.deepEqual(crossedSpendAlerts(2800, 3000), [1500, 2500, 2800]);
  const usage = { monthSpendCents: 2800, spendAlerts: [] };
  assert.deepEqual(recordSpendAlerts(usage, 3000, new Date("2026-12-02T15:00:00Z")), [1500, 2500, 2800]);
  assert.deepEqual(recordSpendAlerts(usage, 3000, new Date("2026-12-02T16:00:00Z")), []);
  assert.equal(estimateSpendCents({ prompt: 4, completion: 3 }, "openai/gpt-4o-mini"), 1);
  assert.equal(estimateSpendCents({ prompt: 1_000_000, completion: 0 }, "openai/gpt-6.2-sol"), 200);
  assert.equal(estimateSpendCents({ prompt: 0, completion: 0 }), 0);
  const rolled = openUsage({ day: "2026-12-01", month: "2026-12", spendCents: 80, monthSpendCents: 400 }, new Date("2026-12-02T15:00:00Z"));
  assert.equal(rolled.day, "2026-12-02");
  assert.equal(rolled.spendCents, 0);
  assert.equal(rolled.monthSpendCents, 400);
  const nextMonth = openUsage(rolled, new Date("2027-01-02T15:00:00Z"));
  assert.equal(nextMonth.monthSpendCents, 0);
});

test("an identical background task reuses the last reply inside fifteen minutes", async () => {
  let called = 0;
  const state = { tasks: [], messages: [], usage: { day, month: day.slice(0, 7), requests: 0, spendCents: 0, monthSpendCents: 0, errors: [], byModel: {} } };
  const env = { AI_GATEWAY_API_KEY: "test-key", JARVIS_DAILY_REQUEST_CAP: "20" };
  const fetchImpl = async () => {
    called += 1;
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "Noted for the file." } }], usage: { prompt_tokens: 4, completion_tokens: 3 } }) };
  };
  const first = await think({ text: "Draft the weekly note", state, env, fetchImpl, now: new Date(), mode: "task", kind: "routine" });
  const second = await think({ text: "Draft the weekly note", state, env, fetchImpl, now: new Date(), mode: "task", kind: "routine" });
  assert.equal(first.reply, "Noted for the file.");
  assert.equal(first.usage.bySource.background >= 1, true);
  assert.equal(second.source, "cache");
  assert.equal(second.reply, "Noted for the file.");
  assert.equal(called, 1);
});

test("the approved ceilings are three dollars a day and thirty dollars a month", () => {
  const approved = spendCeiling({});
  assert.equal(approved.cents, 300);
  assert.equal(approved.monthlyCents, 3000);
  assert.equal(approved.targetCents, 100);
  assert.deepEqual(approved.alerts, [1500, 2500, 2800]);
  assert.equal(approved.ok, true);
  assert.equal(approved.ignored, false);
  assert.equal(spendCeiling({ JARVIS_DAILY_SPEND_CENTS: "200" }).cents, 200);
  assert.equal(spendCeiling({ JARVIS_DAILY_SPEND_CENTS: "200" }).ignored, false);
  const stale = spendCeiling({ JARVIS_DAILY_SPEND_CENTS: "1000" });
  assert.equal(stale.cents, 300);
  assert.equal(stale.ok, true);
  assert.equal(stale.ignored, true);
  assert.match(stale.reason, /ignored/);
  const monthly = spendCeiling({ JARVIS_MONTHLY_SPEND_CENTS: "5000" });
  assert.equal(monthly.monthlyCents, 3000);
  assert.equal(monthly.ignored, true);
  assert.equal(spendCeiling({ JARVIS_DAILY_SPEND_CENTS: "nope" }).cents, 300);
});

test("OIDC unlocks the gateway without an API key when the daily cap is set", async () => {
  const env = { JARVIS_DAILY_REQUEST_CAP: "20", VERCEL_OIDC_TOKEN: "oidc-test-token" };
  assert.equal(gatewayCredential(env).source, "oidc");
  assert.equal(connectionFor(env, { day, requests: 0, spendCents: 0 }, new Date()).connected, true);
  const result = await think({
    text: "Give me a status update",
    state: { tasks: [], messages: [], usage: { day, requests: 0, promptTokens: 0, completionTokens: 0, errors: [], byModel: {} } },
    env,
    now: new Date(),
    fetchImpl: async (_url, options) => {
      assert.match(options.headers.Authorization, /Bearer oidc-test-token/);
      assert.equal(options.headers["ai-gateway-auth-method"], "oidc");
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "OIDC answered." } }], usage: { prompt_tokens: 2, completion_tokens: 2 } }) };
    },
  });
  assert.equal(result.provider, "gateway");
  assert.equal(result.reply, "OIDC answered.");
});
