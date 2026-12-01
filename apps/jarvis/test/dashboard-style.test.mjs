import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("the dashboard layout fits a phone viewport", async () => {
  const css = await readFile(new URL("../public/app.css", import.meta.url), "utf8");
  assert.match(css, /100dvh/);
  assert.match(css, /safe-area-inset-top/);
  assert.match(css, /safe-area-inset-bottom/);
  assert.match(css, /safe-area-inset-left/);
  assert.match(css, /button\.exit/);
  assert.match(css, /--jarvis-height/);
  assert.match(css, /\.dock/);
  assert.match(css, /overflow: hidden/);
  const script = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(script, /function leaveJarvis/);
  assert.match(script, /Close Jarvis and return to Buxme/);
  assert.match(script, /return "\/dashboard"/);
  const shell = await readFile(new URL("../../../components/admin/AdminShell.tsx", import.meta.url), "utf8");
  assert.match(shell, /href: "\/jarvis\?return=\/admin", label: "JARVIS"/);
  assert.match(shell, /aria-label="Admin"/);
  const page = await readFile(new URL("../lib/mount.mjs", import.meta.url), "utf8");
  assert.match(page, /viewport-fit=cover/);
  assert.doesNotMatch(page, /apple-mobile-web-app-capable/);
});
