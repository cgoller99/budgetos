import assert from "node:assert/strict";
import test from "node:test";
import { claimRunTicket, ticketShape } from "../lib/runTicket.mjs";

const token = "a".repeat(64);
const env = { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-role-secret" };

test("a run ticket must be 64 hex characters and is claimed once", async () => {
  assert.equal(ticketShape("short"), false);
  assert.equal(ticketShape(token), true);
  let calls = 0;
  const claimed = await claimRunTicket(token, env, async (url, options) => {
    calls += 1;
    assert.equal(String(url).includes("service-role-secret"), false);
    assert.equal(options.headers.apikey, "service-role-secret");
    assert.equal(options.method, "PATCH");
    return { ok: true, json: async () => [{ token }] };
  });
  assert.equal(claimed, true);
  assert.equal(calls, 1);
  const missed = await claimRunTicket(token, env, async () => ({ ok: true, json: async () => [] }));
  assert.equal(missed, false);
  const skipped = await claimRunTicket("nope", env, async () => { throw new Error("should not fetch"); });
  assert.equal(skipped, false);
});
