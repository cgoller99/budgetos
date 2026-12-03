import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { authorizeJarvisCron } from "../lib/githubOidc.mjs";

const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = await exportJWK(publicKey);
jwk.kid = "test-key";
jwk.alg = "RS256";
const jwks = createLocalJWKSet({ keys: [jwk] });

function request(token) {
  return new Request("https://buxme.co/api/cron/jarvis-priorities", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

async function token(claims) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer("https://token.actions.githubusercontent.com")
    .setAudience("https://buxme.co")
    .setExpirationTime("2m")
    .sign(privateKey);
}

test("the cron route accepts the shared secret or this repository's tick workflow", async () => {
  const secret = await authorizeJarvisCron(request("stored-secret"), { CRON_SECRET: "stored-secret" });
  assert.equal(secret.via, "cron-secret");
  const scheduled = await token({
    repository: "cgoller99/budgetos",
    workflow_ref: "cgoller99/budgetos/.github/workflows/jarvis-autonomy-tick.yml@refs/heads/main",
    event_name: "schedule",
  });
  const oidc = await authorizeJarvisCron(request(scheduled), {}, { jwks });
  assert.equal(oidc.via, "github-oidc");
  const fork = await token({
    repository: "someone/budgetos",
    workflow_ref: "someone/budgetos/.github/workflows/jarvis-autonomy-tick.yml@refs/heads/main",
    event_name: "schedule",
  });
  assert.equal((await authorizeJarvisCron(request(fork), {}, { jwks })).ok, false);
  const pull = await token({
    repository: "cgoller99/budgetos",
    workflow_ref: "cgoller99/budgetos/.github/workflows/jarvis-autonomy-tick.yml@refs/pull/1/merge",
    event_name: "pull_request",
  });
  assert.equal((await authorizeJarvisCron(request(pull), {}, { jwks })).ok, false);
  assert.equal((await authorizeJarvisCron(request(""), { CRON_SECRET: "stored-secret" })).ok, false);
  const route = await readFile(new URL("../../../app/api/cron/jarvis-priorities/route.ts", import.meta.url), "utf8");
  const workflow = await readFile(new URL("../../../.github/workflows/jarvis-autonomy-tick.yml", import.meta.url), "utf8");
  assert.match(route, /authorizeJarvisCron/);
  assert.match(route, /trigger: allowed\.via/);
  const schedules = JSON.parse(await readFile(new URL("../../../vercel.json", import.meta.url), "utf8"));
  assert.equal(schedules.crons, undefined);
  assert.equal(schedules.schedules.paychecks.schedule, "0 6 * * *");
  assert.equal(schedules.schedules.paychecks.requestMethod, "GET");
  assert.equal(schedules.schedules["jarvis-priorities"].schedule, "*/15 * * * *");
  assert.equal(schedules.schedules["jarvis-priorities"].path, "/api/cron/jarvis-priorities");
  assert.equal(schedules.schedules["jarvis-priorities"].requestMethod, "GET");
  assert.match(workflow, /id-token: write/);
  assert.match(workflow, /audience=https:\/\/buxme\.co/);
  assert.doesNotMatch(workflow, /exit 0/);
});
