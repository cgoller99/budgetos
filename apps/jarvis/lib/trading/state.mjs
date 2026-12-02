import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { emptyPortfolio } from "./broker.mjs";
import { STRATEGY_IDS, STARTING_CASH, ISOLATION_NOTE } from "./constants.mjs";

export function emptyTradingState(now = new Date()) {
  return {
    version: 1,
    isolation: ISOLATION_NOTE,
    realMoneyEnabled: false,
    portfolio: emptyPortfolio(now),
    strategies: Object.fromEntries(STRATEGY_IDS.map(id => [id, {
      id,
      enabled: true,
      disabledReason: "",
      liveTrades: 0,
      livePnl: 0,
      lastBacktest: null,
    }])),
    observations: [],
    activity: [],
    lastTickAt: null,
    lastDataAt: null,
    lastBacktestAt: null,
    milestones: [],
    candlesCache: {},
    rankings: [],
    walkForward: null,
    createdAt: now.toISOString(),
  };
}

export function normalizeTradingState(parsed) {
  const base = emptyTradingState();
  if (!parsed || typeof parsed !== "object") return base;
  return {
    ...base,
    ...parsed,
    realMoneyEnabled: false,
    portfolio: {
      ...base.portfolio,
      ...(parsed.portfolio || {}),
      realMoneyDisabled: true,
      positions: Array.isArray(parsed.portfolio?.positions) ? parsed.portfolio.positions : [],
      closed: Array.isArray(parsed.portfolio?.closed) ? parsed.portfolio.closed : [],
      fills: Array.isArray(parsed.portfolio?.fills) ? parsed.portfolio.fills : [],
    },
    strategies: { ...base.strategies, ...(parsed.strategies || {}) },
    observations: Array.isArray(parsed.observations) ? parsed.observations.slice(-200) : [],
    activity: Array.isArray(parsed.activity) ? parsed.activity.slice(-300) : [],
    milestones: Array.isArray(parsed.milestones) ? parsed.milestones.slice(-50) : [],
    candlesCache: parsed.candlesCache && typeof parsed.candlesCache === "object" ? parsed.candlesCache : {},
    rankings: Array.isArray(parsed.rankings) ? parsed.rankings : [],
  };
}

export function createTradingStore({ directory, now = () => Date.now() } = {}) {
  if (!directory) throw new Error("Trading store requires an isolated directory.");
  const file = join(directory, "trading-state.json");
  let tail = Promise.resolve();

  function exclusive(operation) {
    const run = tail.then(operation, operation);
    tail = run.then(() => undefined, () => undefined);
    return run;
  }

  async function readUnlocked() {
    try {
      return normalizeTradingState(JSON.parse(await readFile(file, "utf8")));
    } catch (error) {
      if (error.code === "ENOENT") return emptyTradingState(new Date(now()));
      throw error;
    }
  }

  async function writeUnlocked(state) {
    await mkdir(directory, { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    const body = JSON.stringify(state);
    if (body.length > 2_500_000) throw new Error("Trading state too large.");
    await writeFile(temporary, `${body}\n`, { mode: 0o600 });
    await rename(temporary, file);
  }

  return {
    mode: "file",
    file,
    isolation: ISOLATION_NOTE,
    read() {
      return exclusive(async () => structuredClone(await readUnlocked()));
    },
    update(mutator) {
      return exclusive(async () => {
        const next = await readUnlocked();
        await mutator(next);
        next.realMoneyEnabled = false;
        next.portfolio.realMoneyDisabled = true;
        await writeUnlocked(next);
        return structuredClone(next);
      });
    },
  };
}

export function pushActivity(state, message, level = "info") {
  state.activity ??= [];
  state.activity.push({
    at: new Date().toISOString(),
    level,
    message: String(message).slice(0, 400),
  });
  if (state.activity.length > 300) state.activity = state.activity.slice(-300);
}

export function maybeMilestone(state, portfolioSnap) {
  const eq = portfolioSnap.equity;
  const start = portfolioSnap.startingCash || STARTING_CASH;
  const gain = (eq - start) / start;
  const checks = [
    { id: "plus_5", when: gain >= 0.05, message: "Paper equity is +5% from the $1,000 start (not real money)." },
    { id: "plus_10", when: gain >= 0.10, message: "Paper equity is +10% from start. Still paper-only." },
    { id: "trades_50", when: (state.portfolio.closed?.length || 0) >= 50, message: "50 paper trades closed. Review strategy rankings." },
    { id: "trades_500", when: (state.portfolio.closed?.length || 0) >= 500, message: "500 paper trades closed — research sample target reached." },
  ];
  state.milestones ??= [];
  const seen = new Set(state.milestones.map(item => item.id));
  for (const check of checks) {
    if (check.when && !seen.has(check.id)) {
      state.milestones.push({ id: check.id, at: new Date().toISOString(), message: check.message });
      pushActivity(state, check.message, "milestone");
    }
  }
}
