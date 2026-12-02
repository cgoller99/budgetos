import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { shouldRun } from "../scripts/run-ai-design.mjs";

test("the design study does not run outside the budgetos production build", () => {
  assert.equal(shouldRun({}), false);
  assert.equal(shouldRun({ VERCEL: "1", VERCEL_ENV: "preview", VERCEL_PROJECT_NAME: "budgetos" }), false);
  assert.equal(shouldRun({ VERCEL: "1", VERCEL_ENV: "production", VERCEL_PROJECT_NAME: "budgetos-lskx" }), false);
  assert.equal(shouldRun({ VERCEL: "1", VERCEL_ENV: "production", VERCEL_PROJECT_NAME: "budgetos" }), true);
});

test("the design study keeps the old results and does not place an order", () => {
  const source = readFileSync(new URL("../scripts/run-ai-design.mjs", import.meta.url), "utf8");
  assert.equal(source.includes("placeLiveOrder"), false);
  assert.equal(source.includes("aiPaperStudy"), true);
  assert.equal(source.includes("RUN_CAP_CENTS = 150"), true);
  assert.equal(source.includes("1702"), false);
  assert.equal(source.includes("43.74"), false);
});
