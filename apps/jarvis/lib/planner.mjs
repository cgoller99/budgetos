import { randomUUID } from "node:crypto";
import { pickupDelay } from "./inbox.mjs";
import { nextResearch } from "./places.mjs";

function pushNotice(state, message, kind = "info", now = new Date()) {
  state.notifications ??= [];
  state.notifications.push({ id: randomUUID(), at: new Date(now).toISOString(), kind, message: String(message).slice(0, 280) });
  if (state.notifications.length > 40) state.notifications.splice(0, state.notifications.length - 40);
}

function remember(state, text, now = new Date()) {
  state.memory ??= [];
  const note = String(text ?? "").trim().slice(0, 400);
  if (!note) return;
  if (state.memory.some(item => item.text === note)) return;
  state.memory.push({ id: randomUUID(), at: new Date(now).toISOString(), text: note });
  if (state.memory.length > 60) state.memory.splice(0, state.memory.length - 60);
}

function scoreTask(task, now) {
  let score = Number(task.priority) || 3;
  if (task.dueAt && Date.parse(task.dueAt) <= Date.parse(now)) score += 4;
  if (task.business === "website-agency") score += 1;
  if (task.kind === "research") score += 1;
  if (task.status === "approved") score += 2;
  return score;
}

export function chooseNext(state, now = new Date()) {
  const followUp = pickupDelay(new Date(now), 0);
  const waiting = (state.drafts ?? []).filter(draft => draft.status === "needs-christian");
  const due = (state.tasks ?? []).filter(task => task.dueAt && !["completed", "rejected", "failed"].includes(task.status) && Date.parse(task.dueAt) <= Date.parse(now));
  const issues = (state.issues ?? []).filter(issue => issue.status === "open");
  const approved = (state.tasks ?? []).filter(task => task.status === "approved" && task.risk !== "high").sort((a, b) => scoreTask(b, now) - scoreTask(a, now));
  let action = "check-inbox";
  const route = nextResearch(state, 1);
  let summary = `No reply, deadline, or approved task is waiting. The next productive work is public business research in ${route.places[0]}. The route covers the United States, starting in Georgia, and is not limited to one city. Nothing will be sent.`;
  if (waiting.length) {
    action = "reply";
    summary = `${waiting[0].title} is first. ${waiting.length} decision${waiting.length === 1 ? "" : "s"} need Christian. Nothing will be sent.`;
  } else if (due.length) {
    action = "deadline";
    summary = `The next commitment is “${due[0].title}”. Nothing will be sent until it is approved.`;
  } else if (issues.length) {
    action = "fulfillment";
    summary = `Open fulfillment issue: ${issues[0].title}. Nothing will be purchased or sent.`;
  } else if (approved.length) {
    action = "approved";
    summary = `Next permitted work is “${approved[0].title}”. External sending, posting, and purchasing stay off.`;
  }
  return { action, summary, followUpAt: followUp.nextCheckBy, wait: followUp.summary };
}

export function daySlots(now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(now));
  if (hour < 9) return ["research", "agency-demo", "drivenest-research"];
  if (hour < 13) return ["agency-demo", "buxme-marketing", "research"];
  if (hour < 17) return ["drivenest-research", "agency-demo", "buxme-marketing"];
  return ["buxme-marketing", "research", "agency-demo"];
}

function ensureDemo(state, lead, now) {
  state.previews ??= [];
  state.drafts ??= [];
  if (state.previews.some(item => item.leadId === lead.id)) return null;
  let draft = (state.drafts ?? []).find(item => item.leadId === lead.id);
  if (!draft) {
    draft = {
      id: randomUUID(),
      business: "website-agency",
      leadId: lead.id,
      kind: "demo",
      title: `Website demo for ${lead.name}`.slice(0, 120),
      body: `Draft demonstration for ${lead.name}. Evidence: ${lead.evidence || lead.note || "Saved from public research."}\nThis page is not launched and was not sent.`,
      status: "draft",
      externalAction: "not_performed",
      createdAt: new Date(now).toISOString(),
    };
    state.drafts.push(draft);
  }
  const preview = {
    id: draft.id,
    draftId: draft.id,
    leadId: lead.id,
    messageId: `demo-${lead.id}`,
    prospect: lead.name,
    brief: `${lead.name} · ${lead.industry || "local business"}\n${lead.evidence || lead.note || ""}\nSource: ${lead.sourceUrl || "OpenStreetMap"}`.slice(0, 800),
    createdAt: draft.createdAt || new Date(now).toISOString(),
  };
  state.previews.push(preview);
  return preview;
}

function queueSafe(state, { title, detail, business, priority }, now) {
  state.tasks ??= [];
  if (state.tasks.some(task => task.title === title && !["rejected", "failed"].includes(task.status))) return null;
  if (state.tasks.length >= 200) return null;
  const task = {
    id: randomUUID(),
    title,
    detail: String(detail ?? "").slice(0, 4000),
    business,
    businessName: business === "drivenest" ? "DriveNest Auto Care" : business === "website-agency" ? "Website-building agency" : "Buxme",
    kind: /research|lookup|product/i.test(title) ? "research" : "status",
    risk: "low",
    priority,
    status: "approved",
    attempts: 0,
    model: { model: "notes" },
    createdAt: new Date(now).toISOString(),
    audit: [
      { type: "proposed", at: new Date(now).toISOString(), actor: "jarvis" },
      { type: "approved", at: new Date(now).toISOString(), actor: "jarvis" },
    ],
    externalSideEffects: [],
  };
  state.tasks.push(task);
  return task;
}

function etDay(value) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(value));
}

export function advanceAutonomy(state, { now = new Date(), ready = {} } = {}) {
  const report = { created: [], demos: [], blocked: [], notified: [] };
  state.settings ??= {};
  const day = etDay(now);
  state.settings.dayPlan = { at: new Date(now).toISOString(), slots: daySlots(now), day };
  const seeded = state.settings.lastAutonomy?.day === day;
  const slots = state.settings.dayPlan.slots;
  const open = (state.leads ?? []).filter(lead => lead.business === "website-agency" && lead.stage === "discovered" && lead.contacted !== true);

  if (!seeded && slots.includes("agency-demo")) {
    for (const lead of open.slice(0, 3)) {
      const demo = ensureDemo(state, lead, now);
      if (!demo) continue;
      report.demos.push(demo.prospect);
      remember(state, `Prepared an unsent website demo for ${lead.name}.`, now);
      pushNotice(state, `Website demo ready for ${lead.name}. Not launched.`, "demo", now);
      report.notified.push(lead.name);
    }
    const task = queueSafe(state, {
      title: "Qualify next agency prospects from saved research",
      detail: "Use only saved OpenStreetMap leads. Draft notes and demos only. Do not send mail or invent replies.",
      business: "website-agency",
      priority: 4,
    }, now);
    if (task) report.created.push(task.id);
  }

  if (!seeded && slots.includes("buxme-marketing")) {
    const task = queueSafe(state, {
      title: "Draft Buxme marketing notes for later review",
      detail: "Prepare one unsent marketing outline from recorded product facts only. Do not post a video, buy ads, or invent downloads.",
      business: "buxme",
      priority: 3,
    }, now);
    if (task) {
      report.created.push(task.id);
      pushNotice(state, "Buxme marketing draft queued. Nothing was posted.", "buxme", now);
    }
  }

  if (!seeded && slots.includes("drivenest-research")) {
    const task = queueSafe(state, {
      title: "Research DriveNest red V410 notes without inventing cost",
      detail: "Summarize open product questions. Do not invent delivered cost, margin, or inventory. Do not publish.",
      business: "drivenest",
      priority: 3,
    }, now);
    if (task) {
      report.created.push(task.id);
      pushNotice(state, "DriveNest research queued. Cost stays unknown until Shopify and supplier facts are saved.", "drivenest", now);
    }
  }

  if (!seeded && slots.includes("research")) {
    const route = nextResearch(state, 1);
    const task = queueSafe(state, {
      title: `Continue United States research toward ${route.places[0]}`,
      detail: "Use the hosted research route only. Retry queued cities first. Do not contact businesses.",
      business: "website-agency",
      priority: 5,
    }, now);
    if (task) report.created.push(task.id);
  }

  if (!ready.shopify) report.blocked.push({ id: "drivenest-cost", reason: "DriveNest supplier cost and Shopify admin stay missing. Research notes can still be prepared. No listing was published." });
  if (!ready.postal) report.blocked.push({ id: "outreach", reason: "Outreach stays off until the postal address is saved." });
  if (!ready.composio && !ready.inbox) report.blocked.push({ id: "inbox", reason: "Agency replies stay unread until Composio OAuth or an inbox address is saved." });
  if (!ready.twilio) report.blocked.push({ id: "calls", reason: "Owner calls stay off until the four Twilio values are saved." });
  for (const item of report.blocked) {
    if (!(state.notifications ?? []).some(note => note.message === item.reason && etDay(note.at) === day)) {
      pushNotice(state, item.reason, "blocked", now);
      remember(state, item.reason, now);
    }
  }
  if (!seeded) remember(state, `Day plan: ${slots.join(", ")}. Autonomous tasks created: ${report.created.length}. Demos: ${report.demos.length}.`, now);
  state.settings.lastAutonomy = {
    day,
    at: new Date(now).toISOString(),
    created: report.created.length,
    total: (state.settings.lastAutonomy?.day === day ? Number(state.settings.lastAutonomy.total) || 0 : 0) + report.created.length,
    demos: report.demos.length,
    blocked: report.blocked.map(item => item.id),
  };
  return report;
}

export function publicNotices(state) {
  return {
    notifications: (state.notifications ?? []).slice(-12),
    memory: (state.memory ?? []).slice(-8).map(item => ({ at: item.at, text: item.text })),
    dayPlan: state.settings?.dayPlan ?? null,
    blocked: (state.notifications ?? []).filter(item => item.kind === "blocked").slice(-6),
  };
}
