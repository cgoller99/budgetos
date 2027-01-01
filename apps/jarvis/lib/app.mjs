import {dailyVideo} from './daily-video.mjs';
import {revenueWork,recordRevenueWork} from './revenue-work.mjs';
import {ownerNotes} from './owner-notes.mjs';
import {validApprovedNote,boundMemory} from './approved-memory.mjs';
import {delegatedWork} from './continuity.mjs';
import {delegation} from './delegation-api.mjs'
import {purchaseReview} from './purchase-review.mjs'
import {businessOps} from './business-ops.mjs';
import {scheduleDailyBusinessReview} from './daily-private-work.mjs';
import {reasonDaily} from './daily-reasoning.mjs';
import {proactiveReview,recordProactiveReview} from './proactive.mjs'
import {review as reviewDraft,privateMedia} from './review.mjs'
import {ownerNotices} from './owner-notices.mjs'
import {prefs,reminders} from './phase4.mjs'
import {draft} from './draft.mjs'
import {relay} from './relay.mjs'
import {marketingReview} from './marketing-review.mjs'
import {glassChat} from './glassChat.mjs';
import {inspectPrivateObjective,dispatchPrivateObjective} from './private-objective.mjs';
import {ledger,hydrate,report} from './trading/ledger.mjs';
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  authConfigured,
  clearCookie,
  clientHeaderOk,
  issueSession,
  originAllowed,
  passwordsMatch,
  readSession,
  sessionCookie,
  sessionSecret,
} from "./auth.mjs";
import { commandFrom, connectionFor, gatewayCredential, memoriesForPrompt, think } from "./brain.mjs";
import { gatewayHeaders } from "./gatewayAuth.mjs";
import {
  REALTIME_MODEL,
  estimateRealtimeCents,
  mintRealtimeClientSecret,
  realtimeInstructions,
  realtimeProtocols,
  realtimeSocketUrl,
  semanticSessionConfig,
  sessionAllowance,
  usageFromRealtimeEvent,
} from "./realtimeVoice.mjs";
import { inboxConnection, pickupDelay, pullAgencyInbox } from "./inbox.mjs";
import { applyDialResults, approveQuote, claimCalls, dialClaimed, recordProviderStatus } from "./calls.mjs";
import { answerFromRecords, businessDesk, briefing, ingestAgencyReply, recordOperatorRun, rememberSkip } from "./operator.mjs";
import { applyDiscovery, chooseWork, clearRetry, dueRetries, prepareUnsentOffers, releaseCopyrightOnly, rememberRetry, searchBusinesses, searchRoute } from "./discover.mjs";
import { nextResearch } from "./places.mjs";
import { HOSTED_BREADTH_BUDGET_MS, hostedDecision } from "./hostedTick.mjs";
import { assessResearch, DAILY_RESEARCH_TARGET, deliverOutreach, outreachStatus, probeRedis, probeResend, probeTwilio, readBuxme, readShopify, rememberSources, researchNote } from "./sources.mjs";
import { applyVault, publicIntegrations, saveVault } from "./vault.mjs";
import { advanceAutonomy, prepareAgencyDemos, publicNotices } from "./planner.mjs";
import { previewDocument, previewForToken, sharePreview } from "./preview.mjs";
import { salesStatus, salesDraft, approveSalesConcept, salesPreviewForToken, salesConceptDocument, sendSalesOutreach } from "./salesDesk.mjs";
import { estimateSpeechCents, modelChain, openUsage, recordSpend, recordSpendAlerts, releaseSpend, routeJarvisTurn, spendCeiling } from "./routing.mjs";
import { createRedisStore } from "./redisStore.mjs";
import { createSupabaseStore, supabaseCredentials } from "./supabaseStore.mjs";
import { pullGmailBridge } from "./gmailBridge.mjs";
import { BUSINESSES, createStore, defaultGates } from "./store.mjs";
import { createLimiter } from "./limits.mjs";
import { commitApprovedSandbox } from "./gitGate.mjs";
import { beginWorker, createTask, finishWorker, produceTaskResult, reviewTask, suggestTasks } from "./worker.mjs";
import { createTradingStore, pushActivity } from "./trading/state.mjs";
import { breadthPublic, durableBreadth, preferBreadth } from "./trading/breadthForward.mjs";
import { demoPaperCycle, ingestMarkets, runPaperTick, runResearchPass, tradingDashboardModel } from "./trading/engine.mjs";
import { EQUITY_SYMBOLS, ISOLATION_NOTE } from "./trading/constants.mjs";
import { fetchEquityPack } from "./trading/marketData.mjs";
import { applyEquityBook } from "./trading/equityBook.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");
const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });

function dayKey(now) {
  return DAY.format(now);
}

function tradingActivity(day, breadth, env, now) {
  const settings = day?.settings || {};
  const tasks = Array.isArray(day?.tasks) ? day.tasks : [];
  const usage = openUsage(day?.usage, now);
  const ceiling = spendCeiling(env);
  const hosted = settings.lastHostedTick || null;
  const models = Object.entries(usage.byModel || {}).map(([name, row]) => ({
    name,
    costCents: Number.isFinite(Number(row?.cents)) ? Number(row.cents) : null,
    requests: Number(row?.requests) || 0,
    errors: Number(row?.errors) || 0,
    recorded: true,
  }));
  return {
    recorded: Boolean(hosted || settings.lastAutonomy || breadth?.lastCheckAt),
    current: breadth?.lastCheckAt ? breadth.status || "checked" : "No trading check is recorded in this store.",
    note: breadth?.note || null,
    lastHostedTick: hosted,
    lastAutonomy: settings.lastAutonomy || null,
    nextTickAt: settings.nextTickAt || null,
    nextTickLabel: settings.nextTickAt
      ? "Recorded by the last tick as the next planned run. It is not itself a completed run."
      : "No next run is recorded.",
    schedule: "Planned, not a recorded run: Vercel calls the hosted tick about every 15 minutes. GitHub Actions at minutes 5, 20, 35, and 50 is only a backup.",
    tasks: {
      completed: tasks.filter(task => task.status === "completed").length,
      failed: tasks.filter(task => task.status === "failed").length,
      blocked: tasks.filter(task => task.status === "blocked").length,
      recent: tasks.slice(-8).reverse().map(task => ({
        id: task.id,
        title: task.title || "Untitled task",
        status: task.status,
        at: task.updatedAt || task.reviewedAt || task.createdAt || null,
        error: task.error ? String(task.error).slice(0, 240) : null,
        attempts: Number(task.attempts) || 0,
        model: typeof task.model === "string" ? task.model : null,
        recorded: true,
      })),
    },
    errors: (usage.errors || []).slice(-5).map(error => (
      typeof error === "string" ? error : String(error?.message || error?.error || "Recorded error").slice(0, 240)
    )),
    spend: {
      dayCents: usage.spendCents,
      monthCents: usage.monthSpendCents,
      dayCeilingCents: ceiling.cents,
      monthCeilingCents: ceiling.monthlyCents,
      byModel: models,
      tradingCents: breadth?.aiSpendCents || 0,
      recorded: true,
    },
    market: breadth?.lastProbe || null,
  };
}

function modelRoutes(env) {
  const routes = {};
  for (const kind of ["routine", "coding", "research", "business"]) {
    try { routes[kind] = modelChain(kind, env); }
    catch { routes[kind] = []; }
  }
  const ceiling = spendCeiling(env);
  try { routes.conversation = routeJarvisTurn({ text: "How are you", mode: "chat", env, ceilingCents: ceiling.cents, monthCeilingCents: ceiling.monthlyCents }).models; }
  catch { routes.conversation = []; }
  try { routes.reasoning = routeJarvisTurn({ text: "Decide the architecture", mode: "chat", env, spentCents: 0, ceilingCents: ceiling.cents, monthCeilingCents: ceiling.monthlyCents }).models; }
  catch { routes.reasoning = []; }
  try { routes.background = routeJarvisTurn({ text: "Draft the weekly note", mode: "task", env, kind: "routine" }).models; }
  catch { routes.background = []; }
  return routes;
}

export function redisCredentials(env = {}) {
  const url = String(env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || "").trim();
  const token = String(env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || "").trim();
  return url && token ? { url, token } : null;
}

function neuralSpeechAllowed(env, cred, link) {
  // Default ON when AI Gateway is connected. Set JARVIS_ENABLE_NEURAL_SPEECH=0 to force browser speech.
  if (String(env.JARVIS_ENABLE_NEURAL_SPEECH ?? "").trim() === "0") return false;
  return Boolean(cred?.token && link?.connected);
}

function speechEngine(env, headers) {
  const cred = gatewayCredential(env, headers);
  const link = connectionFor(env, {}, new Date(), headers);
  return neuralSpeechAllowed(env, cred, link) ? "neural" : "browser";
}

function memoryNote(value) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!text || text.length > 500) return { error: "Memory must be 1 to 500 characters." };
  if (/(sk-|api[_ -]?key|secret|password|bearer |private key|service_role)/i.test(text)) {
    return { error: "That note looks like a credential. Jarvis will not store it." };
  }
  return { text };
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      ...extra,
    },
  });
}

function services(env, headers, storeMode = "file") {
  const link = connectionFor(env, {}, new Date(), headers);
  const cred = gatewayCredential(env, headers);
  return {
    aiGateway: {
      configured: Boolean(cred.token),
      spendAuthorized: link.cap?.authorized === true,
      connected: link.connected === true,
      auth: cred.source || "none",
      spendNote: link.connected ? `Up to ${link.cap.cap} model requests per day via ${cred.source || "gateway"}.` : link.reason,
      routes: modelRoutes(env),
      requiredEnv: ["JARVIS_DAILY_REQUEST_CAP"],
    },
    redis: {
      configured: Boolean(redisCredentials(env)),
      requiredEnv: ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"],
      note: "Optional. BudgetOS Supabase is preferred for Jarvis memory.",
    },
    github: {
      configured: Boolean(env.GITHUB_TOKEN?.trim() || env.GH_TOKEN?.trim()),
      requiredEnv: ["GITHUB_TOKEN"],
      note: "Presence of a token is not a pull request. Nothing is pushed from this screen.",
    },
    speech: {
      browser: true,
      neural: neuralSpeechAllowed(env, cred, link),
      realtime: neuralSpeechAllowed(env, cred, link),
      note: neuralSpeechAllowed(env, cred, link)
        ? "Neural British voice (fable) speaks typed replies. Live conversation uses semantic turn detection, renews its own session, and stops at the daily and monthly AI ceilings."
        : "Neural voice needs AI Gateway (OIDC on Vercel or AI_GATEWAY_API_KEY). Device British speech is the fallback. Set JARVIS_ENABLE_NEURAL_SPEECH=0 only to force browser speech.",
    },
    repository: {
      configured: Boolean(env.JARVIS_REPO_ROOT?.trim()),
      requiredEnv: ["JARVIS_REPO_ROOT"],
      note: "Read-only file search. Buxme production is not modified.",
    },
    buxmeMetrics: {
      configured: Boolean(env.STRIPE_SECRET_KEY?.trim()),
      requiredEnv: ["STRIPE_SECRET_KEY"],
      note: "Reads the active Stripe subscription count only. Customer records are not stored. App Store downloads stay unconnected, and the existing daily video is not posted again.",
    },
    drivenestStore: {
      configured: Boolean(env.SHOPIFY_ADMIN_TOKEN?.trim()),
      requiredEnv: ["SHOPIFY_ADMIN_TOKEN"],
      note: "Reads the existing Shopify store unungx-1m.myshopify.com. Supplier cost is not in the store, so margin stays unknown until a supplier quote is on file.",
    },
    git: {
      localCommit: env.JARVIS_ALLOW_GIT === "1",
      push: env.JARVIS_ALLOW_GIT_PUSH === "1",
      pullRequest: env.JARVIS_ALLOW_PULL_REQUEST === "1",
      sandbox: Boolean(env.JARVIS_SANDBOX_REPO?.trim()),
      note: "Git runs only in a repository whose toplevel is JARVIS_SANDBOX_REPO, and only after confirmation.",
    },
    auth: { configured: authConfigured(env), requiredEnv: ["JARVIS_OWNER_PASSWORD", "JARVIS_SESSION_SECRET"] },
    inbox: { ...inboxConnection(env), ...pickupDelay(new Date()), requiredEnv: ["RESEND_API_KEY", "JARVIS_AGENCY_INBOX"] },
    spendCeiling: (() => {
      const ceiling = spendCeiling(env);
      const dollars = (cents) => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2));
      const alerts = (ceiling.alerts || []).map(cents => `$${cents / 100}`).join(", ");
      const note = `AI spend stops at $${dollars(ceiling.cents)} per day and $${dollars(ceiling.monthlyCents)} per month. Target $${dollars(ceiling.targetCents)} per day.${alerts ? ` Monthly alerts at ${alerts}.` : ""}${ceiling.reason ? ` ${ceiling.reason}` : ""}`;
      return {
        cents: ceiling.cents,
        monthlyCents: ceiling.monthlyCents,
        targetCents: ceiling.targetCents,
        ok: ceiling.ok,
        ignored: ceiling.ignored === true,
        alerts: ceiling.alerts || [],
        note,
      };
    })(),
    persistence: storeMode === "supabase"
      ? { mode: "supabase", configured: true, requiredEnv: ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"], note: "Conversations, tasks, approvals, research, and memory are stored in the existing BudgetOS database and survive restarts." }
      : storeMode === "redis"
        ? { mode: "redis", configured: true, requiredEnv: ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"], note: "Conversations, tasks, approvals, and logs are stored in Redis and survive a restart." }
        : { mode: "file", configured: false, requiredEnv: ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"], note: "This process is on local disk only. Production should use the BudgetOS Supabase jarvis_state row. Jarvis does not create a database." },
  };
}

async function readJson(request,maxLength=1_000_000) {
  const text = await request.text();
  if (!text) return {};
  if (text.length > maxLength) throw Object.assign(new Error("Request is too large."), { status: 413 });
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid JSON");
    return body;
  } catch (error) {
    if (error.status) throw error;
    throw Object.assign(new Error("Invalid JSON"), { status: 400 });
  }
}

function safeUrl(value) {
  if (!value) return "";
  try {
    const url = new URL(String(value));
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString().slice(0, 300);
  } catch {
    return null;
  }
}

export function createApp(options = {}) {
  const env = options.env ?? process.env;
  const dataDir = options.dataDir ?? env.JARVIS_DATA_DIR ?? join(root, "data");
  const nowFn = options.now ?? (() => Date.now());
  const fetchImpl = options.fetchImpl ?? fetch;
  const redis = redisCredentials(env);
  const database = supabaseCredentials(env);
  const store = options.store ?? (database
    ? createSupabaseStore({ url: database.url, key: database.key, fetchImpl })
    : redis
      ? createRedisStore({ url: redis.url, token: redis.token, fetchImpl })
      : createStore(dataDir));
  const bridgeStore = options.gmailBridgeStore ?? (database && store.mode === "supabase" && env.JARVIS_GMAIL_BRIDGE_ENABLED === "true"
    ? createSupabaseStore({url:database.url,key:database.key,fetchImpl,id:"agency-gmail-bridge-v1"}) : null);
  async function pullInbox(live,seen,now,previous,force=false) {
    let direct;
    try { direct=await pullAgencyInbox({env:live,fetchImpl,seen}); }
    catch(error){if(!bridgeStore)throw error;}
    if(direct?.connected || !bridgeStore)return direct;
    return pullGmailBridge({queue:bridgeStore,day:dayKey(now),seen,now,previous,force});
  }
  const dailyQueue = database && store.mode==='supabase' && env.JARVIS_DAILY_PRIVATE_WORK==='true' ? createSupabaseStore({...database,fetchImpl,id:'delegations-v1',readCacheMs:0}) : null;
  const books = database ? ledger(database,fetchImpl) : null;
  const tradingDir = options.tradingDir ?? join(dataDir, "trading");
  const tradingStore = options.tradingStore ?? createTradingStore({ directory: tradingDir, now: nowFn });
  const limiter = options.limiter ?? createLimiter({ fetchImpl, now: nowFn });
  const execFileImpl = options.execFileImpl;
  let failOnce = options.failOnce ?? null;
  let requestHeaders = null;

  function secure(request) {
    return request.url.startsWith("https:") || env.VERCEL === "1";
  }

  function session(request) {
    const password = env.JARVIS_OWNER_PASSWORD?.trim() ?? "";
    const secret = sessionSecret(env, password);
    return readSession(request.headers.get("cookie"), secret, nowFn());
  }

  function actorFor(request, access) {
    if (access?.buxme === "required") {
      return typeof access.userId === "string" && access.userId ? { role: "owner", userId: access.userId, source: "buxme" } : null;
    }
    return session(request);
  }

  async function guard(request, { auth = true, mutate = false, bucket = "api", limit = 60, windowMs = 60_000, access = null } = {}) {
    if (mutate && (!originAllowed(request) || !clientHeaderOk(request))) {
      return json({ error: "This action must come from the Jarvis dashboard." }, 403);
    }
    const decision = await limiter.allow({
      key: `${bucket}:${request.headers.get("x-jarvis-ip") || "local"}`,
      limit: Number(env[`JARVIS_${bucket.toUpperCase()}_LIMIT`] ?? limit),
      windowMs,
      env,
    });
    if (!decision.allowed) return json({ error: "Too many requests. Wait and try again." }, 429);
    if (auth && !actorFor(request, access)) return json({ error: "Sign in to Jarvis first." }, 401);
    return null;
  }

  function remember(state, content, meta) {
    state.messages.push({
      id: randomUUID(),
      role: "assistant",
      content,
      at: new Date(nowFn()).toISOString(),
      source: meta.source,
      provider: meta.provider ?? "",
      model: meta.model ?? "",
      kind: meta.kind ?? "",
      error: meta.error ?? "",
      attempted: meta.attempted ?? [],
      toolsUsed: meta.toolsUsed ?? [],
    });
    if (state.messages.length > 80) state.messages.splice(0, state.messages.length - 80);
  }

  async function fulfillAutonomyTask(task) {
    const now = new Date(nowFn());
    const today = dayKey(now);
    if (/Continue United States research/i.test(task.title)) {
      const current = await store.read(today);
      const live = applyVault(env, current.vault);
      const prior = current.settings?.sources?.research;
      const priorExamined = prior?.day === today ? Number(prior.examined) || 0 : 0;
      if (priorExamined >= DAILY_RESEARCH_TARGET) {
        let offers = [];
        await store.update(today, state => {
          offers = prepareUnsentOffers(state, now, 3);
          const priorResearch = state.settings?.sources?.research;
          rememberSources(state, {
            ...(state.settings?.sources || {}),
            research: {
              ...(priorResearch || {}),
              day: today,
              examined: priorExamined,
              note: `Listing search is paused after ${priorExamined} public listings. The daily target is ${DAILY_RESEARCH_TARGET}. Saved prospects are being turned into unsent offers. Nothing was contacted.`,
            },
          }, now);
        });
        const text = `Listing search is paused after ${priorExamined} public listings. Prepared ${offers.length} unsent offer${offers.length === 1 ? "" : "s"}. Nothing was contacted.`;
        return { result: { handler: "research", source: "notes", text, externalSideEffects: [] }, usage: null, model: "notes" };
      }
      const plan = nextResearch(current, 3);
      const prefer = (current.leads ?? []).filter(lead => /lists no website/i.test(`${lead.evidence || ""} ${lead.note || ""}`)).map(lead => lead.sourceId);
      const retries = dueRetries(current, now, 1);
      const areas = retries.length ? retries : plan.places.slice(0, 2);
      const found = await searchRoute({ areas, now, fetchImpl, deadline: Date.now() + 12000, prefer });
      const examined = priorExamined + (Number(found?.scanned) || 0);
      const evidence = assessResearch({
        prospects: found?.prospects || [],
        shop: current.settings?.sources?.drivenest || {},
        buxme: current.settings?.sources?.buxme || {},
        env: live,
      });
      await store.update(today, state => {
        if (found?.areas?.length || found?.prospects?.length || found?.checked?.length || found?.error) {
          applyDiscovery(state, found, { area: found.areas?.join(", ") || areas[0], now });
        }
        for (const area of found?.retry ?? []) rememberRetry(state, area, now);
        for (const area of found?.areas ?? []) clearRetry(state, area);
        if (found?.advanced) state.settings.researchCursor = (plan.cursor + found.advanced) % plan.count;
        const nextPlace = nextResearch({ settings: { researchCursor: state.settings.researchCursor || 0 } }, 1).places[0];
        const discovered = (state.leads ?? []).filter(lead => lead.business === "website-agency" && lead.stage === "discovered" && lead.contacted !== true).length;
        rememberSources(state, {
          ...(state.settings?.sources || {}),
          buxme: state.settings?.sources?.buxme || { connected: false, reason: "Buxme sources were not refreshed in this research pass." },
          drivenest: state.settings?.sources?.drivenest || { connected: false, reason: "DriveNest sources were not refreshed in this research pass." },
          outreach: state.settings?.sources?.outreach || outreachStatus(live),
          research: {
            day: today,
            examined,
            prospects: (state.leads ?? []).filter(lead => lead.business === "website-agency").length,
            discovered,
            successful: evidence.successful,
            vexora: evidence.vexora.ok === true,
            note: researchNote(examined, found?.areas || areas, nextPlace, evidence),
          },
          gmail: state.settings?.connections?.gmail,
          redis: state.settings?.connections?.redis,
          resend: state.settings?.connections?.resend,
          twilio: state.settings?.connections?.twilio,
          shopify: state.settings?.connections?.shopify,
          stripe: state.settings?.connections?.stripe,
        }, now);
      });
      const verdict = evidence.successful ? "Usable evidence is recorded." : "This pass is not a successful research result.";
      const text = `Hosted research examined ${examined} listings toward ${areas.join(", ")}. ${found?.prospects?.length || 0} prospect note(s) saved this pass. ${verdict} ${evidence.vexora.reason} ${evidence.drivenest.reason} ${evidence.buxme.reason} Nothing was contacted.`;
      return { result: { handler: "research", source: "route", text, externalSideEffects: [] }, usage: null, model: "notes" };
    }
    if (/Qualify (next agency prospects|saved prospects)/i.test(task.title)) {
      let demos = [];
      let offers = [];
      await store.update(today, state => {
        demos = prepareAgencyDemos(state, now, 3);
        offers = prepareUnsentOffers(state, now, 3);
      });
      const text = demos.length || offers.length
        ? `Prepared ${offers.length} unsent offer${offers.length === 1 ? "" : "s"} and ${demos.length} unsent demo${demos.length === 1 ? "" : "s"}. No email was sent.`
        : "No new agency offers were needed. Open discovered leads already have drafts or none are waiting.";
      return { result: { handler: "agency-demo", source: "notes", text, externalSideEffects: [] }, usage: null, model: "notes" };
    }
    return null;
  }

  async function executeWorker() {
    const day = dayKey(new Date(nowFn()));
    let begun = { claimed: [], ownedLock: false, skipped: [], blocked: [], recovered: [] };
    await store.update(day, state => {
      begun = beginWorker(state, { env, now: nowFn });
    });
    const outcomes = [];
    let usage = (await store.read(day)).usage;
    for (const task of begun.claimed) {
      try {
        if (failOnce === `${task.id}:${task.attempts}`) throw new Error("Injected failure before completion.");
        const special = await fulfillAutonomyTask(task);
        const produced = special || await produceTaskResult(task, {
          env,
          repoRoot: env.JARVIS_REPO_ROOT,
          dataDir,
          fetchImpl,
          usage,
          now: new Date(nowFn()),
          headers: requestHeaders,
        });
        if (produced.usage) usage = produced.usage;
        outcomes.push({ id: task.id, ok: true, result: produced.result, model: produced.model, usage: produced.usage });
      } catch (error) {
        if (error.usage) usage = error.usage;
        outcomes.push({ id: task.id, ok: false, error: String(error.message ?? error).slice(0, 300), usage: error.usage });
      }
    }
    failOnce = null;
    let finished = { completed: [], failed: [], drafts: [] };
    await store.update(day, current => {
      finished = finishWorker(current, outcomes, { now: nowFn, ownedLock: begun.ownedLock });
      if (usage) current.usage = usage;
    });
    return { ...finished, blocked: begun.blocked, recovered: begun.recovered, skipped: begun.skipped };
  }

  function adoptState(target, source) {
    for (const key of Object.keys(source || {})) target[key] = source[key];
  }

  async function persistWorking(working, day) {
    await store.update(day, current => {
      for (const key of [
        "messages", "tasks", "leads", "drafts", "logs", "usage", "settings", "vault",
        "runs", "calls", "inbox", "previews", "quotes", "reports", "issues", "notifications", "memory",
      ]) {
        if (working[key] !== undefined) current[key] = working[key];
      }
    });
  }

  async function converse(state, text, { voice = false } = {}) {
    const clean = String(text ?? "").trim();
    if (!clean || clean.length > 2000) throw Object.assign(new Error("Message must be 1 to 2000 characters."), { status: 400 });
    state.messages.push({ id: randomUUID(), role: "user", content: clean, at: new Date(nowFn()).toISOString() });
    const command = commandFrom(clean);
    if (command?.type === "worker") throw Object.assign(new Error("Run the worker from the worker route."), { status: 400 });
    if (command?.type === "task") {
      const task = createTask(state, { title: command.title }, env);
      remember(state, `I saved “${task.title}” as proposal ${task.id}. I have not started it. Approve it before I work on it.`, { source: "queue" });
    } else if (command?.type === "approve" || command?.type === "reject") {
      const task = reviewTask(state, command.id, command.type === "approve" ? "approved" : "rejected");
      const reply = command.type === "approve"
        ? `Approved ${task.id}. I still have not executed it. Say “run worker” when you want the next safe step.`
        : `Rejected ${task.id}. Nothing was executed.`;
      remember(state, reply, { source: "queue" });
    } else {
      const recorded = answerFromRecords(clean, state, new Date(nowFn()));
      if (recorded) {
        remember(state, recorded, { source: "records" });
        return state.messages.at(-1);
      }
      const day = dayKey(new Date(nowFn()));
      const thought = await think({
        text: clean,
        state,
        env,
        fetchImpl,
        now: new Date(nowFn()),
        headers: requestHeaders,
        mode: voice ? "voice" : "chat",
        toolCtx: {
          state,
          env,
          fetchImpl,
          now: new Date(nowFn()),
          headers: requestHeaders,
          storeMode: store.mode,
          services: () => services(env, requestHeaders, store.mode),
          ops: {
            tradingDashboard: async () => tradingDashboardModel(await tradingStore.read()),
            researchArea: async area => {
              const now = new Date(nowFn());
              const today = dayKey(now);
              state.settings ??= {};
              const repeat = state.settings.discoveryArea === area
                && state.settings.lastDiscoveryDay === today
                && state.settings.lastDiscoveryOk !== false;
              let found = null;
              if (!repeat) {
                try {
                  found = await searchBusinesses({
                    area,
                    now,
                    fetchImpl,
                    prefer: (state.leads ?? [])
                      .filter(lead => /lists no website/i.test(`${lead.evidence || ""} ${lead.note || ""}`))
                      .map(lead => lead.sourceId),
                  });
                } catch {
                  found = { prospects: [], scanned: 0, industry: "", error: "The business search did not respond. No prospects were invented." };
                }
              }
              state.settings.discoveryArea = area;
              if (found) applyDiscovery(state, found, { area, now });
              return {
                area,
                repeated: Boolean(repeat && !found),
                report: state.reports?.at(-1) ?? null,
                prospects: (found?.prospects || []).slice(0, 8).map(item => ({
                  name: item.name,
                  industry: item.industry,
                  evidence: item.evidence,
                })),
              };
            },
            runDayTick: async (opts = {}) => {
              await persistWorking(state, day);
              const result = await runDayTick({ force: opts?.force === true });
              adoptState(state, await store.read(day));
              return result;
            },
            collectInbox: async trigger => {
              await persistWorking(state, day);
              const result = await collectInbox(trigger || "chat-tool");
              adoptState(state, await store.read(day));
              return result;
            },
          },
        },
      });
      state.usage = thought.usage;
      remember(state, thought.reply, {
        source: thought.source,
        provider: thought.provider,
        model: thought.model,
        kind: thought.kind,
        error: thought.error ?? "",
        attempted: thought.attempted,
        toolsUsed: thought.toolsUsed ?? [],
      });
    }
    return state.messages.at(-1);
  }

  function spoken(messages) {
    const last = messages.at(-1) ?? {};
    return {
      reply: last.content ?? "",
      provider: last.provider ?? "",
      model: last.model ?? "",
      kind: last.kind ?? "",
      source: last.source ?? "",
      error: last.error || null,
      attempted: last.attempted ?? [],
      connected: last.source === "gateway",
      messages,
      speak: { text: last.content ?? "", engine: speechEngine(env, requestHeaders) },
    };
  }

  /**
   * @param {Request} request
   * @param {{ buxme?: string, userId?: string, shareToken?: string, publicAsset?: boolean } | null} [access]
   */
  async function handle(request, access = null) {
    // Read only the JSONB fields needed by each dashboard view. Full reads
    // remain available for conversation, worker operations and all writes.
    const dashboardState = paths => {
      const day = dayKey(new Date(nowFn()));
      return typeof store.readSelected === "function"
        ? store.readSelected(day, paths)
        : store.read(day);
    };
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const buxme = access?.buxme === "required";
    requestHeaders = request.headers;
    function visibleServices() {
      const body = services(env, request.headers, store.mode);
      if (buxme && access.userId) body.auth = { configured: true, source: "buxme", requiredEnv: [] };
      return body;
    }
    try {
      if (typeof access?.shareToken === "string") {
        const headers = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
        if (request.method !== "GET" && request.method !== "HEAD") return new Response("Not found.", { status: 404, headers });
        if (path !== `/share/${access.shareToken}`) return new Response("Not found.", { status: 404, headers });
        const sharedState = await store.read(dayKey(new Date(nowFn())));
        const concept = salesPreviewForToken(sharedState.previews, access.shareToken);
        const shared = concept || previewForToken(sharedState.previews, access.shareToken);
        if (!shared) return new Response("That preview is not available.", { status: 404, headers });
        return new Response(request.method === "HEAD" ? null : concept ? salesConceptDocument(concept) : previewDocument(shared), {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "X-Robots-Tag": "noindex",
            "Referrer-Policy": "no-referrer",
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
          },
        });
      }
      if (path === "/api/health" && request.method === "GET") {
        return json({
          ok: true,
          product: "jarvis",
          separateFrom: "buxme",
          time: new Date(nowFn()).toISOString(),
          authConfigured: authConfigured(env),
          persistence: store.mode,
        });
      }
      if (path === "/api/session" && request.method === "GET") {
        return json({ authenticated: Boolean(actorFor(request, access)), product: "jarvis", buxme });
      }
      if (path === "/api/session" && request.method === "POST") {
        const blocked = await guard(request, { auth: false, mutate: true, bucket: "login", limit: 8, windowMs: 15 * 60_000, access });
        if (blocked) return blocked;
        if (buxme) return json({ error: "Jarvis uses your Buxme admin session." }, 403);
        if (!authConfigured(env)) {
          return json({ error: "Set JARVIS_OWNER_PASSWORD to at least 10 characters, and JARVIS_SESSION_SECRET to at least 16 characters in production." }, 503);
        }
        const body = await readJson(request);
        const password = String(body.password ?? "");
        if (!passwordsMatch(password, env.JARVIS_OWNER_PASSWORD.trim())) return json({ error: "Incorrect password." }, 401);
        const secret = sessionSecret(env, password);
        if (!secret) return json({ error: "Set JARVIS_SESSION_SECRET to at least 16 characters before production sign-in." }, 503);
        return json({ authenticated: true }, 200, { "Set-Cookie": sessionCookie(issueSession(secret, nowFn()), secure(request)) });
      }
      if (path === "/api/session" && request.method === "DELETE") {
        const blocked = await guard(request, { auth: false, mutate: true, bucket: "login", limit: 20, windowMs: 60_000, access });
        if (blocked) return blocked;
        if (buxme) return json({ authenticated: Boolean(actorFor(request, access)), buxme: true });
        return json({ authenticated: false }, 200, { "Set-Cookie": clearCookie(secure(request)) });
      }
      const previewPath = path.match(/^\/preview\/([0-9a-f-]{36})$/);
      if (previewPath && (request.method === "GET" || request.method === "HEAD")) {
        if (!actorFor(request, access)) return new Response("Sign in to Buxme first.", { status: 401, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
        const current = await store.read(dayKey(new Date(nowFn())));
        const preview = (current.previews ?? []).find(item => item.id === previewPath[1]);
        if (!preview) return new Response("That preview is not on this server.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
        return new Response(request.method === "HEAD" ? null : previewDocument(preview), {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
          },
        });
      }
      if (path === "/trading" || path === "/trading.html") {
        return serveStatic("/trading.html");
      }
      if (!path.startsWith("/api/")) return serveStatic(path);

      const read = request.method === "GET" || request.method === "HEAD";
      const blocked = await guard(request, { mutate: !read, bucket: read ? "read" : "write", limit: read ? 300 : 60, access });
      if (blocked) return blocked;

      if (path.startsWith("/api/trading")) {
        if (request.method === "GET" && path === "/api/trading/books") {
          if(!books)return json({error:"Paper ledger unavailable"},503);
          return json(report(await books.load(dayKey(new Date(nowFn())))));
        }
        if (request.method === "GET" && path === "/api/trading/state") {
          let trading;
          try {
            trading = await tradingStore.read();
          } catch (error) {
            if (!(error instanceof SyntaxError)) throw error;
            // Do not reset or fabricate a paper ledger when its saved JSON is invalid.
            return json({
              error: "Saved paper trading state could not be read. No records were changed.",
              code: "paper_state_invalid",
            }, 503);
          }
          const model = tradingDashboardModel(trading);
          let worker = { recorded: false, note: "No autonomy store was read." };
          try {
            const day = await store.read(dayKey(new Date(nowFn())));
            const breadth = preferBreadth(trading.breadthForward, day.settings?.breadthForward);
            if (breadth && breadth !== trading.breadthForward) model.breadthForward = breadthPublic(breadth);
            worker = tradingActivity(day, model.breadthForward, env, new Date(nowFn()));
          } catch (error) {
            worker = { recorded: false, note: "The autonomy store could not be read.", error: String(error.message || error).slice(0, 180) };
          }
          return json({
            ...model,
            worker,
            isolation: ISOLATION_NOTE,
            realMoneyEnabled: false,
          });
        }
        if (request.method === "POST" && path === "/api/trading/ingest") {
          const result = await ingestMarkets({ store: tradingStore, fetchImpl });
          return json({ ok: true, errors: result.data.errors, fetchedAt: result.data.fetchedAt, paperOnly: true });
        }
        if (request.method === "POST" && path === "/api/trading/research") {
          const result = await runResearchPass({ store: tradingStore, fetchImpl });
          let equityResearch = null;
          try {
            const preview = await tradingStore.read();
            const focus = EQUITY_SYMBOLS[(Number(preview.equityFocusIndex) || 0) % EQUITY_SYMBOLS.length];
            const pack = await fetchEquityPack({ fetchImpl, now: new Date(nowFn()), focus });
            const updated = await tradingStore.update(current => {
              current.equityResearchDay = "";
              applyEquityBook(current, pack, new Date(nowFn()), { trade: false });
            });
            equityResearch = updated.equityResearch;
          } catch (error) {
            equityResearch = { ok: false, error: String(error.message || error).slice(0, 180) };
          }
          return json({
            ok: true,
            bars: result.bars,
            rankings: result.rankings,
            walkForward: result.walkForward,
            equityResearch,
            paperOnly: true,
            realMoney: false,
          });
        }
        if (request.method === "POST" && path === "/api/trading/tick") {
          const result = await runPaperTick({ store: tradingStore, fetchImpl, now: new Date(nowFn()) });
          const trading = await tradingStore.read();
          return json({ ...result, dashboard: tradingDashboardModel(trading) });
        }
        if (request.method === "POST" && path === "/api/trading/demo") {
          const result = await demoPaperCycle({ store: tradingStore, fetchImpl });
          return json({ ok: true, ...result, realMoney: false });
        }
        if (request.method === "POST" && path === "/api/trading/control") {
          const body = await readJson(request);
          if(books)await books.control(dayKey(new Date(nowFn())),body);
          const trading = await tradingStore.update(current => {
            for (const book of [current.portfolio, current.equityPortfolio].filter(Boolean)) {
              if (body.paused === true || body.paused === false) book.paused = body.paused;
              if (body.emergencyStop === true) book.emergencyStop = true;
              if (body.emergencyStop === false && body.resume === true) {
                book.emergencyStop = false;
                book.paused = false;
              }
            }
            pushActivity(current, current.portfolio.emergencyStop
              ? "Emergency stop engaged on the crypto and US equity paper books."
              : current.portfolio.paused ? "Both paper books paused." : "Paper trading controls updated.");
          });
          return json({ ok: true, dashboard: tradingDashboardModel(trading), realMoneyEnabled: false });
        }
        return json({ error: "Unknown trading route." }, 404);
      }
      if (request.method === "GET" && path === "/api/services") return json({ services: visibleServices() });
      if (request.method === "GET" && path === "/api/status") {
        const state = await dashboardState([
          "tasks", "leads", "drafts", "messages", "usage",
          "settings.gates", "settings.sources", "settings.lastAutonomy",
          "settings.nextTickAt", "settings.tickLockUntil", "settings.lastHostedTick",
          "settings.lastHostedResult", "settings.hostedResults",
        ]);
        const research = state.settings?.sources?.research ?? null;
        const lastAutonomy = state.settings?.lastAutonomy ?? null;
        const nextTickAt = state.settings?.nextTickAt ?? null;
        return json({
          services: visibleServices(),
          counts: {
            tasks: state.tasks.length,
            proposed: state.tasks.filter(task => task.status === "proposed").length,
            approved: state.tasks.filter(task => task.status === "approved").length,
            running: state.tasks.filter(task => task.status === "running").length,
            completed: state.tasks.filter(task => task.status === "completed").length,
            failed: state.tasks.filter(task => task.status === "failed").length,
            blocked: state.tasks.filter(task => task.status === "blocked").length,
            rejected: state.tasks.filter(task => task.status === "rejected").length,
            leads: state.leads.length,
            drafts: state.drafts.length,
            messages: state.messages.length,
            waiting: state.drafts.filter(draft => draft.status === "needs-christian").length,
          },
          connection: connectionFor(env, state.usage, new Date(nowFn()), request.headers),
          usage: openUsage(state.usage, new Date(nowFn())),
          gates: state.settings.gates,
          lastError: state.usage?.errors?.at(-1) ?? null,
          persistence: store.mode,
          autonomy: {
            nextTickAt,
            nextTickLabel: nextTickAt
              ? "Recorded by the last tick as the next planned run. It is not itself a completed run."
              : "No next run is recorded.",
            lastAutonomy,
            tickLockUntil: state.settings?.tickLockUntil ?? null,
            research,
            hostedSeen: Boolean(state.settings?.lastHostedTick || lastAutonomy),
            hostedWorker: state.settings?.lastHostedTick ?? null,
            hostedResult: state.settings?.lastHostedResult ?? null,
            hostedResults: (Array.isArray(state.settings?.hostedResults) ? state.settings.hostedResults : []).slice(-8).map(item => ({
              at: item.at,
              via: item.via,
              slot: item.slot || null,
              finished: item.finished === true,
              durationMs: Number.isFinite(item.durationMs) ? item.durationMs : null,
              recoveredMissed: Number.isInteger(item.recoveredMissed) ? item.recoveredMissed : 0,
              researchSuccessful: item.researchSuccessful === true,
              sent: false,
            })),
            schedule: "Planned, not a recorded run: Vercel calls the hosted tick about every 15 minutes. GitHub Actions at minutes 5, 20, 35, and 50 is only a backup.",
            note: state.settings?.lastHostedTick
              ? "A hosted tick is recorded. Later clock times are the plan, not extra completed runs."
              : lastAutonomy
                ? "A signed-in work pass is recorded. No hosted worker run is recorded in this store."
                : "No hosted tick is recorded. CRON_SECRET is optional. The schedule can also authenticate with this repository's GitHub token.",
          },
        });
      }
      if (path === "/api/sales" || path.startsWith("/api/sales/")) {
        if (!buxme || !access?.userId) return json({error:"Owner sign-in required."},401);
        const day = dayKey(new Date(nowFn()));
        if (request.method === "GET" && path === "/api/sales") {
          const state = await store.read(day);
          return json(salesStatus(state,env));
        }
        const target = path.match(/^\/api\/sales\/([0-9a-f-]{36})\/(draft|concept|approve|send)$/);
        if (!target) return json({error:"Unknown sales route."},404);
        const [,id,action]=target;
        if (request.method === "GET" && (action === "draft" || action === "concept")) {
          const state=await store.read(day);
          const d=salesDraft(state,id);
          if(action==="concept") return new Response(salesConceptDocument(d.preview),{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Robots-Tag":"noindex","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"}});
          return json({subject:d.subject,text:d.text,lead:d.row,mail:salesStatus(state,env).mail});
        }
        if(request.method==="POST" && action==="approve"){
          const body=await readJson(request);let result;
          await store.update(day,state=>{result=approveSalesConcept(state,id,body,new Date(nowFn()))});
          return json(result);
        }
        if(request.method==="POST" && action==="send"){
          const body=await readJson(request);
          const result=await sendSalesOutreach({store,env,fetchImpl,now:()=>new Date(nowFn()),id,body});
          return json(result,result.providerAccepted?200:502);
        }
        return json({error:"Method not allowed."},405);
      }
      if (request.method === "POST" && path === "/api/glass/chat") {
        if (!buxme || !access?.userId) return json({error:"Owner sign-in required."},401);
        const body = await readJson(request);
        const result = await glassChat({owner:access.userId,body,store,env,fetchImpl,headers:request.headers,now:()=>new Date(nowFn()),
          statusStore:id=>database?createSupabaseStore({...database,fetchImpl,id,readCacheMs:0}):store,
          services:()=>services(env,request.headers,store.mode),
          ops:{privateObjectiveStatus:args=>inspectPrivateObjective({...args,queue:database?createSupabaseStore({...database,fetchImpl,id:'delegations-v1',readCacheMs:0}):store,owner:access.userId,env,now:new Date(nowFn())}),dispatchPrivateObjective:args=>dispatchPrivateObjective({...args,queue:database?createSupabaseStore({...database,fetchImpl,id:'delegations-v1',readCacheMs:0}):store,owner:access.userId,env,now:new Date(nowFn())}),tradingDashboard:async()=>tradingDashboardModel(await tradingStore.read()),delegatedWork:args=>delegatedWork({...args,store:database?createSupabaseStore({...database,fetchImpl,id:'delegations-v1',readCacheMs:0}):store,owner:access.userId,day:dayKey(new Date(nowFn())),now:nowFn()})}});
        return json(result);
      }
      if (request.method === "GET" && path === "/api/chat") {
        const state = await dashboardState(["messages", "usage"]);
        return json({ messages: state.messages, connection: connectionFor(env, state.usage, new Date(nowFn()), request.headers) });
      }
      if (request.method === "POST" && (path === "/api/chat" || path === "/api/voice/turn")) {
        const body = await readJson(request);
        const text = path === "/api/voice/turn" ? body.transcript : body.text;
        const clean = String(text ?? "").trim();
        if (commandFrom(clean)?.type === "worker") {
          if (!clean || clean.length > 2000) return json({ error: "Message must be 1 to 2000 characters." }, 400);
          await store.update(dayKey(new Date(nowFn())), state => {
            state.messages.push({ id: randomUUID(), role: "user", content: clean, at: new Date(nowFn()).toISOString() });
          });
          const report = await executeWorker();
          const reply = `Worker finished. Completed ${report.completed.length}, blocked ${report.blocked.length}, failed ${report.failed.length}. No external account was changed.`;
          const result = await store.update(dayKey(new Date(nowFn())), state => {
            remember(state, reply, { source: "queue" });
          });
          return json(spoken(result.messages));
        }
        const day = dayKey(new Date(nowFn()));
        const working = await store.read(day);
        await converse(working, text, { voice: path === "/api/voice/turn" });
        const result = await store.update(day, current => {
          for (const key of [
            "messages", "tasks", "leads", "drafts", "logs", "usage", "settings", "vault",
            "runs", "calls", "inbox", "previews", "quotes", "reports", "issues", "notifications", "memory",
          ]) {
            if (working[key] !== undefined) current[key] = working[key];
          }
        });
        return json(spoken(result.messages));
      }
      if (request.method === "GET" && path === "/api/voice/diagnostics") {
        const day = dayKey(new Date(nowFn()));
        const current = await store.read(day);
        const cred = gatewayCredential(env, request.headers);
        const usage = openUsage(current.usage, new Date(nowFn()));
        const link = connectionFor(env, usage, new Date(nowFn()), request.headers);
        return json({
          neural: neuralSpeechAllowed(env, cred, link),
          auth: cred.source || "none",
          connected: link.connected === true,
          reason: link.connected ? "" : link.reason,
          requests: usage.requests || 0,
          cap: link.cap?.cap ?? null,
          last: current.voiceDiagnostics || null,
          note: "This report does not generate audio and does not spend the daily cap.",
        });
      }
      if (path === "/api/owner-memory") {
        return await ownerNotes({request,access,store,day:dayKey(new Date(nowFn())),json,readJson,now:nowFn});
      }
      if (request.method === "GET" && path === "/api/memory") {
        const current = await store.read(dayKey(new Date(nowFn())));
        return json({ memory: (current.memory||[]).filter(r=>!r.owner||r.owner===access?.userId) });
      }
      if (request.method === "POST" && path === "/api/memory") {
        const body = await readJson(request);
        const note = memoryNote(body.text);
        if (note.error) return json({ error: note.error }, 400);
        const saved = await store.update(dayKey(new Date(nowFn())), current => {
          current.memory ??= [];
          if(access?.userId&&!validApprovedNote(note.text))throw Object.assign(Error('Use a short non-sensitive memory.'),{status:400});
          if(access?.userId&&current.memory.some(r=>r.owner===access.userId&&r.text===note.text))return;
          current.memory.push({
            id: randomUUID(),
            at: new Date(nowFn()).toISOString(),
            text: note.text,
            ...(access?.userId?{owner:access.userId,synced:false,supersedes:null}:{}),
            kind: ["preference", "priority", "decision", "business", "instruction"].includes(body.kind) ? body.kind : "instruction",
          });
          boundMemory(current);
        });
        return json({ memory: (saved.memory||[]).filter(r=>!r.owner||r.owner===access?.userId) }, 201);
      }
      const memoryItem = path.match(/^\/api\/memory\/([0-9a-f-]{36})$/);
      if (memoryItem && request.method === "POST") {
        const body = await readJson(request);
        const note = memoryNote(body.text);
        if (note.error) return json({ error: note.error }, 400);
        const saved = await store.update(dayKey(new Date(nowFn())), current => {
          const row = (current.memory || []).find(item => item.id === memoryItem[1]&&(!item.owner||item.owner===access?.userId));
          if (!row) throw Object.assign(new Error("That memory is not stored."), { status: 404 });
          if(row.owner){
            if(!validApprovedNote(note.text))throw Object.assign(Error('Use a short non-sensitive memory.'),{status:400});
            if(row.text===note.text)return;
            if(current.memory.some(x=>x!==row&&x.owner===row.owner&&x.text===note.text))throw Object.assign(Error('Replacement already exists.'),{status:409});
            const previous=row.rev??row.id;Object.assign(row,{rev:randomUUID(),text:note.text,at:new Date(nowFn()).toISOString(),kind:'correction',synced:false,supersedes:previous});
          }else{row.text = note.text;row.editedAt = new Date(nowFn()).toISOString();}
        });
        return json({ memory: (saved.memory||[]).filter(r=>!r.owner||r.owner===access?.userId) });
      }
      if (memoryItem && request.method === "DELETE") {
        const saved = await store.update(dayKey(new Date(nowFn())), current => {
          current.memory = (current.memory || []).filter(item => item.id !== memoryItem[1]||(item.owner&&item.owner!==access?.userId));
        });
        return json({ memory: (saved.memory||[]).filter(r=>!r.owner||r.owner===access?.userId) });
      }
      if (request.method === "POST" && path === "/api/voice/realtime") {
        const cred = gatewayCredential(env, request.headers);
        const day = dayKey(new Date(nowFn()));
        const before = await store.read(day);
        const priorUsage = openUsage(before.usage, new Date(nowFn()));
        const link = connectionFor(env, priorUsage, new Date(nowFn()), request.headers);
        if (!neuralSpeechAllowed(env, cred, link)) {
          return json({ error: link.reason || "Live voice needs the AI Gateway under the daily and monthly ceilings.", fallback: "browser" }, 503);
        }
        const body = await readJson(request);
        const clientContext = body.context && typeof body.context === "object" ? body.context : {};
        const stored = (before.messages || []).filter(item => item?.content && (item.role === "user" || item.role === "assistant")).slice(-4);
        const context = String(clientContext.userText || clientContext.assistantText || "").trim()
          ? clientContext
          : {
            userText: stored.filter(item => item.role === "user").map(item => item.content).join(" "),
            assistantText: stored.filter(item => item.role === "assistant").map(item => item.content).join(" "),
          };
        let reservation = null;
        await store.update(day, current => {
          const usage = openUsage(current.usage, new Date(nowFn()));
          current.usage = usage;
          const staleBefore = nowFn() - 180_000;
          for (const item of current.voiceSessions || []) {
            if (!item.settled && Date.parse(item.at) <= staleBefore) {
              item.settled = true;
              item.actualCents = item.reservedCents;
              item.stale = true;
            }
          }
          const open = (current.voiceSessions || []).find(item => !item.settled);
          if (open) {
            reservation = { error: "A live voice session is already open." };
            return;
          }
          const allowance = sessionAllowance(Number(usage.spendCents) || 0, link.ceiling?.cents, Number(usage.monthSpendCents) || 0, link.ceiling?.monthlyCents);
          if (!allowance.ok) {
            reservation = { error: allowance.reason };
            return;
          }
          if (usage.requests >= link.cap.cap) {
            reservation = { error: "Daily model cap is used, so live voice is paused." };
            return;
          }
          usage.requests += 1;
          recordSpend(usage, allowance.reserveCents, "voice");
          const row = {
            id: randomUUID(),
            at: new Date(nowFn()).toISOString(),
            reservedCents: allowance.reserveCents,
            maxMs: allowance.maxMs,
            settled: false,
            model: REALTIME_MODEL,
          };
          current.voiceSessions = [...(current.voiceSessions || []).slice(-12), row];
          reservation = row;
        });
        if (!reservation?.id) return json({ error: reservation?.error || "Live voice is paused.", fallback: "browser" }, 429);
        const release = async (error) => {
          await store.update(day, current => {
            const row = (current.voiceSessions || []).find(item => item.id === reservation.id);
            if (!row || row.settled) return;
            if (current.usage?.requests > 0) current.usage.requests -= 1;
            if (current.usage) releaseSpend(current.usage, row.reservedCents, "voice");
            row.settled = true;
            row.error = String(error).slice(0, 180);
          });
        };
        try {
          const minted = await mintRealtimeClientSecret({
            credential: cred,
            fetchImpl,
            expiresIn: Math.min(600, Math.ceil(reservation.maxMs / 1000) + 30),
          });
          const notes = memoriesForPrompt(before.memory, "", 6).map(item => String(item.text).replace(/\s+/g, " ").trim().slice(0, 180));
          const instructions = realtimeInstructions({ notes, userText: context.userText, assistantText: context.assistantText });
          return json({
            id: reservation.id,
            token: minted.token,
            expiresAt: minted.expiresAt,
            url: realtimeSocketUrl(minted.model),
            protocols: realtimeProtocols(minted.token),
            sessionConfig: semanticSessionConfig(instructions),
            maxMs: reservation.maxMs,
            renew: true,
            model: minted.model,
            reservedCents: reservation.reservedCents,
          });
        } catch (error) {
          await release(error.message || error);
          return json({ error: "Live voice did not open. Device speech still works.", fallback: "browser" }, error.status === 401 ? 503 : 502);
        }
      }
      if (request.method === "POST" && path === "/api/voice/realtime/settle") {
        const body = await readJson(request);
        const day = dayKey(new Date(nowFn()));
        const id = String(body.id ?? "");
        const measured = usageFromRealtimeEvent(body.usage ? { usage: body.usage } : body) || {};
        let result = null;
        await store.update(day, current => {
          const row = (current.voiceSessions || []).find(item => item.id === id);
          if (!row) {
            result = { missing: true };
            return;
          }
          if (row.settled) {
            result = { settled: true, duplicate: true, cents: row.actualCents ?? 0 };
            return;
          }
          const usage = openUsage(current.usage, new Date(nowFn()));
          current.usage = usage;
          releaseSpend(usage, row.reservedCents, "voice");
          const ceiling = spendCeiling(env);
          let actual = estimateRealtimeCents({ ...measured, durationMs: Number(body.durationMs) || 0 });
          const dailyRoom = Math.max(0, ceiling.cents - (Number(usage.spendCents) || 0));
          const monthRoom = Math.max(0, ceiling.monthlyCents - (Number(usage.monthSpendCents) || 0));
          actual = Math.min(actual, dailyRoom, monthRoom);
          recordSpend(usage, actual, "voice");
          recordSpendAlerts(usage, ceiling.monthlyCents, new Date(nowFn()));
          row.settled = true;
          row.actualCents = actual;
          row.durationMs = Math.max(0, Number(body.durationMs) || 0);
          const userText = String(body.userText ?? "").replace(/\s+/g, " ").trim().slice(0, 2000);
          const assistantText = String(body.assistantText ?? "").replace(/\s+/g, " ").trim().slice(0, 4000);
          current.messages ??= [];
          if (userText) current.messages.push({ id: randomUUID(), role: "user", content: userText, at: new Date(nowFn()).toISOString(), source: "realtime" });
          if (assistantText) {
            current.messages.push({
              id: randomUUID(),
              role: "assistant",
              content: assistantText,
              at: new Date(nowFn()).toISOString(),
              source: "realtime",
              provider: "gateway",
              model: row.model,
            });
          }
          if (current.messages.length > 80) current.messages.splice(0, current.messages.length - 80);
          result = { settled: true, cents: actual, refundedCents: row.reservedCents - actual, spendCents: usage.spendCents, monthSpendCents: usage.monthSpendCents, alerts: usage.spendAlerts || [] };
        });
        if (result?.missing) return json({ error: "That voice session is not open." }, 404);
        return json(result);
      }
      if (request.method === "POST" && path === "/api/speech") {
        const cred = gatewayCredential(env, request.headers);
        const day = dayKey(new Date(nowFn()));
        const body = await readJson(request);
        const transcript = String(body.text ?? "").trim();
        if (!transcript || transcript.length > 2400) return json({ error: "Speech text must be 1 to 2400 characters.", fallback: "browser" }, 400);
        // Use the current Gateway speech protocol, not the unsupported OpenAI-compatible route.
        // Fixed stock British voice and known character price; stale environment overrides cannot change billing.
        const model = "elevenlabs/eleven-flash-v2.5", voice = "JBFqnCBsd6RMkjVDRZzb";
        const id = randomUUID(), quote = estimateSpeechCents(transcript.length);
        let reserved = false, status = 429, reason = "Daily or monthly model limit reached.";
        await store.update(day, current => {
          reserved = false;
          const usage = openUsage(current.usage, new Date(nowFn()));
          current.usage = usage;
          const link = connectionFor(env, usage, new Date(nowFn()), request.headers);
          if (!neuralSpeechAllowed(env, cred, link)) { status = link.cap?.authorized === true && usage.requests >= link.cap.cap ? 429 : 503; reason = link.reason || "Neural voice unavailable."; return; }
          if (usage.speechHold && usage.speechHold.until > nowFn()) { reason = "Another speech request is already in progress."; return; }
          const dailyRoom = (link.ceiling?.cents || 0) - (Number(usage.spendCents) || 0);
          const monthRoom = (link.ceiling?.monthlyCents || 0) - (Number(usage.monthSpendCents) || 0);
          if (usage.requests >= link.cap.cap || quote > dailyRoom || quote > monthRoom) return;
          usage.requests += 1;
          recordSpend(usage, quote, "voice");
          usage.speechHold = { id, until: nowFn()+30000 };
          reserved = true;
        });
        if (!reserved) return json({ error: reason, fallback: "browser" }, status);
        let bytes, error = "", rejected = false;
        try {
          const response = await fetchImpl("https://ai-gateway.vercel.sh/v4/ai/speech-model", {
            method: "POST",
            headers: { ...gatewayHeaders(cred), "ai-speech-model-specification-version": "4", "ai-model-id": model },
            body: JSON.stringify({ text: transcript, voice, outputFormat: "mp3" }),
            signal: AbortSignal.timeout(10000),
          });
          if (!response.ok) {
            rejected = [400,401,403,404,422,429].includes(response.status);
            throw Error("Provider returned HTTP "+response.status);
          }
          const result = await response.json();
          if (typeof result.audio !== "string" || result.audio.length > 8000000) throw Error("Invalid speech response");
          bytes = Buffer.from(result.audio, "base64");
          if (bytes.length < 64 || !(bytes.subarray(0,3).toString() === "ID3" || (bytes[0] === 255 && (bytes[1] & 224) === 224))) throw Error("Invalid MP3 speech audio");
        } catch (e) { error = e instanceof Error ? e.message.slice(0,120) : "Speech failed"; }
        await store.update(day, current => {
          const u = current.usage;
          if (u?.speechHold?.id === id) {
            delete u.speechHold;
            // Keep the reservation on ambiguous provider failures; a timeout may already have billed.
            if (rejected) {
              u.requests = Math.max(0, u.requests-1);
              releaseSpend(u, quote, "voice");
            }
            recordSpendAlerts(u, spendCeiling(env).monthlyCents, new Date(nowFn()));
          }
          current.voiceDiagnostics = { at: new Date(nowFn()).toISOString(), ok: !error, engine: "neural", voice: "ElevenLabs George", bytes: bytes?.length || 0, error };
        });
        if (error) return json({ error: "Neural voice unavailable. Device speech will be used.", fallback: "browser" }, 502);
        return new Response(bytes, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Jarvis-Audio-Bytes": String(bytes.length), "X-Jarvis-Voice": "elevenlabs-george" } });
      }
      if(request.method==="POST"&&path==="/api/proactive"){
        if(access?.buxme!=="required"||!access.userId||request.headers.get("x-jarvis-client")!=="dashboard")return json({error:"Owner dashboard required"},403);
        const body=await readJson(request,256);
        if(!(body?.action==="prepare"&&body.id===undefined)&&!(body?.action==="reviewed"&&typeof body.id==="string"&&/^[a-f0-9]{64}$/.test(body.id)))return json({error:"Invalid review"},400);
        const date=new Date(nowFn());
        const saved=await store.update(dayKey(date),state=>recordRevenueWork(state,date,body.id));
        return json({revenue:revenueWork(saved,date)});
      }
      if(request.method==="GET"&&path==="/api/proactive"){
        if(access?.buxme!=="required"||!access.userId)return json({error:"Owner access required"},403);
        const snapshot=await store.read(dayKey(new Date(nowFn())));return json({revenue:revenueWork(snapshot,new Date(nowFn())),review:proactiveReview(snapshot,new Date(nowFn())),businessOps:businessOps(snapshot,env,new Date(nowFn())),lastRecorded:snapshot.settings?.proactiveReview?.at??null,history:snapshot.settings?.proactiveHistory??[],persistence:store.mode});
      }
      if(path==="/api/purchase-review")return await purchaseReview({request,access,store:database?createSupabaseStore({...database,fetchImpl,id:"purchase-reviews-v1",readCacheMs:0}):store,day:dayKey(new Date(nowFn())),json,readJson})
        if(path==="/api/delegation")return await delegation({request,access,store:database?createSupabaseStore({...database,fetchImpl,id:"delegations-v1",readCacheMs:0}):store,day:dayKey(new Date(nowFn())),env,json,readJson})
      if(path.startsWith("/api/review/"))return await reviewDraft({request,access,store,day:dayKey(new Date(nowFn())),json,path,media:options.media??(env.JARVIS_PRIVATE_DRAFTS==="1"?privateMedia(database,fetchImpl):null)})
      if(path==="/api/owner-notices")return await ownerNotices({access,request,store,queue:database?createSupabaseStore({...database,fetchImpl,id:'delegations-v1',readCacheMs:0}):store,day:dayKey(new Date(nowFn())),now:+nowFn(),json})
      if(path==="/api/reminders")return await reminders({access,request,store,day:dayKey(new Date(nowFn())),json,readJson})
      if(path==="/api/owner-prefs")return await prefs({request,access,store,day:dayKey(new Date(nowFn())),env,json,readJson})
      if(path==="/api/pc-draft")return await draft({request,access,store,day:dayKey(new Date(nowFn())),env,createTask,json,readJson})
      if(path==="/api/marketing-review")return await marketingReview({request,access,tasks:store,queue:database?createSupabaseStore({...database,fetchImpl,id:'delegations-v1',readCacheMs:0}):store,store:database?createSupabaseStore({...database,fetchImpl,id:"marketing-review-v1",readCacheMs:0}):store,day:dayKey(new Date(nowFn())),env,json,readJson,media:options.media??(env.JARVIS_PRIVATE_DRAFTS==="1"?privateMedia(database,fetchImpl):null)})
      if(path==="/api/pc-check")return await relay({request,access,store,day:dayKey(new Date(nowFn())),env,createTask,json,readJson})
      if (request.method === "GET" && path === "/api/tasks") {
        const state = await dashboardState(["tasks"]);
        return json({ tasks: state.tasks });
      }
      if (request.method === "POST" && path === "/api/tasks") {
        const body = await readJson(request);
        const state = await store.update(dayKey(new Date(nowFn())), current => {
          createTask(current, body, env);
        });
        return json({ task: state.tasks.at(-1) }, 201);
      }
      const retry = path.match(/^\/api\/tasks\/([0-9a-f-]{36})\/retry$/);
      if (retry && request.method === "POST") {
        const state = await store.update(dayKey(new Date(nowFn())), current => {
          const task = current.tasks.find(item => item.id === retry[1]);
          if (!task || !["failed", "blocked"].includes(task.status)) throw Object.assign(new Error("Only a failed or blocked task can be retried."), { status: 400 });
          task.ownerRetries = (task.ownerRetries ?? 0) + 1;
          if (task.ownerRetries > 3) throw Object.assign(new Error("Retry limit reached for this task."), { status: 400 });
          task.status = "proposed";
          task.attempts = 0;
          task.audit.push({ type: "retry_requested", at: new Date(nowFn()).toISOString(), actor: "owner" });
        });
        return json({ task: state.tasks.find(item => item.id === retry[1]), performed: false });
      }
      const review = path.match(/^\/api\/tasks\/([0-9a-f-]{36})\/review$/);
      if (review && request.method === "POST") {
        const body = await readJson(request);
        const state = await store.update(dayKey(new Date(nowFn())), current => {
          reviewTask(current, review[1], body.decision);
        });
        return json({ task: state.tasks.find(task => task.id === review[1]), performed: false });
      }
      if (request.method === "POST" && path === "/api/worker/run") {
        const report = await executeWorker();
        const state = await store.read(dayKey(new Date(nowFn())));
        return json({
          tasks: state.tasks,
          logs: state.logs.slice(-20),
          report,
          note: "The worker finished this pass. External publishing, spending, and deploys were not performed.",
        });
      }
      if (request.method === "POST" && path === "/api/suggestions") {
        const state = await store.update(dayKey(new Date(nowFn())), current => {
          suggestTasks(current, env);
        });
        return json({ tasks: state.tasks.filter(task => task.status === "proposed") });
      }
      if (request.method === "GET" && path === "/api/logs") {
        const state = await dashboardState(["logs"]);
        return json({ logs: state.logs.slice(-100) });
      }
      if (request.method === "GET" && path === "/api/integrations") {
        const current = await dashboardState(["vault"]);
        return json(publicIntegrations(env, current.vault));
      }
      if (request.method === "POST" && path === "/api/integrations") {
        const body = await readJson(request);
        const now = new Date(nowFn());
        const today = dayKey(now);
        await store.update(today, current => {
          current.vault = saveVault(current.vault, body);
        });
        const state = await store.read(today);
        const live = applyVault(env, state.vault);
        const [shop, growth, redis, phone, mail, inbox] = await Promise.all([
          readShopify(live, fetchImpl), readBuxme(live, fetchImpl), probeRedis(live, fetchImpl), probeTwilio(live, fetchImpl), probeResend(live, fetchImpl), pullInbox(live,new Set(),now,null,true),
        ]);
        const verified = {
          gmail: { configured: Boolean(bridgeStore || live.COMPOSIO_API_KEY?.trim() || (live.RESEND_API_KEY?.trim() && live.JARVIS_AGENCY_INBOX?.trim())), connected: inbox.connected === true, reason: inbox.reason || (inbox.connected ? "The agency inbox answered." : "Agency inbox is not connected.") },
          redis,
          resend: mail,
          twilio: phone,
          shopify: { configured: Boolean(live.SHOPIFY_ADMIN_TOKEN?.trim()), connected: shop.connected === true, reason: shop.reason },
          stripe: { configured: Boolean(live.STRIPE_SECRET_KEY?.trim()), connected: growth.connected === true, reason: growth.reason },
          outreach: outreachStatus(live),
        };
        await store.update(today, current => {
          const prior = current.settings?.sources?.research;
          rememberSources(current, {
            buxme: growth,
            drivenest: shop,
            outreach: verified.outreach,
            research: prior?.day === today ? prior : { day: today, examined: 0, prospects: (current.leads ?? []).filter(lead => lead.business === "website-agency").length, discovered: 0, note: "Connections refreshed. Research has not run in this pass." },
            gmail: verified.gmail,
            redis: verified.redis,
            resend: verified.resend,
            twilio: verified.twilio,
            shopify: verified.shopify,
            stripe: verified.stripe,
          }, now);
        });
        return json({
          ...publicIntegrations(env, state.vault),
          saved: true,
          verified: {
            gmail: { connected: verified.gmail.connected, reason: verified.gmail.reason },
            resend: mail,
            twilio: phone,
            shopify: { connected: shop.connected === true, reason: shop.reason },
            stripe: { connected: growth.connected === true, reason: growth.reason },
            outreach: verified.outreach,
          },
        });
      }
      if (request.method === "POST" && path === "/api/integrations/test") {
        const now = new Date(nowFn());
        const today = dayKey(now);
        const current = await store.read(today);
        const live = applyVault(env, current.vault);
        const [shop, growth, redis, phone, mail, inbox] = await Promise.all([
          readShopify(live, fetchImpl), readBuxme(live, fetchImpl), probeRedis(live, fetchImpl), probeTwilio(live, fetchImpl), probeResend(live, fetchImpl), pullInbox(live,new Set(),now,null,true),
        ]);
        const verified = {
          gmail: { configured: Boolean(bridgeStore || live.COMPOSIO_API_KEY?.trim() || (live.RESEND_API_KEY?.trim() && live.JARVIS_AGENCY_INBOX?.trim())), connected: inbox.connected === true, reason: inbox.reason || (inbox.connected ? "The agency inbox answered." : "Agency inbox is not connected.") },
          redis, resend: mail, twilio: phone,
          shopify: { configured: Boolean(live.SHOPIFY_ADMIN_TOKEN?.trim()), connected: shop.connected === true, reason: shop.reason },
          stripe: { configured: Boolean(live.STRIPE_SECRET_KEY?.trim()), connected: growth.connected === true, reason: growth.reason },
          outreach: outreachStatus(live),
        };
        await store.update(today, state => {
          const prior = state.settings?.sources?.research;
          rememberSources(state, {
            buxme: growth,
            drivenest: shop,
            outreach: verified.outreach,
            research: prior?.day === today ? prior : { day: today, examined: 0, prospects: (state.leads ?? []).filter(lead => lead.business === "website-agency").length, discovered: 0, note: "Connections tested. Research has not run in this pass." },
            gmail: verified.gmail,
            redis: verified.redis,
            resend: verified.resend,
            twilio: verified.twilio,
            shopify: verified.shopify,
            stripe: verified.stripe,
          }, now);
        });
        return json({
          ...verified,
          guide: publicIntegrations(env, current.vault).guide,
          sent: false,
        });
      }
      if (request.method === "POST" && path === "/api/work/tick") {
        const body = await readJson(request).catch(() => ({}));
        return json(await runDayTick({ force: body?.force === true }));
      }
      if (request.method === "POST" && path === "/api/operator/run") {
        const result = await collectInbox("dashboard");
        return json({ ...result, sent: result.sent === true });
      }
      if (request.method === "GET" && path === "/api/desk") {
        const current = await dashboardState([
          "drafts", "logs", "previews", "runs", "calls", "leads", "issues",
          "reports", "usage", "notifications", "memory", "settings.sources",
          "settings.discoveryArea", "settings.researchRetries",
          "settings.researchCursor", "settings.dayPlan",
        ]);
        return json({
          ...briefing(current, new Date(nowFn())),
          businesses: businessDesk(current),
          sources: current.settings?.sources ?? null,
          discoveryArea: current.settings?.discoveryArea ?? "",
          report: current.reports?.at(-1) ?? null,
          retries: (current.settings?.researchRetries ?? []).map(item => ({ area: item.area, attempts: item.attempts, nextAt: item.nextAt })),
          choice: chooseWork(current).reason,
          connection: connectionFor(env, current.usage, new Date(nowFn()), request.headers),
          persistence: store.mode,
          ...publicNotices(current),
        });
      }
      if (request.method === "GET" && path === "/api/businesses") {
        const state = await dashboardState(["leads", "drafts"]);
        return json({
          businesses: Object.values(BUSINESSES).map(business => ({
            ...business,
            metricsConnected: false,
            leads: state.leads.filter(lead => lead.business === business.id),
            drafts: state.drafts.filter(draft => draft.business === business.id),
          })),
        });
      }
      if (request.method === "POST" && path === "/api/discovery") {
        const body = await readJson(request);
        const area = String(body.area ?? "").trim();
        if (!/^[\p{L}\p{N}\s,.'-]{2,80}$/u.test(area)) return json({ error: "Enter a city name, 2 to 80 characters." }, 400);
        const now = new Date(nowFn());
        const today = dayKey(now);
        const current = await store.read(today);
        const repeat = current.settings?.discoveryArea === area && current.settings?.lastDiscoveryDay === today && current.settings?.lastDiscoveryOk !== false;
        let found = null;
        if (!repeat) {
          try { found = await searchBusinesses({ area, now, fetchImpl, prefer: (current.leads ?? []).filter(lead => /lists no website/i.test(`${lead.evidence || ""} ${lead.note || ""}`)).map(lead => lead.sourceId) }); }
          catch { found = { prospects: [], scanned: 0, industry: "", error: "The business search did not respond. No prospects were invented." }; }
        }
        const state = await store.update(today, next => {
          next.settings.discoveryArea = area;
          if (found) applyDiscovery(next, found, { area, now });
        });
        return json({ report: state.reports?.at(-1) ?? null, sent: false, contacted: false }, found ? 201 : 200);
      }
      if (request.method === "POST" && path === "/api/leads") {
        const body = await readJson(request);
        const name = String(body.name ?? "").trim();
        const urlValue = safeUrl(body.url);
        if (!BUSINESSES[body.business]) return json({ error: "Unknown business." }, 400);
        if (name.length < 2 || name.length > 80 || /[\r\n]/.test(name)) return json({ error: "Lead name must be 2 to 80 characters." }, 400);
        if (body.url && !urlValue) return json({ error: "Lead URL must start with http:// or https://." }, 400);
        const state = await store.update(dayKey(new Date(nowFn())), current => {
          if (current.leads.length >= 200) throw Object.assign(new Error("Lead list is full."), { status: 400 });
          current.leads.push({
            id: randomUUID(),
            business: body.business,
            name,
            url: urlValue || "",
            note: String(body.note ?? "").slice(0, 1000),
            stage: "new",
            createdAt: new Date(nowFn()).toISOString(),
          });
          current.logs.push({ id: randomUUID(), at: new Date(nowFn()).toISOString(), level: "info", message: `Recorded lead ${name}. No outreach was sent.`, taskId: null });
        });
        return json({ lead: state.leads.at(-1), sent: false }, 201);
      }
      const stage = path.match(/^\/api\/leads\/([0-9a-f-]{36})\/stage$/);
      if (stage && request.method === "POST") {
        const body = await readJson(request);
        if (!["new", "drafted", "responded", "closed"].includes(body.stage)) return json({ error: "Unknown stage." }, 400);
        const state = await store.update(dayKey(new Date(nowFn())), current => {
          const lead = current.leads.find(item => item.id === stage[1]);
          if (!lead) throw Object.assign(new Error("Lead not found."), { status: 404 });
          lead.stage = body.stage;
          lead.stageRecordedAt = new Date(nowFn()).toISOString();
          current.logs.push({ id: randomUUID(), at: lead.stageRecordedAt, level: "info", message: `You recorded ${lead.name} as ${lead.stage}. Jarvis did not contact them.`, taskId: null });
        });
        return json({ lead: state.leads.find(item => item.id === stage[1]), contacted: false });
      }
      if (request.method === "POST" && path === "/api/quotes") {
        const body = await readJson(request);
        const state = await store.update(dayKey(new Date(nowFn())), current => {
          approveQuote(current, body, new Date(nowFn()));
          current.logs.push({ id: randomUUID(), at: new Date(nowFn()).toISOString(), level: "info", message: `Saved the quote you approved for ${String(body.prospect ?? "").replace(/[\r\n]/g, " ").trim().slice(0, 80)}. Nothing was sent and no call was placed.`, taskId: null });
        });
        return json({ quote: state.quotes.at(-1), sent: false, called: false }, 201);
      }
      if (request.method === "POST" && path === "/api/drafts") {
        const body = await readJson(request);
        const notes = String(body.notes ?? "").trim();
        if (!BUSINESSES[body.business]) return json({ error: "Unknown business." }, 400);
        if (notes.length < 3) return json({ error: "Add the facts to include. Jarvis will not invent them." }, 400);
        const state = await store.update(dayKey(new Date(nowFn())), current => {
          current.drafts.push({
            id: randomUUID(),
            business: body.business,
            leadId: body.leadId ?? null,
            kind: ["outreach", "listing", "campaign", "marketing", "development"].includes(body.kind) ? body.kind : "marketing",
            title: String(body.title ?? "Untitled draft").trim().slice(0, 120) || "Untitled draft",
            body: `Draft for ${BUSINESSES[body.business].name}\n\n${notes.slice(0, 4000)}\n\nSource: the note you entered. This was not sent, published, or purchased.`,
            status: "draft",
            externalAction: "not_performed",
            createdAt: new Date(nowFn()).toISOString(),
          });
        });
        return json({ draft: state.drafts.at(-1), sent: false }, 201);
      }
      const approval = path.match(/^\/api\/drafts\/([0-9a-f-]{36})\/approval$/);
      if (approval && request.method === "POST") {
        const body = await readJson(request);
        const action = String(body.action ?? "");
        if (!["publish", "outreach", "ads", "purchase", "account"].includes(action)) return json({ error: "Unknown approval action." }, 400);
        let shared = null;
        const state = await store.update(dayKey(new Date(nowFn())), current => {
          const draft = current.drafts.find(item => item.id === approval[1]);
          if (!draft) throw Object.assign(new Error("Draft not found."), { status: 404 });
          createTask(current, {
            title: `Approval required before ${action}: ${draft.title}`.slice(0, 180),
            detail: draft.body,
            business: draft.business,
            priority: 5,
          }, env);
          shared = sharePreview(current, draft.id, new Date(nowFn()));
        });
        return json({
          task: state.tasks.at(-1),
          performed: false,
          externalAction: "not_performed",
          previewPath: shared?.shareToken ? `/jarvis/share/${shared.shareToken}` : null,
        }, 202);
      }
      if (request.method === "GET" && path === "/api/settings") {
        const state = await dashboardState(["settings.gates"]);
        return json({ gates: state.settings.gates });
      }
      if (request.method === "POST" && path === "/api/settings") {
        const body = await readJson(request);
        const state = await store.update(dayKey(new Date(nowFn())), current => {
          const next = { ...defaultGates() };
          for (const key of Object.keys(defaultGates())) next[key] = Boolean(body.gates?.[key]);
          current.settings.gates = next;
          current.logs.push({ id: randomUUID(), at: new Date(nowFn()).toISOString(), level: "info", message: "Approval gates updated by the owner.", taskId: null });
        });
        return json({ gates: state.settings.gates, saved: true });
      }
      if (request.method === "POST" && path === "/api/git") {
        const body = await readJson(request);
        if (body.confirm !== "commit-local" && body.confirm !== "open-pull-request") {
          return json({ performed: false, reason: "Confirmation was missing, so no git command ran." }, 400);
        }
        const sandbox = env.JARVIS_SANDBOX_REPO?.trim();
        if (!sandbox) {
          return json({ performed: false, pushed: false, pullRequest: false, reason: "Set JARVIS_SANDBOX_REPO to a dedicated repository. Jarvis will not use the Buxme checkout." });
        }
        try {
          const result = await commitApprovedSandbox({
            repoDir: sandbox,
            branch: `jarvis/${String(body.taskId ?? "").slice(0, 36)}`.replace(/[^a-z0-9/-]/g, "").slice(0, 48),
            message: "Prepare Jarvis sandbox note",
            files: Array.isArray(body.files) ? body.files : [],
            allowGit: env.JARVIS_ALLOW_GIT === "1" && body.confirm === "commit-local" || (env.JARVIS_ALLOW_GIT === "1" && body.confirm === "open-pull-request"),
            allowPush: env.JARVIS_ALLOW_GIT_PUSH === "1",
            allowPullRequest: env.JARVIS_ALLOW_PULL_REQUEST === "1",
            pushApproved: body.confirm === "open-pull-request",
            pullRequestApproved: body.confirm === "open-pull-request",
            remoteRepo: env.JARVIS_GIT_REMOTE ?? "",
            execFileImpl,
          });
          return json(result);
        } catch (error) {
          return json({ performed: false, pushed: false, pullRequest: false, reason: String(error.message ?? error).slice(0, 300) });
        }
      }
      return json({ error: "Unknown Jarvis route." }, 404);
    } catch (error) {
      const message = String(error.message ?? "Request failed.").slice(0, 300);
      const status = error.status || (/must be|Unknown|full|not found|too long|Invalid|Only a|Retry limit|Confirmation/i.test(message) ? 400 : 500);
      const safe = status === 500 ? "Jarvis could not complete that request." : message;
      if (status === 500) console.error("Jarvis request failed", { name: error.name ?? "Error" });
      return json({ error: safe }, status);
    }
  }

  async function placeQueuedCalls() {
    const day = dayKey(new Date(nowFn()));
    const snapshot = await store.read(day);
    if (!(snapshot.calls ?? []).some(call => call.status === "queued" && !call.sent)) return { held: "", results: [] };
    let claimed = [];
    let held = "";
    await store.update(day, state => {
      const result = claimCalls(state, { env, now: new Date(nowFn()) });
      claimed = result.claimed;
      held = result.held;
    });
    if (!claimed.length) return { held, results: [] };
    const results = await dialClaimed(claimed, { env, fetchImpl });
    await store.update(day, state => applyDialResults(state, results));
    return { held, results };
  }

  async function recordCallStatus(eventId, providerStatus) {
    let call = null;
    await store.update(dayKey(new Date(nowFn())), state => {
      call = recordProviderStatus(state, eventId, providerStatus);
    });
    return call;
  }

  async function ingest(event) {
    let result = null;
    await store.update(dayKey(new Date(nowFn())), current => {
      result = ingestAgencyReply(current, event, new Date(nowFn()));
    });
    await placeQueuedCalls();
    return result;
  }

  async function applyEvents(events) {
    let created = 0;
    let duplicates = 0;
    const drafts = [];
    for (const event of events) {
      try {
        const result = await ingest(event);
        if (result?.duplicate) duplicates += 1;
        if (result?.created && result.draft) {
          created += 1;
          drafts.push({ id: result.draft.id, title: result.draft.title });
        }
      } catch {
        continue;
      }
    }
    return { created, duplicates, drafts };
  }

  async function collectInbox(trigger = "schedule") {
    const now = new Date(nowFn());
    const today = dayKey(now);
    const current = await store.read(today);
    const live = applyVault(env, current.vault);
    const seen = new Set((current.inbox ?? []).map(item => item.messageId));
    const pulled = await pullInbox(live,seen,now,current.settings?.gmailBridgeCheck,trigger !== "hosted");
    const durable = Boolean(redisCredentials(env)) || store.mode === "redis" || store.mode === "supabase";
    const once = pulled.connected ? await applyEvents(pulled.events) : { created: 0, duplicates: 0, drafts: [] };
    const twice = pulled.connected ? await applyEvents(pulled.events) : { duplicates: 0 };
    if (pulled.skipIds?.length) {
      await store.update(today, state => {
        for (const id of pulled.skipIds) rememberSkip(state, id, now);
      });
    }
    const prior = current.settings?.sources?.research;
    const priorExamined = prior?.day === today ? Number(prior.examined) || 0 : 0;
    const routeDue = trigger !== "hosted" && priorExamined < DAILY_RESEARCH_TARGET;
    const plan = nextResearch(current, routeDue ? 6 : 1);
    const prefer = (current.leads ?? []).filter(lead => /lists no website/i.test(`${lead.evidence || ""} ${lead.note || ""}`)).map(lead => lead.sourceId);
    const retries = dueRetries(current, now, 2);
    const routeDeadline = Date.now() + 25000;
    const retryFound = trigger !== "hosted" && retries.length ? await searchRoute({ areas: retries, now, fetchImpl, deadline: Date.now() + 10000, prefer }) : null;
    let found = null;
    if (trigger !== "hosted" && routeDue && Date.now() < routeDeadline) found = await searchRoute({ areas: plan.places, now, fetchImpl, deadline: routeDeadline, prefer });
    const [shop, growth, redis, phone, mail] = await Promise.all([
      readShopify(live, fetchImpl), readBuxme(live, fetchImpl), probeRedis(live, fetchImpl), probeTwilio(live, fetchImpl), probeResend(live, fetchImpl),
    ]);
    const examined = priorExamined + (retryFound ? Number(retryFound.scanned) || 0 : 0) + (found ? Number(found.scanned) || 0 : 0);
    const saved = await store.update(today, async state => {
      for (const part of [retryFound, found]) {
        if (!part) continue;
        if (part.areas?.length || part.prospects?.length || part.checked?.length || part.error) applyDiscovery(state, part, { area: part.areas.join(", ") || plan.places[0], now });
        for (const area of part.retry ?? []) rememberRetry(state, area, now);
        for (const area of part.areas ?? []) clearRetry(state, area);
      }
      const released = releaseCopyrightOnly(state);
      if (released.length) state.logs.push({ id: randomUUID(), at: now.toISOString(), level: "info", message: `Copyright year alone is not a website problem for ${released.join(", ")}. No offer remains.`, taskId: null });
      if (routeDue && found) {
        if (found.areas?.length || found.scanned) state.settings.lastRouteDay = today;
        state.settings.lastRouteOk = !(found.retry?.length) && !found.error;
        if (found.advanced) state.settings.researchCursor = (plan.cursor + found.advanced) % plan.count;
      }
      const unresolved = pulled.bridgeCheck ? pulled.events.filter(e => !(state.inbox||[]).some(m=>m.messageId===e.messageId)).length : 0;
      if (pulled.bridgeCheck) state.settings.gmailBridgeCheck={...pulled.bridgeCheck,remaining:(pulled.remaining||0)+unresolved};
      let sent;
      if(bridgeStore && (!pulled.connected || unresolved>0 || (pulled.remaining||0)>0)){
        sent={sent:false,reason:"Gmail handoff is stale, unavailable or has pending replies; outreach is paused until opt-outs can be checked."};
        state.settings.lastOutreach=sent;
      }else sent=await deliverOutreach(state, live, fetchImpl, now);
      const nextPlace = nextResearch({ settings: { researchCursor: state.settings.researchCursor || 0 } }, 1).places[0];
      const discovered = (state.leads ?? []).filter(lead => lead.business === "website-agency" && lead.stage === "discovered" && lead.contacted !== true).length;
      const evidence = assessResearch({
        prospects: [...(retryFound?.prospects || []), ...(found?.prospects || [])],
        shop,
        buxme: growth,
        env: live,
      });
      const kept = !found && !retryFound && prior?.day === today;
      rememberSources(state, {
        buxme: growth,
        drivenest: shop,
        outreach: sent.sent ? { ready: true, reason: sent.reason } : outreachStatus(live),
        research: {
          day: today,
          examined,
          prospects: (state.leads ?? []).filter(lead => lead.business === "website-agency").length,
          discovered,
          successful: kept ? prior?.successful === true : evidence.successful,
          vexora: kept ? prior?.vexora === true : evidence.vexora.ok === true,
          note: (() => {
            const base = kept && prior?.note
              ? prior.note
              : researchNote(examined, found?.areas || [], nextPlace, evidence);
            const queued = (state.settings.researchRetries ?? []).map(item => item.area).filter(Boolean).slice(0, 3);
            return queued.length ? `${base} Retry queued: ${queued.join(", ")}.` : base;
          })(),
        },
        gmail: { configured: Boolean(bridgeStore || live.COMPOSIO_API_KEY?.trim() || (live.RESEND_API_KEY?.trim() && live.JARVIS_AGENCY_INBOX?.trim())), connected: pulled.connected === true, reason: pulled.reason || (pulled.connected ? "The agency inbox answered." : "Agency inbox is not connected.") },
        redis, resend: mail, twilio: phone,
        shopify: { configured: Boolean(live.SHOPIFY_ADMIN_TOKEN?.trim()), connected: shop.connected === true, reason: shop.reason },
        stripe: { configured: Boolean(live.STRIPE_SECRET_KEY?.trim()), connected: growth.connected === true, reason: growth.reason },
      }, now);
      const guide = publicIntegrations(live, state.vault);
      advanceAutonomy(state, { now, ready: guide.ready });
      recordOperatorRun(state, { trigger, connected: pulled.connected, created: once.created, now });
      recordProactiveReview(state, now);
    });
    const run = saved.runs.at(-1);
    const calls = await placeQueuedCalls();
    const approved = (saved.tasks ?? []).some(task => task.status === "approved");
    const worker = run?.action === "reply" || !approved
      ? { completed: [], blocked: [], failed: [], skipped: run?.action === "reply" ? ["reply-first"] : [] }
      : await executeWorker();
    const picked = (saved.inbox ?? []).filter(item => item.draftId && item.pickedUpAt).at(-1);
    const preview = picked ? (saved.previews ?? []).find(item => item.draftId === picked.draftId) : null;
    const pickup = picked ? { repliedAt: picked.repliedAt, pickedUpAt: picked.pickedUpAt, waitedMs: picked.pickupMs, draftId: picked.draftId, previewId: preview?.id ?? null, desk: "https://buxme.co/jarvis" } : null;
    const checks = {
      gmail: saved.settings?.connections?.gmail ?? null,
      redis: saved.settings?.connections?.redis ?? null,
      resend: saved.settings?.connections?.resend ?? null,
      twilio: saved.settings?.connections?.twilio ?? null,
      shopify: saved.settings?.connections?.shopify ?? null,
      stripe: saved.settings?.connections?.stripe ?? null,
      research: saved.settings?.sources?.research ?? null,
      buxme: saved.settings?.sources?.buxme ?? null,
      drivenest: saved.settings?.sources?.drivenest ?? null,
      outreach: { sent: saved.settings?.lastOutreach?.sent === true, reason: saved.settings?.lastOutreach?.reason ?? "" },
      autonomy: saved.settings?.lastAutonomy ?? null,
    };
    const report = { sent: saved.settings?.lastOutreach?.sent === true, performedExternal: saved.settings?.lastOutreach?.sent === true, durable, delay: pulled.delay, run, worker, calls, checks, pickup, ...publicNotices(saved) };
    if (!pulled.connected) return { connected: false, reason: pulled.reason, created: 0, duplicates: 0, drafts: [], remaining: 0, ...report };
    return {
      connected: true,
      reason: durable ? "Saved. Sending still requires your approval." : "Saved on this server only. Production needs the BudgetOS Supabase jarvis_state connection so memory survives a restart.",
      created: once.created,
      duplicates: twice.duplicates,
      drafts: once.drafts,
      remaining: pulled.remaining ?? 0,
      ...report,
    };
  }

  async function runDayTick({ force = false, trigger = "" } = {}) {
    const now = new Date(nowFn());
    const today = dayKey(now);
    let gate = { action: "run", hosted: false, slot: "", missed: 0, recoverUnfinished: false, duplicate: false };
    const tickRunId = randomUUID();
    await store.update(today, state => {
      state.settings ??= {};
      const decision = hostedDecision({ now, trigger, force, settings: state.settings });
      if (decision.action === "skip") {
        gate = { ...decision, nextTickAt: state.settings.nextTickAt };
        return;
      }
      const live = applyVault(env, state.vault);
      advanceAutonomy(state, { now, ready: publicIntegrations(live, state.vault).ready });
      prepareAgencyDemos(state, now, 3);
      state.settings.nextTickAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
      state.settings.tickLockUntil = new Date(now.getTime() + 120_000).toISOString();
      state.settings.tickStartedAt = now.toISOString();
      state.settings.tickRunId = tickRunId;
      if (decision.hosted) {
        state.settings.lastHostedTick = { at: now.toISOString(), via: trigger, slot: decision.slot };
        state.settings.lastHostedSlot = decision.slot;
      }
      if (force) state.settings.lastForcedTickAt = now.toISOString();
      gate = { ...decision, action: "run" };
    });
    if (gate.action === "skip") {
      const current = await store.read(today);
      return {
        skipped: true,
        duplicate: gate.duplicate === true,
        nextTickAt: gate.nextTickAt,
        note: gate.note,
        persistence: store.mode,
        locked: /already running/i.test(gate.note || ""),
        ...publicNotices(current),
        sent: false,
      };
    }
    let research = null;
    let metrics = null;
    let worker = { completed: [], failed: [], blocked: [], recovered: [], skipped: [], drafts: [] };
    try {
      const current = await store.read(today);
      const live = applyVault(env, current.vault);
      const [shop, growth] = await Promise.all([
        readShopify(live, fetchImpl),
        readBuxme(live, fetchImpl),
      ]);
      metrics = { buxme: growth, drivenest: shop };
      const prior = current.settings?.sources?.research;
      const priorExamined = prior?.day === today ? Number(prior.examined) || 0 : 0;
      let found = null;
      let areas = [];
      let examined = priorExamined;
      if (priorExamined < DAILY_RESEARCH_TARGET) {
        const plan = nextResearch(current, 2);
        const prefer = (current.leads ?? []).filter(lead => /lists no website/i.test(`${lead.evidence || ""} ${lead.note || ""}`)).map(lead => lead.sourceId);
        const retries = dueRetries(current, now, 1);
        areas = retries.length ? retries : plan.places.slice(0, 1);
        found = await searchRoute({ areas, now, fetchImpl, deadline: Date.now() + 10000, prefer, salesOnly: gate.hosted });
        examined = priorExamined + (Number(found?.scanned) || 0);
      }
      await store.update(today, state => {
        if (found?.areas?.length || found?.prospects?.length || found?.checked?.length || found?.error) {
          applyDiscovery(state, found, { area: found.areas?.join(", ") || areas[0], now });
        }
        for (const area of found?.retry ?? []) rememberRetry(state, area, now);
        for (const area of found?.areas ?? []) clearRetry(state, area);
        if (found?.advanced) {
          const plan = nextResearch(current, 2);
          state.settings.researchCursor = (plan.cursor + found.advanced) % plan.count;
        }
        const nextPlace = nextResearch({ settings: { researchCursor: state.settings.researchCursor || 0 } }, 1).places[0];
        const discovered = (state.leads ?? []).filter(lead => lead.business === "website-agency" && lead.stage === "discovered" && lead.contacted !== true).length;
        const evidence = assessResearch({ prospects: found?.prospects || [], shop, buxme: growth, env: live });
        rememberSources(state, {
          buxme: growth,
          drivenest: shop,
          outreach: outreachStatus(live),
          research: {
            day: today,
            examined,
            prospects: (state.leads ?? []).filter(lead => lead.business === "website-agency").length,
            discovered,
            successful: evidence.successful,
            vexora: evidence.vexora.ok === true,
            note: researchNote(examined, found?.areas || areas, nextPlace, evidence),
          },
          gmail: state.settings?.connections?.gmail,
          redis: state.settings?.connections?.redis,
          resend: state.settings?.connections?.resend,
          twilio: state.settings?.connections?.twilio,
          shopify: { configured: Boolean(live.SHOPIFY_ADMIN_TOKEN?.trim()), connected: shop.connected === true, reason: shop.reason },
          stripe: { configured: Boolean(live.STRIPE_SECRET_KEY?.trim()), connected: growth.connected === true, reason: growth.reason },
        }, now);
      });
      research = {
        examined,
        areas,
        prospects: found?.prospects?.length || 0,
        successful: assessResearch({ prospects: found?.prospects || [], shop, buxme: growth, env: live }).successful,
      };
      worker = await executeWorker();
    } catch (error) {
      await store.update(today, state => {
        if (state.settings?.tickRunId !== tickRunId) return;
        state.settings.tickLockUntil = null;
        delete state.settings.tickRunId;
        state.settings.lastHostedResult = { at: new Date(nowFn()).toISOString(), via: trigger || "dashboard", slot: gate.slot || null, finished: false, error: "Core autonomy cycle failed", sent: false };
      });
      throw error;
    }
    // Retain the lease through the separate paper-book work and durable finish.
    let trading = null;
    try {
      const priorBooks = books ? await books.load(today) : null;
      const remembered = await store.read(today);
      const chosen = preferBreadth(null, remembered.settings?.breadthForward);
      if (chosen) {
        await tradingStore.update(current => {
          current.breadthForward = preferBreadth(current.breadthForward, chosen);
        });
      }
      if(books) {
        const initial=hydrate(priorBooks,now)
        await tradingStore.update(current=>{
          for(const k of ['portfolio','equityPortfolio','strategies','equityStrategies','createdAt','equityCache'])current[k]=initial[k]
          current.equityFocusIndex=initial.equityFocusIndex||0
          current.hostedBooks=true
        })
      }
      trading = await runPaperTick({ store: tradingStore, fetchImpl, now, breadthBudgetMs: gate.hosted ? HOSTED_BREADTH_BUDGET_MS : undefined });
      const after = await tradingStore.read();
      if(books)await books.commit(today,priorBooks,after,trading);
      const slim = durableBreadth(after.breadthForward);
      if (slim && JSON.stringify(slim).length < 400_000) {
        await store.update(today, state => {
          state.settings ??= {};
          state.settings.breadthForward = slim;
        });
        trading = { ...trading, durable: store.mode, breadthSaved: true };
      }
    } catch (error) {
      trading = { ...(trading || {}), error: String(error.message || error).slice(0, 200), paperOnly: true, realMoney: false, durable: false };
    }
    const finishedAt = new Date(nowFn()).toISOString();
    await store.update(today, state => {
      state.settings ??= {};
      const result = {
        at: finishedAt,
        via: trigger || (force ? "forced" : "dashboard"),
        slot: gate.slot || null,
        finished: true,
        durationMs: Math.max(0, Date.parse(finishedAt) - now.getTime()),
        researchExamined: research?.examined ?? null,
        researchSuccessful: research?.successful === true,
        workerCompleted: worker?.completed?.length || 0,
        workerFailed: worker?.failed?.length || 0,
        tradingError: trading?.error ? String(trading.error).slice(0, 200) : null,
        recoveredMissed: gate.missed || 0,
        recoveredUnfinished: gate.recoverUnfinished === true,
        sent: false,
      };
      if (state.settings.tickRunId !== tickRunId) throw Object.assign(Error("Autonomy cycle lease superseded"), { status: 503 });
      state.settings.tickLockUntil = null;
      delete state.settings.tickRunId;
      state.settings.lastHostedResult = result;
      recordProactiveReview(state, new Date(finishedAt));
      if (gate.hosted) {
        recordRevenueWork(state,new Date(finishedAt));
        const history = Array.isArray(state.settings.hostedResults) ? state.settings.hostedResults : [];
        state.settings.hostedResults = [...history, result].slice(-8);
      }
    });
    const saved = await store.read(today);
    const dailyPrivateWork = gate.hosted && dailyQueue ? await scheduleDailyBusinessReview({queue:dailyQueue,snapshot:saved,env:applyVault(env,saved.vault),now:new Date(nowFn()),reasoner:env.JARVIS_ADAPTIVE_DAILY_PLAN==='true'?history=>reasonDaily({store,snapshot:saved,env:applyVault(env,saved.vault),now:new Date(nowFn()),history,fetchImpl,headers:requestHeaders}):null}) : null;
    const videoSchedule=gate.hosted&&dailyQueue&&database ? await dailyVideo({
      snapshot:saved,store,queue:dailyQueue,env,createTask,now:+nowFn(),
      marketing:createSupabaseStore({...database,fetchImpl,id:'marketing-review-v1',readCacheMs:0})
    }).catch(()=> 'unavailable') : null;
    return {
      videoSchedule,
      dailyPrivateWork,
      skipped: false,
      forced: force === true,
      worker,
      research,
      metrics,
      trading,
      duplicate: false,
      recoveredMissed: gate.missed || 0,
      recoveredUnfinished: gate.recoverUnfinished === true,
      nextTickAt: saved.settings?.nextTickAt,
      persistence: store.mode,
      autonomy: saved.settings?.lastAutonomy ?? null,
      ...publicNotices(saved),
      sent: false,
    };
  }

  return { handle, ingest, collectInbox, recordCallStatus, runDayTick, store, tradingStore, env, setFailOnce(value) { failOnce = value; } };

}

async function serveStatic(path) {
  const requested = path === "/" ? "/index.html" : path;
  const file = resolve(publicDir, normalize(`.${requested}`));
  const inside = relative(publicDir, file);
  if (inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) return json({ error: "Not found." }, 404);
  try {
    const body = await readFile(file);
    const type = file.endsWith(".css") ? "text/css; charset=utf-8" : file.endsWith(".js") || file.endsWith(".mjs") ? "text/javascript; charset=utf-8" : file.endsWith(".webmanifest") ? "application/manifest+json" : file.endsWith(".wav") ? "audio/wav" : file.endsWith(".ico") ? "image/x-icon" : "text/html; charset=utf-8";
    return new Response(body, {
      headers: {
        "Content-Type": type,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' wss://ai-gateway.vercel.sh; media-src 'self' blob:; img-src 'self' data:; base-uri 'none'; form-action 'self'",
      },
    });
  } catch {
    return json({ error: "Not found." }, 404);
  }
}
