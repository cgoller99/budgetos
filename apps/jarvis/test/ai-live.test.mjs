import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { acceptChoice, parseModelChoices, shouldRun } from "../scripts/run-ai-live.mjs";

test("the study does not run without a production login", () => {
  assert.equal(shouldRun({}), false);
  assert.equal(shouldRun({ VERCEL: "1", VERCEL_ENV: "preview", VERCEL_PROJECT_NAME: "budgetos" }), false);
  assert.equal(shouldRun({ VERCEL: "1", VERCEL_ENV: "production", VERCEL_PROJECT_NAME: "workspace" }), false);
  assert.equal(shouldRun({ VERCEL: "1", VERCEL_ENV: "production", VERCEL_PROJECT_NAME: "budgetos" }), true);
  assert.equal(shouldRun({ AI_GATEWAY_API_KEY: "present" }), true);
});

test("a model choice outside the training menu becomes cash", () => {
  const rows = [
    { strategy: "momentum", kind: "long", eligible: true },
    { strategy: "mean_reversion", kind: "long", eligible: false },
  ];
  const parsed = parseModelChoices(JSON.stringify({
    choices: [
      { symbol: "BTCUSDT", strategy: "momentum", risk: 0.01, reason: "training profit factor" },
      { symbol: "ETHUSDT", strategy: "invented", risk: 9, reason: "no" },
      { symbol: "SOLUSDT", strategy: "mean_reversion", risk: 0.005, reason: "weak" },
    ],
  }), new Set(["BTCUSDT", "ETHUSDT", "SOLUSDT"]));
  assert.equal(parsed.length, 3);
  assert.deepEqual(acceptChoice(parsed[0], rows), {
    strategy: "momentum",
    kind: "long",
    risk: 0.01,
    accepted: true,
    reason: "training profit factor",
  });
  assert.equal(acceptChoice(parsed[1], rows).strategy, "cash");
  assert.equal(acceptChoice(parsed[2], rows).accepted, false);
  assert.equal(acceptChoice(parsed[2], rows).strategy, "cash");
});

test("a cut-off reply still keeps the complete choices", () => {
  const text = "{\"choices\":["
    + "{\"symbol\":\"BTCUSDT\",\"strategy\":\"trend_following\",\"risk\":0.005,\"reason\":\"larger sample\"},"
    + "{\"symbol\":\"ETHUSDT\",\"strategy\":\"momentum\",\"risk\":0.01,\"reason\":\"eligible\"},"
    + "{\"symbol\":\"SOLUSDT\",\"strategy\":\"breakout\",\"risk\":0.005,\"reason\":\"cut";
  const parsed = parseModelChoices(text, new Set(["BTCUSDT", "ETHUSDT", "SOLUSDT"]));
  assert.deepEqual(parsed.map(row => row.symbol), ["BTCUSDT", "ETHUSDT"]);
  assert.equal(parsed[1].strategy, "momentum");
  assert.equal(parsed[1].risk, 0.01);
});

test("the study script cannot place an order and keeps the ceilings", async () => {
  const source = await readFile(new URL("../scripts/run-ai-live.mjs", import.meta.url), "utf8");
  assert.equal(source.includes("placeLiveOrder"), false);
  assert.equal(source.includes("RUN_CAP_CENTS = 200"), true);
  assert.equal(source.includes("realMoney: false"), true);
  assert.equal(source.includes("DAILY_SPEND_CEILING_CENTS"), true);
  assert.equal(source.includes("MONTHLY_SPEND_CEILING_CENTS"), true);
});
