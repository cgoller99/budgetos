import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { isJarvisOwnerSession, decideJarvisAdmin, JARVIS_ADMIN_EMAIL } from "../lib/buxmeAccess.mjs";

const id = "6d8b6c0e-1c1a-4a1e-9c2a-0b0e6d8b6c0e";

function allow(overrides = {}) {
  return decideJarvisAdmin({
    sessionUser: { id, email: JARVIS_ADMIN_EMAIL },
    authUser: { id, email: JARVIS_ADMIN_EMAIL },
    profile: { id, email: JARVIS_ADMIN_EMAIL },
    adminAuthorized: true,
    ...overrides,
  });
}

test("Jarvis admits only the confirmed admin user id", () => {
  assert.equal(allow().ok, true);
  assert.equal(allow().userId, id);
  assert.equal(decideJarvisAdmin({ adminAuthorized: true, sessionUser: { id, email: JARVIS_ADMIN_EMAIL } }).status, 403);
  assert.equal(allow({ adminAuthorized: false }).status, 403);
  assert.equal(allow({ authUser: { id, email: "other@example.com" } }).status, 403);
  assert.equal(allow({ sessionUser: { id, email: "other@example.com" }, authUser: { id, email: "other@example.com" } }).status, 403);
  assert.equal(allow({ authUser: { id: "other-user", email: JARVIS_ADMIN_EMAIL } }).status, 403);
  assert.equal(allow({ profile: { id: "other-user", email: JARVIS_ADMIN_EMAIL } }).status, 403);
  assert.equal(allow({ profile: null }).status, 403);
  assert.equal(decideJarvisAdmin({ sessionUser: null, adminAuthorized: true }).status, 401);
});

test("owner session eligibility remains separate from manager navigation", () => {
  assert.equal(isJarvisOwnerSession({ id: "owner-session", email: " ChristianGoller99@GMAIL.COM " }), true);
  for (const user of [null, { email: "christiangoller99@gmail.com" },
    { id: "other", email: "another-admin@example.com" }]) {
    assert.equal(isJarvisOwnerSession(user), false);
  }
});

test("Settings receives only the server boolean; both UIs hide guest/demo access and navigate in-app", () => {
  const ios = readFileSync(new URL("../../../components/native/ios/IosSettingsScreen.tsx", import.meta.url), "utf8");
  const web = readFileSync(new URL("../../../components/settings/SettingsContent.tsx", import.meta.url), "utf8");
  const page = readFileSync(new URL("../../../app/(authenticated)/settings/page.tsx", import.meta.url), "utf8");
  const server = readFileSync(new URL("../../../lib/jarvis/buxmeAdmin.ts", import.meta.url), "utf8");
  assert.match(page, /await verifyJarvisAdmin\(\)/);
  assert.match(page, /await verifyJarvisDriveNestNavigation\(\)/);
  const nav = server.slice(server.indexOf("export async function verifyJarvisDriveNestNavigation"));
  assert.match(nav, /isJarvisDriveNestSession\(user\)/);
  assert.match(nav, /jarvis_drivenest_members/);
  assert.match(nav, /member\.role === "manager" && member\.active === true/);
  assert.doesNotMatch(nav, /createSupabaseAdminClient/);
  assert.match(page, /<SettingsContent showJarvis=\{showJarvis\}/);
  assert.match(server, /import "server-only"/);
  assert.ok(server.indexOf("if (!isJarvisOwnerSession(user))") < server.indexOf("admin = createSupabaseAdminClient()"));
  for (const source of [ios, web]) {
    assert.doesNotMatch(source, /buxmeAccess|buxmeAdmin|christiangoller99/i);
    assert.match(source, /!isDemoMode/);
  }
  assert.match(web, /showJarvis && !!user\?\.id && isConfigured && !isDemoMode/);
  assert.match(web, /<IosSettingsScreen jarvisHref=\{jarvisHref\}/);
  assert.match(web, /<a href=\{jarvisHref\}/);
  assert.match(ios, /window\.location\.assign\(jarvisHref\)/);
});
