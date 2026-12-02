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
  };
}
