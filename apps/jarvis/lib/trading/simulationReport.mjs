import { readFileSync } from "node:fs";

let cached = null;
let cachedAt = 0;

export function loadSimulationReport() {
  if (cached && Date.now() - cachedAt < 60_000) return cached;
  try {
    const raw = readFileSync(new URL("./simulation-results.json", import.meta.url), "utf8");
    cached = JSON.parse(raw);
    cachedAt = Date.now();
    return cached;
  } catch {
    return null;
  }
}

export function loadAiCompare() {
  try {
    const raw = readFileSync(new URL("./simulation-ai-compare.json", import.meta.url), "utf8");
    const parsed = JSON.parse(raw);
    if (parsed.partial) return null;
    return parsed;
  } catch {
    return null;
  }
}

function slimBook(book) {
  if (!book) return null;
  const windows = {};
  for (const [key, row] of Object.entries(book.windows || {})) {
    windows[key] = {
      starting: row.starting,
      ending: row.ending,
      net: row.net,
      returnPct: row.returnPct,
      trades: row.trades,
      wins: row.wins,
      winRate: row.winRate,
      profitFactor: row.profitFactor,
      maxDrawdown: row.maxDrawdown,
      sharpe: row.sharpe,
      costs: row.costs,
      longNet: row.longNet,
      shortNet: row.shortNet,
      best: row.best,
      worst: row.worst,
      bestTrade: row.bestTrade,
      worstTrade: row.worstTrade,
      bestStrategy: row.bestStrategy,
      worstStrategy: row.worstStrategy,
      recentTrades: row.recentTrades,
      equityCurve: key === "walk_forward" ? row.equityCurve : undefined,
      benchmarkPrimary: row.benchmarkPrimary,
    };
  }
  return { id: book.id, label: book.label, windows, symbols: book.symbols };
}

export function simulationDashboard() {
  const report = loadSimulationReport();
  if (!report) return null;
  return {
    generatedAt: report.generatedAt,
    kind: "historical_simulation",
    realMoney: false,
    scoredThrough: report.scoredThrough,
    startingCash: report.startingCash,
    autonomousStartingCash: report.autonomousStartingCash,
    limitations: report.limitations || [],
    books: report.books || [],
    autonomous: report.autonomous || null,
    regimes: report.regimes || [],
    forward: report.forward || null,
    sources: report.sources || [],
    preserved: report.preserved || null,
    comparison: report.comparison || null,
    ai: report.ai || null,
    aiCompare: loadAiCompare(),
    refined: report.refined
      ? {
        rule: report.refined.rule,
        books: (report.refined.books || []).map(slimBook),
        autonomous: slimBook(report.refined.autonomous),
      }
      : null,
  };
}
