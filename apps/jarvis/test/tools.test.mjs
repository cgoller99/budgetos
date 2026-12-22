import assert from "node:assert/strict";
import test from "node:test";
import { executeTool, TOOL_DEFINITIONS } from "../lib/tools.mjs";
import { think } from "../lib/brain.mjs";

const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());

function baseState() {
  return {
    tasks: [{ id: "task-1", title: "Draft agency offer", status: "proposed", business: "website-agency", risk: "medium", kind: "business" }],
    leads: [{ id: "lead-1", name: "Sample Garage", business: "website-agency", stage: "discovered", note: "", contacted: false }],
    drafts: [{ id: "draft-1", title: "Reply from Sample Garage", business: "website-agency", status: "needs-christian", createdAt: new Date().toISOString() }],
    logs: [{ at: new Date().toISOString(), message: "Recorded a research slice.", level: "info" }],
    messages: [],
    usage: { day, requests: 0, promptTokens: 0, completionTokens: 0, spendCents: 0, errors: [], byModel: {} },
    settings: { sources: { buxme: { connected: false, reason: "Stripe not probed." }, drivenest: { connected: false, reason: "Shopify not probed." } } },
    vault: {},
    runs: [],
    calls: [],
  };
}

test("tool definitions cover the operational agent surface", () => {
  const names = TOOL_DEFINITIONS.map(item => item.function.name).sort();
  assert.deepEqual(names, [
    "get_delegated_work",
    "propose_delegated_work",
    "propose_pc_draft",
    "get_business_desk",
    "get_business_metrics",
    "get_business_workflows",
    "get_integrations",
    "get_system_health",
    "get_trading_status",
    "list_records",
    "list_tools",
    "propose_task",
    "read_page",
    "recall_memory",
    "remember_fact",
    "research_customers",
    "search_web",
    "review_inbox",
    "review_task",
    "run_work_tick",
    "save_draft",
    "suggest_workload",
  ].sort());
});

test("memory tools store and recall durable owner instructions", async () => {
  const state = baseState();
  const saved = JSON.parse(await executeTool("remember_fact", JSON.stringify({
    text: "Generating website agency revenue is the highest business priority.",
    kind: "priority",
  }), { state, env: {}, now: new Date() }));
  assert.equal(saved.ok, true);
  assert.equal(saved.saved, true);
  assert.equal(state.memory.length, 1);
  const recalled = JSON.parse(await executeTool("recall_memory", JSON.stringify({ query: "agency revenue" }), { state, env: {}, now: new Date() }));
  assert.equal(recalled.count, 1);
  assert.match(recalled.rows[0].text, /agency revenue/i);
});

test("memory survives a fresh app open against the same store", async () => {
  const { mkdtemp } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { createApp } = await import("../lib/app.mjs");
  const dir = await mkdtemp(join(tmpdir(), "jarvis-memory-persist-"));
  const access = { buxme: "required", userId: "demo-admin" };
  const first = createApp({ dataDir: dir, env: {}, now: () => Date.parse("2026-12-01T18:00:00Z") });
  await first.store.update("2026-12-01", state => {
    state.memory = [{ id: "m1", at: "2026-12-01T18:00:00.000Z", text: "Owner prefers Decatur agency leads first.", source: "owner" }];
  });
  const second = createApp({ dataDir: dir, env: {}, now: () => Date.parse("2026-12-01T19:00:00Z") });
  const desk = await (await second.handle(new Request("http://127.0.0.1/api/desk"), access)).json();
  assert.ok((desk.memory || []).some(item => /Decatur agency leads/i.test(item.text)));
  assert.equal(desk.persistence, "file");
});

test("a planned tick is not reported as a recorded hosted run", async () => {
  const state = baseState();
  state.settings.nextTickAt = "2026-12-03T18:00:00.000Z";
  state.settings.lastAutonomy = "2026-12-02T17:02:46.000Z";
  const planned = JSON.parse(await executeTool("get_system_health", "{}", { state, env: {}, now: new Date("2026-12-03T17:00:00Z") }));
  assert.equal(planned.autonomy.hostedSeen, false);
  assert.equal(planned.autonomy.lastHostedTick, null);
  state.settings.lastHostedTick = { at: "2026-12-03T17:15:00.000Z", via: "cron-secret" };
  const recorded = JSON.parse(await executeTool("get_system_health", "{}", { state, env: {}, now: new Date("2026-12-03T17:20:00Z") }));
  assert.equal(recorded.autonomy.hostedSeen, true);
  assert.equal(recorded.autonomy.lastHostedTick.via, "cron-secret");
});

test("read tools return live desk and integration facts without secrets", async () => {
  const state = baseState();
  const desk = JSON.parse(await executeTool("get_business_desk", "{}", {
    state,
    env: {},
    now: new Date(),
    fetchImpl: async () => ({ ok: false }),
  }));
  assert.equal(desk.ok, true);
  assert.equal(desk.desk.agency.answer.includes("waiting"), true);
  assert.equal(JSON.stringify(desk).includes("sk-"), false);

  const integrations = JSON.parse(await executeTool("get_integrations", "{}", {
    state,
    env: { SHOPIFY_ADMIN_TOKEN: "shpat_should_not_leak" },
    now: new Date(),
  }));
  assert.equal(integrations.ok, true);
  assert.equal(integrations.secretValuesIncluded, false);
  assert.equal(JSON.stringify(integrations).includes("shpat_"), false);

  const waiting = JSON.parse(await executeTool("list_records", JSON.stringify({ kind: "waiting" }), { state, env: {}, now: new Date() }));
  assert.equal(waiting.rows.length, 1);
  assert.equal(waiting.rows[0].title, "Reply from Sample Garage");
});

test("mutation tools propose tasks and save unsent drafts only", async () => {
  const state = baseState();
  const proposed = JSON.parse(await executeTool("propose_task", JSON.stringify({
    title: "Prepare DriveNest listing notes",
    business: "drivenest",
  }), { state, env: {}, now: new Date() }));
  assert.equal(proposed.ok, true);
  assert.equal(proposed.executed, false);
  assert.equal(state.tasks.at(-1).status, "proposed");

  const draft = JSON.parse(await executeTool("save_draft", JSON.stringify({
    business: "buxme",
    notes: "Owner said the weekly video theme is budgeting tips.",
    title: "Buxme video outline",
  }), { state, env: {}, now: new Date() }));
  assert.equal(draft.sent, false);
  assert.match(state.drafts.at(-1).body, /not sent/i);
});

test("think runs a tool round before answering business status", async () => {
  const state = baseState();
  const bodies = [];
  const result = await think({
    text: "What is the current status of my businesses?",
    state,
    env: { AI_GATEWAY_API_KEY: "test-key", JARVIS_DAILY_REQUEST_CAP: "10", JARVIS_BUSINESS_MODEL: "openai/gpt-4o-mini" },
    now: new Date(),
    toolCtx: {
      state,
      env: {},
      now: new Date(),
      fetchImpl: async () => ({ ok: false }),
      services: () => ({ aiGateway: { connected: true }, persistence: "file" }),
      ops: {},
    },
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      bodies.push(body);
      if (bodies.length === 1) {
        assert.ok(Array.isArray(body.tools));
        assert.ok(body.tools.some(tool => tool.function.name === "get_business_desk"));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{
              message: {
                role: "assistant",
                content: null,
                tool_calls: [{
                  id: "call_desk",
                  type: "function",
                  function: { name: "get_business_desk", arguments: "{}" },
                }],
              },
            }],
            usage: { prompt_tokens: 20, completion_tokens: 5 },
          }),
        };
      }
      assert.equal(body.messages.some(message => message.role === "tool"), true);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { role: "assistant", content: "Agency has one draft waiting. Buxme and DriveNest sources still need Guided setup." } }],
          usage: { prompt_tokens: 40, completion_tokens: 20 },
        }),
      };
    },
  });
  assert.equal(result.provider, "gateway");
  assert.deepEqual(result.toolsUsed, ["get_business_desk"]);
  assert.match(result.reply, /waiting/i);
  assert.equal(bodies.length, 2);
});
