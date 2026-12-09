import assert from "node:assert/strict";
import test from "node:test";
import { calculateDate, describeNow, parseIsoDate } from "../lib/datemath.mjs";
import { memoriesForPrompt, recentOwnerText, think, toolOutputOk } from "../lib/brain.mjs";
import { executeTool } from "../lib/tools.mjs";

// Every expected value below was worked out by hand from a calendar, not copied from the code's output.
// 8 Dec 2026 is a Tuesday.

test("calendar arithmetic gives hand-checked answers", () => {
  assert.equal(calculateDate({ op: "weekday_of", date: "2026-12-08" }).weekday, "Tuesday");
  assert.equal(calculateDate({ op: "days_between", from: "2026-12-08", to: "2026-12-20" }).days, 12);
  assert.equal(calculateDate({ op: "days_between", from: "2026-12-20", to: "2026-12-08" }).days, -12);
  const thirty = calculateDate({ op: "add_days", from: "2026-12-08", days: 30 });
  assert.equal(thirty.date, "2027-01-07");
  assert.equal(thirty.weekday, "Thursday");
  assert.equal(calculateDate({ op: "add_days", from: "2028-02-28", days: 1 }).date, "2028-02-29");
  assert.equal(calculateDate({ op: "add_days", from: "2027-02-28", days: 1 }).date, "2027-03-01");
  assert.equal(calculateDate({ op: "days_between", from: "2026-03-07", to: "2026-03-09" }).days, 2, "US clocks change on 8 Mar 2026; whole days must not drift");
});

test("business days skip weekends and only the holidays that are listed", () => {
  assert.equal(calculateDate({ op: "add_business_days", from: "2026-12-04", days: 1 }).date, "2026-12-07");
  assert.equal(calculateDate({ op: "add_business_days", from: "2026-12-08", days: 5 }).date, "2026-12-15");
  assert.equal(calculateDate({ op: "add_business_days", from: "2026-12-07", days: -1 }).date, "2026-12-04");
  const plain = calculateDate({ op: "add_business_days", from: "2026-12-23", days: 3 });
  assert.equal(plain.date, "2026-12-28", "Wed 23rd: Thu 24, Fri 25, Mon 28 when no holiday is listed");
  assert.match(plain.note, /No holidays were listed/);
  const holiday = calculateDate({ op: "add_business_days", from: "2026-12-23", days: 3, holidays: ["2026-12-25"] });
  assert.equal(holiday.date, "2026-12-29");
});

test("next weekday respects include_from", () => {
  assert.equal(calculateDate({ op: "next_weekday", from: "2026-12-08", weekday: "Friday" }).date, "2026-12-11");
  assert.equal(calculateDate({ op: "next_weekday", from: "2026-12-08", weekday: "tuesday" }).date, "2026-12-15");
  assert.equal(calculateDate({ op: "next_weekday", from: "2026-12-08", weekday: "Tuesday", include_from: true }).date, "2026-12-08");
});

test("bad input is refused instead of guessed", () => {
  assert.equal(parseIsoDate("2026-02-30"), null);
  assert.equal(parseIsoDate("12/08/2026"), null);
  assert.equal(calculateDate({ op: "add_days", from: "2026-02-30", days: 1 }).ok, false);
  assert.equal(calculateDate({ op: "add_days", from: "2026-12-08", days: 1.5 }).ok, false);
  assert.equal(calculateDate({ op: "next_weekday", from: "2026-12-08", weekday: "Funday" }).ok, false);
  assert.equal(calculateDate({ op: "nonsense" }).ok, false);
});

test("the clock the model sees is Eastern time, not UTC", () => {
  assert.match(describeNow(new Date("2026-12-09T01:23:00Z")), /Tuesday 2026-12-08, 20:23 Eastern/);
  assert.match(describeNow(new Date("2026-12-09T04:30:00Z")), /Tuesday 2026-12-08, 23:30 Eastern/, "04:30 UTC is still the 8th in New York");
  assert.equal(calculateDate({ op: "today" }, new Date("2026-12-09T04:30:00Z")).date, "2026-12-08");
});

test("tool output counts as success only when it says so", () => {
  assert.equal(toolOutputOk(JSON.stringify({ ok: true })), true);
  assert.equal(toolOutputOk(JSON.stringify({ ok: false, error: "x" })), false);
  assert.equal(toolOutputOk("not json"), false);
  assert.equal(toolOutputOk(JSON.stringify({ truncated: true, preview: '{"ok":false,"error":"long' })), false);
  assert.equal(toolOutputOk(JSON.stringify({ truncated: true, preview: '{"ok":true,"rows":[' })), true);
});

function memoryFixture() {
  const target = { id: "m-target", text: "Maple Street Garage quote is due in 10 business days.", kind: "note" };
  const filler = Array.from({ length: 12 }, (_, i) => ({ id: `m-${i}`, text: `Unrelated reminder number ${i} about the weekly newsletter.`, kind: "note" }));
  return [target, ...filler];
}

test("a follow-up question still finds the note named two turns ago", () => {
  const memory = memoryFixture();
  const messages = [
    { role: "user", content: "Tell me about Maple Street Garage." },
    { role: "assistant", content: "They are a prospect." },
    { role: "user", content: "and when is that due?" },
  ];
  const alone = memoriesForPrompt(memory, "and when is that due?").map(item => item.id);
  assert.ok(!alone.includes("m-target"), "the follow-up alone has no topic words");
  const withContext = memoriesForPrompt(memory, "and when is that due?", 8, recentOwnerText(messages)).map(item => item.id);
  assert.equal(withContext[0], "m-target");
});

function scripted(responses, seen) {
  let index = 0;
  return async (_url, options) => {
    seen.push(JSON.parse(options.body));
    const message = responses[Math.min(index, responses.length - 1)];
    index += 1;
    return { ok: true, status: 200, json: async () => ({ choices: [{ message }], usage: { prompt_tokens: 50, completion_tokens: 20 } }) };
  };
}

function conversationState(extra = {}) {
  return { tasks: [], leads: [], drafts: [], logs: [], messages: [], memory: [], vault: {}, runs: [], calls: [], settings: { sources: {} }, ...extra };
}

const env = { AI_GATEWAY_API_KEY: "test-key", JARVIS_DAILY_REQUEST_CAP: "20" };
const when = new Date("2026-12-09T01:23:00Z");

test("a new conversation gives the model the date and the retrieved follow-up note", async () => {
  const seen = [];
  const state = conversationState({
    memory: memoryFixture(),
    messages: [
      { role: "user", content: "Tell me about Maple Street Garage." },
      { role: "assistant", content: "They are a prospect." },
    ],
  });
  const result = await think({
    text: "and when is that due?",
    state,
    env,
    now: when,
    fetchImpl: scripted([{ role: "assistant", content: "In ten business days." }], seen),
    toolCtx: null,
  });
  assert.equal(result.reply, "In ten business days.");
  const system = seen[0].messages[0].content;
  assert.match(system, /Tuesday 2026-12-08, 20:23 Eastern/);
  assert.match(system, /Maple Street Garage quote is due in 10 business days/);
});

test("tool outcomes are reported from what the tools actually returned", async () => {
  const seen = [];
  const state = conversationState();
  const calls = [
    { id: "c1", type: "function", function: { name: "calculate_date", arguments: JSON.stringify({ op: "add_business_days", from: "2026-12-08", days: 5 }) } },
    { id: "c2", type: "function", function: { name: "calculate_date", arguments: JSON.stringify({ op: "add_days", from: "2026-02-30", days: 1 }) } },
  ];
  const result = await think({
    text: "What date is five business days from today, and what is a day after 30 February?",
    state,
    env,
    now: when,
    fetchImpl: scripted([
      { role: "assistant", content: null, tool_calls: calls },
      { role: "assistant", content: "Tuesday 15 December. There is no 30 February." },
    ], seen),
    toolCtx: { state, env: {}, now: when, fetchImpl: async () => ({ ok: false }), services: () => ({}), ops: {} },
  });
  assert.deepEqual(result.toolResults, [{ name: "calculate_date", ok: true }, { name: "calculate_date", ok: false }]);
  const toolMessages = seen[1].messages.filter(item => item.role === "tool");
  assert.equal(JSON.parse(toolMessages[0].content).date, "2026-12-15");
  assert.equal(JSON.parse(toolMessages[1].content).ok, false);
});

test("calculate_date runs through the tool executor with the app clock", async () => {
  const state = conversationState();
  const out = JSON.parse(await executeTool("calculate_date", JSON.stringify({ op: "today" }), { state, env: {}, now: when }));
  assert.equal(out.date, "2026-12-08");
  assert.equal(out.weekday, "Tuesday");
});
