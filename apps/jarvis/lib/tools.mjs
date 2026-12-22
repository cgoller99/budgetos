import {businessOps} from './business-ops.mjs';
import {boundMemory} from './approved-memory.mjs';
import {planTool,proposePlan} from './plan-tool.mjs'
import { randomUUID } from "node:crypto";
import { briefing, businessDesk } from "./operator.mjs";
import { chooseWork } from "./discover.mjs";
import { publicIntegrations, applyVault } from "./vault.mjs";
import { readBuxme, readShopify, rememberSources, outreachStatus } from "./sources.mjs";
import { createTask, reviewTask, suggestTasks } from "./worker.mjs";
import { BUSINESSES } from "./store.mjs";
import { readPublicPage, searchPublicWeb } from "./webSearch.mjs";

const MAX_TOOL_CHARS = 6000;

import {proposalTool,propose} from './phase4.mjs'
export const TOOL_DEFINITIONS = [planTool,proposalTool,{type:'function',function:{name:'get_business_workflows',description:'Read three evidence-based business workflows, blockers, and private executable plan suggestions. No model or provider calls, no actions.',parameters:{type:'object',properties:{},additionalProperties:false}}},{type:'function',function:{name:'get_delegated_work',description:'Read the owner Windows task queue and signed completion status. Use before continuing unfinished work, reporting results, or proposing a retry. Never duplicates a task. No actions.',parameters:{type:'object',properties:{query:{type:'string',maxLength:120},limit:{type:'integer',minimum:1,maximum:8}},additionalProperties:false}}},
  {
    type: "function",
    function: {
      name: "get_system_health",
      description: "Check Jarvis system health: AI gateway, persistence, speech, spend ceiling, autonomy schedule, and service configuration. Use for status, health, or 'are you working' questions.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "get_integrations",
      description: "Check Guided setup / integration readiness (postal, inbox, Shopify, Twilio, Composio) without revealing secrets. Use when asked what is connected or missing.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "get_business_desk",
      description: "Read the live Agency/Buxme/DriveNest desk: waiting drafts, operator runs, calls, next recommended work, and recorded source answers. Use for business status and workload questions.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "get_business_metrics",
      description: "Read authorized live metrics: Stripe active subscription count for Buxme and Shopify listing/margin facts for DriveNest. Does not invent App Store downloads or unpublished costs.",
      parameters: {
        type: "object",
        properties: {
          area: { type: "string", enum: ["buxme", "drivenest", "both"], description: "Which business metrics to refresh" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_records",
      description: "List recorded tasks, leads, drafts, logs, or waiting replies from Jarvis memory.",
      parameters: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["tasks", "leads", "drafts", "logs", "waiting"] },
          business: { type: "string", enum: ["buxme", "website-agency", "drivenest"] },
          limit: { type: "integer", minimum: 1, maximum: 30 },
        },
        required: ["kind"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_task",
      description: "Create a proposed task in the queue. Does not execute it. Owner must approve before work runs.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", minLength: 3, maxLength: 180 },
          detail: { type: "string", maxLength: 4000 },
          business: { type: "string", enum: ["buxme", "website-agency", "drivenest"] },
        },
        required: ["title"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "review_task",
      description: "Approve or reject a proposed task by id. Approval queues it; it still does not send mail, spend money, or publish.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string" },
          decision: { type: "string", enum: ["approved", "rejected"] },
        },
        required: ["id", "decision"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "save_draft",
      description: "Save an unsent draft from owner-provided facts. Never sends, publishes, or purchases.",
      parameters: {
        type: "object",
        properties: {
          business: { type: "string", enum: ["buxme", "website-agency", "drivenest"] },
          title: { type: "string", maxLength: 120 },
          notes: { type: "string", minLength: 3, maxLength: 4000 },
          kind: { type: "string", enum: ["outreach", "listing", "campaign", "marketing", "development"] },
          leadId: { type: "string" },
        },
        required: ["business", "notes"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "suggest_workload",
      description: "Suggest next proposed tasks and the current chooseWork recommendation from recorded state.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "research_customers",
      description: "Run a bounded OpenStreetMap business research slice for a US city/area and record prospects. A scanned count is not a successful result. Does not contact anyone.",
      parameters: {
        type: "object",
        properties: {
          area: { type: "string", minLength: 2, maxLength: 80, description: "City or area name, e.g. Atlanta" },
        },
        required: ["area"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_work_tick",
      description: "Run one autonomy Work-now tick: bounded research plus worker for approved tasks. Research is successful only with usable evidence. Does not send outreach or spend money unless already authorized gates allow.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "review_inbox",
      description: "Pull or summarize agency inbox/replies path when connected. Reports waiting drafts that need Christian. Does not send replies.",
      parameters: {
        type: "object",
        properties: {
          pull: { type: "boolean", description: "If true, attempt a live inbox collect when configured" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "remember_fact",
      description: "Store an owner instruction, preference, business priority, or durable decision in shared Jarvis memory. Use when the owner says remember, prioritize, or prefer.",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", minLength: 3, maxLength: 500 },
          kind: { type: "string", enum: ["preference", "priority", "decision", "business", "instruction", "correction"] },
        },
        required: ["text"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "recall_memory",
      description: "Recall stored owner preferences, priorities, decisions, and durable notes from shared Jarvis memory.",
      parameters: {
        type: "object",
        properties: {
          limit: { type: "integer", minimum: 1, maximum: 30 },
          query: { type: "string", maxLength: 120 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_tools",
      description: "List Jarvis tools and the one-line job of each. Use after a tool returns ok false, or when you are not sure which tool can answer.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "search_web",
      description: "Search the public web, then read up to two result pages. Use for facts outside the owner's records. Cite the page title. If sources is empty, say so. Does not contact anyone or return a live market price.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", minLength: 2, maxLength: 160 },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_page",
      description: "Read one public http or https page and return a short excerpt. Use when a search result needs a closer look. Refuse private addresses. Do not invent text the page did not return.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", minLength: 8, maxLength: 400 },
        },
        required: ["url"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_trading_status",
      description: "Read paper-only Trading Intelligence status: equity, positions, rankings, research gate, and isolation notes. Never enables real-money trading and does not spend the AI ceiling.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
];

function clipJson(value) {
  const text = JSON.stringify(value);
  if (text.length <= MAX_TOOL_CHARS) return text;
  return JSON.stringify({ truncated: true, preview: text.slice(0, MAX_TOOL_CHARS - 80), note: "Tool result truncated for model context." });
}

function parseArgs(raw) {
  if (raw == null || raw === "") return {};
  if (typeof raw === "object") return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return { _parseError: "Tool arguments were not valid JSON." };
  }
}

function servicesSnapshot(ctx) {
  if (typeof ctx.services === "function") return ctx.services();
  return {
    aiGateway: { connected: Boolean(ctx.env?.AI_GATEWAY_API_KEY || ctx.env?.VERCEL_OIDC_TOKEN), note: "Pass services() from the app for a full health snapshot." },
    persistence: ctx.storeMode || "unknown",
  };
}

export async function executeTool(name, rawArgs, ctx) {
  const args = parseArgs(rawArgs);
  if (args._parseError) return clipJson({ ok: false, error: args._parseError });
  const state = ctx.state;
  const env = applyVault(ctx.env, state.vault);
  const now = ctx.now instanceof Date ? ctx.now : new Date(ctx.now || Date.now());

  try {
    switch (name) {
      case "get_business_workflows": {return clipJson(businessOps(state,env,now))}
      case "get_delegated_work": {if(typeof ctx.ops?.delegatedWork!=='function')return clipJson({ok:false,error:'Owner task source unavailable'});return clipJson(await ctx.ops.delegatedWork({query:String(args.query??'').slice(0,120),limit:args.limit}))}
      case "propose_delegated_work": {const p=proposePlan(args);if(!Array.isArray(ctx.delegations))return JSON.stringify({ok:false,error:'Delegation unavailable'});ctx.delegations.push(p.plan);return JSON.stringify(p)}
      case "propose_pc_draft": return propose(args,ctx);
      case "get_system_health": {
        const services = servicesSnapshot({ ...ctx, env });
        return clipJson({
          ok: true,
          checkedAt: now.toISOString(),
          services,
          autonomy: {
            nextTickAt: state.settings?.nextTickAt ?? null,
            lastAutonomy: state.settings?.lastAutonomy ?? null,
            lastHostedTick: state.settings?.lastHostedTick ?? null,
            tickLockUntil: state.settings?.tickLockUntil ?? null,
            research: state.settings?.sources?.research ?? null,
            hostedSeen: Boolean(state.settings?.lastHostedTick?.at),
          },
          counts: {
            tasks: state.tasks?.length ?? 0,
            leads: state.leads?.length ?? 0,
            drafts: state.drafts?.length ?? 0,
            waiting: (state.drafts ?? []).filter(d => d.status === "needs-christian").length,
            messages: state.messages?.length ?? 0,
          },
          gates: state.settings?.gates ?? null,
        });
      }
      case "get_integrations": {
        const guide = publicIntegrations(env, state.vault);
        return clipJson({
          ok: true,
          ready: guide.ready,
          missing: guide.missing,
          steps: guide.guide?.steps?.map(step => ({
            id: step.id,
            title: step.title,
            ready: step.ready,
            missing: step.missing,
            authUrl: step.authUrl || null,
          })) ?? [],
          activation: guide.activation || guide.guide?.activation || null,
          secretValuesIncluded: false,
        });
      }
      case "get_business_desk": {
        return clipJson({
          ok: true,
          briefing: briefing(state, now),
          desk: businessDesk(state),
          next: chooseWork(state),
          sources: state.settings?.sources ?? null,
        });
      }
      case "get_business_metrics": {
        const area = args.area || "both";
        const snapshot = {
          outreach: outreachStatus(env),
          research: state.settings?.sources?.research || { connected: false, reason: "Research not refreshed in this tool call." },
        };
        if (area === "buxme" || area === "both") snapshot.buxme = await readBuxme(env, ctx.fetchImpl);
        else snapshot.buxme = state.settings?.sources?.buxme || { connected: false, reason: "Not requested." };
        if (area === "drivenest" || area === "both") snapshot.drivenest = await readShopify(env, ctx.fetchImpl);
        else snapshot.drivenest = state.settings?.sources?.drivenest || { connected: false, reason: "Not requested." };
        rememberSources(state, snapshot, now);
        return clipJson({
          ok: true,
          checkedAt: now.toISOString(),
          buxme: snapshot.buxme,
          drivenest: snapshot.drivenest,
          outreach: snapshot.outreach,
          note: "App Store downloads and unpublished supplier quotes are never invented.",
        });
      }
      case "list_records": {
        const limit = Math.min(30, Math.max(1, Number(args.limit) || 12));
        const business = args.business;
        if (args.kind === "tasks") {
          const rows = (state.tasks ?? []).filter(t => !business || t.business === business).slice(-limit)
            .map(t => ({ id: t.id, title: t.title, status: t.status, business: t.business, risk: t.risk, kind: t.kind }));
          return clipJson({ ok: true, kind: "tasks", rows });
        }
        if (args.kind === "leads") {
          const rows = (state.leads ?? []).filter(l => !business || l.business === business).slice(-limit)
            .map(l => ({ id: l.id, name: l.name, business: l.business, stage: l.stage, note: l.note, contacted: l.contacted === true, evidence: l.evidence || "" }));
          return clipJson({ ok: true, kind: "leads", rows });
        }
        if (args.kind === "drafts") {
          const rows = (state.drafts ?? []).filter(d => !business || d.business === business).slice(-limit)
            .map(d => ({ id: d.id, title: d.title, business: d.business, status: d.status, kind: d.kind, externalAction: d.externalAction || "not_performed" }));
          return clipJson({ ok: true, kind: "drafts", rows });
        }
        if (args.kind === "logs") {
          const rows = (state.logs ?? []).slice(-limit).map(l => ({ at: l.at, message: l.message, level: l.level }));
          return clipJson({ ok: true, kind: "logs", rows });
        }
        if (args.kind === "waiting") {
          const rows = (state.drafts ?? []).filter(d => d.status === "needs-christian").slice(-limit)
            .map(d => ({ id: d.id, title: d.title, business: d.business, at: d.createdAt }));
          return clipJson({ ok: true, kind: "waiting", rows });
        }
        return clipJson({ ok: false, error: "Unknown kind." });
      }
      case "propose_task": {
        const task = createTask(state, {
          title: args.title,
          detail: args.detail || "",
          business: args.business || "buxme",
        }, env);
        return clipJson({ ok: true, task: { id: task.id, title: task.title, status: task.status, business: task.business, risk: task.risk }, executed: false });
      }
      case "review_task": {
        const task = reviewTask(state, args.id, args.decision);
        return clipJson({ ok: true, task: { id: task.id, title: task.title, status: task.status }, executed: false });
      }
      case "save_draft": {
        if (!BUSINESSES[args.business]) return clipJson({ ok: false, error: "Unknown business." });
        const notes = String(args.notes ?? "").trim();
        if (notes.length < 3) return clipJson({ ok: false, error: "Add facts. Jarvis will not invent them." });
        const draft = {
          id: randomUUID(),
          business: args.business,
          leadId: args.leadId ?? null,
          kind: ["outreach", "listing", "campaign", "marketing", "development"].includes(args.kind) ? args.kind : "marketing",
          title: String(args.title ?? "Untitled draft").trim().slice(0, 120) || "Untitled draft",
          body: `Draft for ${BUSINESSES[args.business].name}\n\n${notes.slice(0, 4000)}\n\nSource: owner facts via Jarvis tool. This was not sent, published, or purchased.`,
          status: "draft",
          externalAction: "not_performed",
          createdAt: now.toISOString(),
        };
        state.drafts ??= [];
        state.drafts.push(draft);
        state.logs ??= [];
        state.logs.push({ id: randomUUID(), at: now.toISOString(), level: "info", message: `Saved draft “${draft.title}”. Not sent.`, taskId: null });
        return clipJson({ ok: true, draft: { id: draft.id, title: draft.title, status: draft.status, business: draft.business }, sent: false });
      }
      case "suggest_workload": {
        const suggested = suggestTasks(state, env);
        return clipJson({
          ok: true,
          next: chooseWork(state),
          suggested: (suggested ?? []).slice(0, 8).map(t => ({ id: t.id, title: t.title, status: t.status, business: t.business })),
        });
      }
      case "research_customers": {
        if (typeof ctx.ops?.researchArea !== "function") {
          return clipJson({ ok: false, error: "Research runner is unavailable in this session." });
        }
        const area = String(args.area ?? "").trim();
        if (!/^[\p{L}\p{N}\s,.'-]{2,80}$/u.test(area)) {
          return clipJson({ ok: false, error: "Enter a city or area name, 2 to 80 characters." });
        }
        const result = await ctx.ops.researchArea(area);
        return clipJson({ ok: true, contacted: false, sent: false, ...result });
      }
      case "run_work_tick": {
        if (typeof ctx.ops?.runDayTick !== "function") {
          return clipJson({ ok: false, error: "Work tick runner is unavailable in this session." });
        }
        // Chat "work now" always forces a pass so the owner is not blocked by the 15-minute schedule.
        const result = await ctx.ops.runDayTick({ force: true });
        return clipJson({
          ok: true,
          skipped: Boolean(result.skipped),
          forced: result.forced === true,
          note: result.note || null,
          research: result.research || null,
          metrics: result.metrics || null,
          trading: result.trading ? { paperOnly: true, error: result.trading.error || null } : null,
          worker: result.worker ? {
            completed: result.worker.completed?.length || 0,
            failed: result.worker.failed?.length || 0,
            blocked: result.worker.blocked?.length || 0,
            drafts: result.worker.drafts?.length || 0,
          } : null,
          nextTickAt: result.nextTickAt || null,
          sent: false,
        });
      }
      case "review_inbox": {
        const waiting = (state.drafts ?? []).filter(d => d.status === "needs-christian").map(d => ({
          id: d.id, title: d.title, business: d.business, at: d.createdAt,
        }));
        if (args.pull === true && typeof ctx.ops?.collectInbox === "function") {
          const pulled = await ctx.ops.collectInbox("chat-tool");
          return clipJson({
            ok: true,
            pulled: true,
            created: pulled.created ?? 0,
            connected: pulled.connected !== false,
            decision: pulled.decision || pulled.note || null,
            waiting,
            sent: false,
          });
        }
        return clipJson({
          ok: true,
          pulled: false,
          waiting,
          operator: briefing(state, now).operator,
          note: waiting.length ? "Replies/drafts waiting on Christian are listed. Nothing was sent." : "No reply draft is waiting.",
        });
      }
      case "remember_fact": {
        const text = String(args.text ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
        if (text.length < 3) return clipJson({ ok: false, error: "Memory text is too short." });
        state.memory ??= [];
        if (state.memory.some(item => item.text === text)) {
          return clipJson({ ok: true, saved: false, duplicate: true, text, note: "Already stored." });
        }
        const entry = {
          id: randomUUID(),
          at: now.toISOString(),
          text,
          kind: ["preference", "priority", "decision", "business", "instruction", "correction"].includes(args.kind) ? args.kind : "instruction",
        };
        state.memory.push(entry);
        boundMemory(state);
        state.logs ??= [];
        state.logs.push({ id: randomUUID(), at: now.toISOString(), level: "info", message: `Remembered: ${text}`, taskId: null });
        return clipJson({ ok: true, saved: true, entry, durable: true });
      }
      case "recall_memory": {
        const limit = Math.min(30, Math.max(1, Number(args.limit) || 12));
        const query = String(args.query ?? "").trim().toLowerCase();
        let rows = [...(state.memory ?? [])];
        if (query) rows = rows.filter(item => String(item.text || "").toLowerCase().includes(query));
        rows = rows.slice(-limit).reverse();
        return clipJson({ ok: true, count: rows.length, rows });
      }
      case "list_tools":
        return clipJson({
          ok: true,
          tools: TOOL_DEFINITIONS.map(tool => ({ name: tool.function.name, description: tool.function.description })),
        });
      case "search_web": {
        const found = await searchPublicWeb({ query: args.query, fetchImpl: ctx.fetchImpl });
        return clipJson(found);
      }
      case "read_page": {
        const page = await readPublicPage({ url: args.url, fetchImpl: ctx.fetchImpl });
        return clipJson(page);
      }
      case "get_trading_status": {
        if (typeof ctx.ops?.tradingDashboard !== "function") {
          return clipJson({
            ok: false,
            paperOnly: true,
            realMoneyEnabled: false,
            error: "Trading Intelligence store is unavailable in this session.",
          });
        }
        const dash = await ctx.ops.tradingDashboard();
        return clipJson({
          ok: true,
          paperOnly: true,
          realMoneyEnabled: false,
          aiSpendUsed: false,
          isolation: dash.isolation,
          portfolio: dash.portfolio,
          books: (dash.books || []).map(book => ({
            label: book.label,
            equity: book.portfolio?.equity,
            cash: book.portfolio?.cash,
            strategyReturn: book.strategyReturn,
            benchmark: book.benchmark,
            excessReturn: book.excessReturn,
          })),
          equityHistoryNote: dash.equityHistoryNote,
          winRate: dash.winRate,
          profitFactor: dash.profitFactor,
          rankings: (dash.rankings || []).slice(0, 8),
          researchGate: dash.researchGate,
          tradeReview: dash.tradeReview,
          lastTickAt: dash.lastTickAt,
          note: "Paper-only. Crypto and US equity books are separate $1,000 accounts. Benchmarks are buy-and-hold BTC and SPY over the stored free history. Targets of 500 trades and PF>1.5 are preliminary research gates, not proof of future profitability.",
        });
      }
      default:
        return clipJson({ ok: false, error: `Unknown tool: ${name}` });
    }
  } catch (error) {
    return clipJson({ ok: false, error: String(error.message || error).slice(0, 300) });
  }
}
