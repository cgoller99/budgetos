/** Slim index of stored simulations. Nothing here is a live fill or real-money result. */
import { dashboardArtifactStamp, readDashboardArtifact } from "./dashboardArtifact.mjs";

// Literal URL references let Next's file tracer package every research input.
const FILES = {
  "simulation-breadth.json": new URL("./simulation-breadth.json", import.meta.url),
  "simulation-consistency.json": new URL("./simulation-consistency.json", import.meta.url),
  "simulation-results.json": new URL("./simulation-results.json", import.meta.url),
  "simulation-ai-compare.json": new URL("./simulation-ai-compare.json", import.meta.url),
};

let cache = null;

function readJson(name) {
  return { data: readDashboardArtifact(FILES[name]) };
}


function portfolioRow(fields) {
  return {
    kind: "historical_simulation",
    realMoney: false,
    entryPrice: null,
    ...fields,
  };
}

function tradeRow(fields) {
  return {
    kind: "historical_simulation",
    realMoney: false,
    side: fields.side || "long",
    entryPrice: fields.entryPrice ?? null,
    exitPrice: fields.exitPrice ?? null,
    size: fields.size ?? null,
    fees: fields.fees ?? null,
    slippage: null,
    risk: fields.risk || "Not recorded on this trade.",
    recorded: true,
    ...fields,
  };
}

function build() {
  const breadth = readJson("simulation-breadth.json").data;
  const consistency = readJson("simulation-consistency.json").data;
  const results = readJson("simulation-results.json").data;
  const compare = readJson("simulation-ai-compare.json").data;
  const portfolios = [];
  const trades = [];

  for (const book of breadth.books || []) {
    const full = book.windows?.full;
    portfolios.push(portfolioRow({
      portfolio: book.id,
      strategy: `${book.spec?.signal || "rule"} ${book.spec?.lookback || ""}`.trim(),
      asset: book.market || null,
      source: "breadth",
      starting: full?.starting ?? null,
      ending: full?.ending ?? null,
      net: full?.net ?? null,
      maxDrawdown: full?.maxDrawdown ?? null,
      costs: full?.costs ?? null,
      trades: full?.trades ?? (book.trades || []).length,
      winRate: full?.winRate ?? null,
      from: book.trades?.[0]?.entry || null,
      to: book.trades?.at?.(-1)?.exit || null,
    }));
    for (const trade of book.trades || []) {
      trades.push(tradeRow({
        portfolio: book.id,
        strategy: book.spec?.signal || "breadth",
        asset: trade.symbol,
        entry: trade.entry || null,
        exit: trade.exit || null,
        pnl: trade.pnl,
        reason: trade.reason || "Not recorded.",
        source: "breadth",
      }));
    }
  }

  for (const book of consistency.books || []) {
    for (const variant of book.variants || []) {
      portfolios.push(portfolioRow({
        portfolio: book.id,
        strategy: variant.name,
        asset: null,
        source: "consistency",
        starting: variant.starting,
        ending: variant.ending,
        net: variant.net,
        maxDrawdown: variant.maxDrawdown,
        costs: variant.costs,
        trades: variant.trades,
        winRate: variant.winRate,
        benchmarkNet: consistency.benchmarks?.spy?.net ?? null,
        from: consistency.trainCut || null,
        to: consistency.testThrough || null,
      }));
      for (const trade of [...(variant.largestWins || []), ...(variant.largestLosses || [])]) {
        trades.push(tradeRow({
          portfolio: book.id,
          strategy: variant.name,
          asset: trade.symbol,
          entry: trade.entry || null,
          exit: trade.exit || null,
          pnl: trade.pnl,
          reason: "Largest recorded result in this study. The full blotter is not stored on the variant.",
          source: "consistency-extreme",
        }));
      }
    }
  }

  const passive = consistency.benchmarks || {};
  for (const [name, row] of Object.entries(passive)) {
    if (!row || typeof row !== "object" || !Number.isFinite(row.ending)) continue;
    portfolios.push(portfolioRow({
      portfolio: "passive",
      strategy: name,
      asset: name.startsWith("spy") ? "SPY" : null,
      source: "benchmark",
      starting: 10000,
      ending: row.ending,
      net: row.net ?? null,
      maxDrawdown: row.maxDrawdown ?? null,
      costs: 0,
      trades: null,
      from: consistency.trainCut || null,
      to: consistency.testThrough || null,
    }));
  }

  for (const book of [...(results.books || []), results.autonomous].filter(Boolean)) {
    const row = book.windows?.walk_forward;
    if (!row) continue;
    portfolios.push(portfolioRow({
      portfolio: book.id,
      strategy: row.bestStrategy?.id || book.kind || "walk-forward",
      asset: null,
      source: "walk-forward",
      starting: row.starting,
      ending: row.ending,
      net: row.net,
      maxDrawdown: row.maxDrawdown,
      costs: row.costs,
      trades: row.trades,
      winRate: row.winRate,
      benchmarkNet: row.benchmarkPrimary?.net ?? null,
      from: row.from || null,
      to: row.to || null,
    }));
    for (const trade of row.recentTrades || []) {
      trades.push(tradeRow({
        portfolio: book.id,
        strategy: trade.strategyId || "walk-forward",
        asset: trade.symbol,
        side: trade.side || "long",
        entry: trade.openedAt || null,
        exit: trade.closedAt || null,
        pnl: trade.pnl,
        reason: trade.reason || "Not recorded.",
        source: "walk-forward-recent",
      }));
    }
  }

  const models = [{
    name: "none",
    called: compare.ai?.called === true,
    costCents: compare.ai?.costCents || 0,
    note: compare.ai?.note || "No model record is stored.",
    source: "ai-compare",
    recorded: true,
    realMoney: false,
  }];

  return {
    kind: "historical_simulation",
    realMoney: false,
    note: "Prior simulations, including losing variants. These rows are not the live forward books and are not real-money performance. Entry and exit prices were not stored on these historical trades.",
    portfolios,
    trades,
    models,
  };
}

export function historyIndex() {
  const stamp = Object.values(FILES).map(dashboardArtifactStamp).join(":");
  if (!cache || cache.stamp !== stamp) cache = { stamp, value: build() };
  return cache.value;
}
