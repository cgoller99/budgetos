import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { shouldRun } from "../scripts/run-ai-breadth.mjs";
import { parseBreadthSpec } from "../lib/trading/breadthEngine.mjs";

test("the breadth study does not run outside the budgetos production build", () => {
  assert.equal(shouldRun({}), false);
  assert.equal(shouldRun({ VERCEL: "1", VERCEL_ENV: "preview", VERCEL_PROJECT_NAME: "budgetos" }), false);
  assert.equal(shouldRun({ VERCEL: "1", VERCEL_ENV: "production", VERCEL_PROJECT_NAME: "budgetos-lskx" }), false);
  assert.equal(shouldRun({ VERCEL: "1", VERCEL_ENV: "production", VERCEL_PROJECT_NAME: "budgetos" }), true);
});

test("the breadth study stays inside the remaining allowance and does not place an order", () => {
  const source = readFileSync(new URL("../scripts/run-ai-breadth.mjs", import.meta.url), "utf8");
  const build = readFileSync(new URL("../../../package.json", import.meta.url), "utf8");
  assert.equal(source.includes("placeLiveOrder"), false);
  assert.equal(source.includes("aiPaperDesign"), true);
  assert.equal(source.includes("aiPaperStudy"), true);
  assert.equal(source.includes("RUN_CAP_CENTS = 140"), true);
  assert.equal(source.includes("ai_paper_v5"), true);
  assert.equal(source.includes("aiPaperBreadthRevision"), true);
  assert.equal(source.includes("43.74"), false);
  assert.equal(source.includes("18168"), false);
  assert.equal(build.includes("run-ai-breadth.mjs"), true);
  assert.equal(build.includes("run-breadth-local.mjs"), false);
  const missing = parseBreadthSpec('{"unavailable":"news"}');
  assert.equal(missing.unavailable, "news");
});
