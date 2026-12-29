import glass from "../../../lib/jarvis/glass.json";
import { getVercelOidcToken, getVercelOidcTokenSync } from "@vercel/oidc";
import { createApp } from "../../../apps/jarvis/lib/app.mjs";
import { dashboardAssets, mountJarvis } from "../../../apps/jarvis/lib/mount.mjs";
import { verifyJarvisAdmin, verifyJarvisDriveNestMember } from "../../../lib/jarvis/buxmeAdmin";
import { DRIVENEST_MEMBER_ID } from "../../../apps/jarvis/lib/buxmeAccess.mjs";
import { handleDriveNestOperations } from "../../../apps/jarvis/lib/drivenest-operations.mjs";

import { equityPriceDisplay } from "../../../apps/jarvis/lib/trading/equityPriceDisplay.mjs";

void dashboardAssets.length;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const jarvis = createApp({
  dataDir: process.env.JARVIS_DATA_DIR || (process.env.VERCEL === "1" ? "/tmp/jarvis" : undefined),
});

const SHARE_PATH = /^\/jarvis\/share\/([A-Za-z0-9_-]{43})$/;
/** Shell assets must load even when the session cookie is delayed in iOS WebView. */
const PUBLIC_ASSET = /^\/jarvis\/(app\.js|app\.css|voice-commands\.mjs|realtime-voice\.mjs|hologram\.mjs|silence\.wav|trading\.js|trading\.css)$/;
/** HTML shell must load without admin auth so boot can show diagnostics instead of a blank redirect. */
const PUBLIC_SHELL = /^\/jarvis\/?(index\.html|trading(?:\.html)?)?$/;
const SOFT_SESSION = /^\/jarvis\/api\/(session|health)$/;

async function refreshOidc() {
  try {
    const token = (await getVercelOidcToken())?.trim();
    if (token) {
      process.env.VERCEL_OIDC_TOKEN = token;
      return;
    }
  } catch {
    /* Fall through to a token the platform already placed on the process. */
  }
  try {
    const token = getVercelOidcTokenSync()?.trim();
    if (token) process.env.VERCEL_OIDC_TOKEN = token;
  } catch {
    /* API key or a later request can still authorize the gateway. */
  }
}

async function adminWithin(ms = 8000) {
  try {
    return await Promise.race([
      verifyJarvisAdmin(),
      new Promise<{ ok: false; status: 401; error: string }>(resolve => {
        setTimeout(() => resolve({ ok: false, status: 401, error: "Buxme sign-in timed out. Retry." }), ms);
      }),
    ]);
  } catch {
    return { ok: false as const, status: 503, error: "Buxme sign-in is unavailable right now." };
  }
}

async function handle(request: Request) {
  await refreshOidc();
  const pathname = new URL(request.url).pathname;
  const method = request.method.toUpperCase();
  if (SHARE_PATH.test(pathname) && (method === "GET" || method === "HEAD")) {
    if (await verifyJarvisDriveNestMember()) return handleDriveNestOperations(request, { userId: DRIVENEST_MEMBER_ID, role: "manager" });
    const share = pathname.match(SHARE_PATH);
    return mountJarvis(request, jarvis, "/jarvis", { shareToken: share?.[1] });
  }
  if (PUBLIC_ASSET.test(pathname) && (method === "GET" || method === "HEAD")) {
    return mountJarvis(request, jarvis, "/jarvis", { publicAsset: true });
  }
  // Branch restricted identities BEFORE any owner shell, session, or application handler.
  const owner = await adminWithin();
  if (!owner.ok && owner.status === 403 && await verifyJarvisDriveNestMember()) {
    return handleDriveNestOperations(request, { userId: DRIVENEST_MEMBER_ID, role: "manager" });
  }
  if (owner.ok && (pathname === "/jarvis/drivenest" || pathname === "/jarvis/api/drivenest-workspace" || pathname.startsWith("/jarvis/api/drivenest-workspace/"))) { return handleDriveNestOperations(request, { userId: owner.userId, role: "owner" }); }
  if (PUBLIC_SHELL.test(pathname) && (method === "GET" || method === "HEAD")) {
    const headers = { "Cache-Control": "private, no-store", "X-Frame-Options": "DENY", "Content-Type": "text/html; charset=utf-8", "Referrer-Policy": "no-referrer" };
    if (!owner.ok) {
      return new Response('<meta name="viewport" content="width=device-width,initial-scale=1"><main style="font:18px system-ui;padding:12%">Owner access required. <a href="/login?redirect=/jarvis">Sign in to Buxme</a> or <a href="/jarvis">retry</a>.</main>', { status: owner.status, headers });
    }
    return new Response(method === "HEAD" ? null : glass.html, { headers });
  }

  if (SOFT_SESSION.test(pathname) && method === "GET") {
    const admin = owner;
    if (admin.ok) {
      return mountJarvis(request, jarvis, "/jarvis", { buxme: "required", userId: admin.userId });
    }
    if (pathname.endsWith("/api/session")) {
      return new Response(JSON.stringify({
        authenticated: false,
        product: "jarvis",
        buxme: true,
        error: admin.error,
        status: admin.status,
      }), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    return mountJarvis(request, jarvis, "/jarvis", { publicAsset: true });
  }
  const admin = owner;
  if (!admin.ok) return denied(request, admin.status, admin.error);
  if (pathname === "/jarvis/api/trading/stock-prices") return equityPriceDisplay(request);
  return mountJarvis(request, jarvis, "/jarvis", { buxme: "required", userId: admin.userId });
}

function denied(request: Request, status: number, error: string) {
  const url = new URL(request.url);
  const api = url.pathname.startsWith("/jarvis/api");
  if (!api) {
    const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Jarvis</title><link rel="stylesheet" href="/jarvis/app.css"></head><body><main class="login"><section class="card"><p class="kicker">Jarvis</p><h1>Sign-in needed</h1><p class="muted">${escapeHtml(error)}</p><p><a href="/login?redirect=/jarvis">Sign in to Buxme</a></p><p><a href="/jarvis">Retry Jarvis</a></p></section></main></body></html>`;
    return new Response(body, {
      status,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function escapeHtml(value: string) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const HEAD = handle;
