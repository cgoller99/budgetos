import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAiTeamSnapshot } from "@/lib/ai-team/snapshot";
import { signalsFromAiTeamSnapshot } from "@/lib/ai-team/signalExtraction";
import { prioritizeAutonomousSignals } from "@/lib/ai-team/autonomousPriorities";
import { getVercelOidcToken, getVercelOidcTokenSync } from "@vercel/oidc";
import { createApp } from "../../../../apps/jarvis/lib/app.mjs";
import { authorizeJarvisCron } from "../../../../apps/jarvis/lib/githubOidc.mjs";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store, max-age=0" };
const jarvis = createApp({
  dataDir: process.env.JARVIS_DATA_DIR || (process.env.VERCEL === "1" ? "/tmp/jarvis" : undefined),
});
async function agencyInbox() {
  try {
    return await jarvis.collectInbox("hosted");
  } catch {
    return { connected: false, reason: "Inbox check failed.", created: 0, duplicates: 0, drafts: [], sent: false };
  }
}
/** About every 15 minutes. The inbox check does not repeat the listing search. The day tick does one slice, then stores the finish. Priority notes stay read-only. Nothing is sent. */
export async function GET(request: Request) {
  const allowed = await authorizeJarvisCron(request, process.env);
  if (!allowed.ok) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  }
  // A second caller in the same 15-minute slot (Vercel plus GitHub Actions) should cost one store read, not an OIDC exchange, an inbox pull and a tick.
  try {
    const peek = await jarvis.peekHostedTick({ trigger: allowed.via });
    if (peek.action === "skip") {
      return NextResponse.json({ enabled: false, skipped: true, early: true, duplicate: peek.duplicate === true, note: peek.note, slot: peek.slot }, { headers });
    }
  } catch { /* fall through to the full path, which re-checks under the lock */ }
  try {
    const token = (await getVercelOidcToken())?.trim() || getVercelOidcTokenSync()?.trim();
    if (token) process.env.VERCEL_OIDC_TOKEN = token;
  } catch { /* gateway may still use AI_GATEWAY_API_KEY */ }
  const inbox = await agencyInbox();
  let tick: Record<string, unknown> = { skipped: true, note: "Autonomy tick was not attempted." };
  try {
    tick = await jarvis.runDayTick({ trigger: allowed.via });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    tick = { skipped: true, note: message.slice(0, 200) };
  }
  if (process.env.JARVIS_PRIORITY_CRON_ENABLED !== "true") {
    return NextResponse.json({ enabled: false, mode: "disabled", inbox, tick }, { headers });
  }
  try {
    const snapshot = await getAiTeamSnapshot(createSupabaseAdminClient());
    const priorities = prioritizeAutonomousSignals(signalsFromAiTeamSnapshot(snapshot));
    console.info("[cron/jarvis-priorities] evaluation", { count: priorities.length,
      topIds: priorities.slice(0, 5).map((p) => p.id), unavailableSources: snapshot.unavailableSources });
    return NextResponse.json({ enabled: true, mode: "proposal_only", generatedAt: snapshot.generatedAt,
      priorityCount: priorities.length, topIds: priorities.slice(0, 5).map((p) => p.id),
      unavailableSources: snapshot.unavailableSources, inbox, tick }, { headers });
  } catch (error) {
    console.error("[cron/jarvis-priorities] evaluation failed", error);
    return NextResponse.json({ error: "Priority evaluation failed.", inbox, tick }, { status: 503, headers });
  }
}
