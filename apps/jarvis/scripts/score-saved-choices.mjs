/** Score stored model replies locally. It does not call the AI Gateway or place an order. */
import { readFile, writeFile } from "node:fs/promises";
import { setDefaultResultOrder } from "node:dns";
import { fetchHistory, parseNasdaqDaily, parseNasdaqDividends } from "../lib/trading/marketData.mjs";
import { closedBars, selectStrategy } from "../lib/trading/simulation.mjs";
import {
  TRAIN_CUT,
  VALID_CUT,
  THREE_CUT,
  acceptChoice,
  assemble,
  bookDefinitions,
  parseModelChoices,
  rowsFor,
  scoreLocked,
  windowsFor,
} from "./run-ai-live.mjs";

try { setDefaultResultOrder("ipv4first"); } catch { /* retry still covers a slow quote host */ }

const MAJORS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT"];
const MEMES = ["DOGEUSDT", "SHIBUSDT", "PEPEUSDT", "BONKUSDT"];
const STOCKS = ["AAPL", "MSFT", "NVDA", "TSLA", "AMZN", "GOOGL", "META"];
const ETFS = ["SPY", "QQQ", "VOO", "VTI", "SCHD"];
const HEADERS = { Accept: "application/json", Origin: "https://www.nasdaq.com", Referer: "https://www.nasdaq.com/" };

async function loadCrypto(symbol) {
  return closedBars(await fetchHistory({ symbol, interval: "1d", bars: 1200 }));
}

async function loadEquity(symbol, assetClass) {
  const to = new Date().toISOString().slice(0, 10);
  const url = `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/historical?assetclass=${assetClass}&fromdate=2023-01-01&todate=${to}&limit=1200`;
  let last = "no response";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error(`Nasdaq ${symbol} ${response.status}`);
      const bars = closedBars(parseNasdaqDaily(await response.json(), symbol));
      let dividends = [];
      try {
        const div = await fetch(`https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/dividends?assetclass=${assetClass}`, {
          headers: HEADERS,
          signal: AbortSignal.timeout(15000),
        });
        if (div.ok) dividends = parseNasdaqDividends(await div.json());
      } catch { /* dividends are optional for the price test */ }
      return { bars, dividends };
    } catch (error) {
      last = String(error?.message || error);
      await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  throw new Error(last);
}

function choicesFrom(calls, model, purpose, symbols) {
  const call = calls.find(item => item.model === model && item.purpose === purpose && String(item.status) === "200");
  if (!call) return [];
  return parseModelChoices(call.reply, symbols);
}

const input = process.argv[2];
const output = process.argv[3];
if (!input || !output) {
  console.error("usage: node score-saved-choices.mjs calls.json out.json");
  process.exit(1);
}

const calls = JSON.parse(await readFile(input, "utf8"));
const loaded = new Map();
for (const symbol of [...MAJORS, ...MEMES]) {
  const bars = await loadCrypto(symbol);
  loaded.set(symbol, { symbol, bars, dividends: [], costModel: "crypto", borrow: 1, liquidity: MEMES.includes(symbol) ? 50 : 0 });
  console.log("loaded", symbol, bars.length);
}
for (const symbol of STOCKS) {
  const equity = await loadEquity(symbol, "stocks");
  loaded.set(symbol, { symbol, bars: equity.bars, dividends: equity.dividends, costModel: "us-equity", borrow: 0.3, liquidity: 0 });
  console.log("loaded", symbol, equity.bars.length);
}
for (const symbol of ETFS) {
  const equity = await loadEquity(symbol, "etf");
  loaded.set(symbol, { symbol, bars: equity.bars, dividends: equity.dividends, costModel: "us-equity", borrow: 0.3, liquidity: 0 });
  console.log("loaded", symbol, equity.bars.length);
}

const prepared = [...loaded.values()].map(row => {
  const train = row.bars.filter(bar => bar.openTime < TRAIN_CUT);
  const three = row.bars.filter(bar => bar.openTime < THREE_CUT);
  return {
    ...row,
    trainRows: train.length >= 80 ? rowsFor(train, row.costModel, row.borrow) : [],
    threeRows: three.length >= 80 ? rowsFor(three, row.costModel, row.borrow) : [],
  };
});
const symbols = new Set(prepared.map(row => row.symbol));
const models = [...new Set(calls.filter(call => call.purpose === "train_choice" && String(call.status) === "200").map(call => call.model))];
const decisions = Object.fromEntries(models.map(model => [model, {
  choices: choicesFrom(calls, model, "train_choice", symbols),
  revised: choicesFrom(calls, model, "validation_revision", symbols),
  threeChoices: choicesFrom(calls, model, "three_year_choice", symbols),
}]));

function materialize(choiceRows, rowSource, from, riskMode) {
  const scored = {};
  for (const row of prepared) {
    const sourceRows = rowSource === "three" ? row.threeRows : row.trainRows;
    const choice = acceptChoice((choiceRows || []).find(item => item.symbol === row.symbol), sourceRows);
    const locked = riskMode === "adaptive" ? choice : { ...choice, risk: 0.005 };
    scored[row.symbol] = {
      trades: scoreLocked(row.bars, from, locked, row.costModel, row.borrow),
      bars: row.bars,
      costModel: row.costModel,
      dividends: row.dividends,
      liquidity: row.liquidity,
      choice: locked,
    };
  }
  return scored;
}

const deterministic = prepared.map(row => {
  const picked = selectStrategy(row.bars.filter(bar => bar.openTime < TRAIN_CUT), {
    costModel: row.costModel,
    borrowBpsPerBar: row.borrow,
    riskFraction: 0.005,
  });
  return { symbol: row.symbol, strategy: picked?.strategyId || "cash", risk: 0.005 };
});
const threeDeterministic = prepared.map(row => {
  const picked = selectStrategy(row.bars.filter(bar => bar.openTime < THREE_CUT), {
    costModel: row.costModel,
    borrowBpsPerBar: row.borrow,
    riskFraction: 0.005,
  });
  return { symbol: row.symbol, strategy: picked?.strategyId || "cash", risk: 0.005 };
});

const testTo = Math.max(...prepared.map(row => row.bars.at(-1)?.openTime || 0));
const books = bookDefinitions(loaded);
const testWindows = windowsFor(VALID_CUT, testTo);
const threeWindows = windowsFor(THREE_CUT, testTo);

function protocol(id, note, baseChoices, rowSource, from, windows) {
  const approaches = { deterministic: materialize(baseChoices, rowSource, from, "fixed") };
  for (const [model, decision] of Object.entries(decisions)) {
    const rows = id.startsWith("three") ? decision.threeChoices : decision.choices;
    if (rows.length) {
      approaches[model] = materialize(rows, rowSource, from, "fixed");
      approaches[`${model} adaptive risk`] = materialize(rows, rowSource, from, "adaptive");
    }
    if (!id.startsWith("three") && decision.revised.length) {
      approaches[`${model} revised`] = materialize(decision.revised, rowSource, from, "fixed");
    }
  }
  return {
    id,
    note,
    books: books.map(book => ({
      id: book.id,
      label: book.label,
      start: book.cash,
      approaches: Object.fromEntries(Object.entries(approaches).map(([name, scored]) => [name, assemble(book, scored, windows)?.windows || {}])),
    })),
    choices: Object.fromEntries(Object.entries(approaches).map(([name, scored]) => [
      name,
      Object.fromEntries(Object.entries(scored).map(([symbol, row]) => [symbol, row.choice])),
    ])),
  };
}

const report = {
  kind: "paper_ai_live_local_score",
  realMoney: false,
  ordersPlaced: 0,
  generatedAt: new Date().toISOString(),
  note: "Scored from the stored production replies. This process did not call the AI Gateway.",
  protocols: [
    protocol("held_out_from_2025", "Choices were locked from bars through 2024-06-30.", deterministic, "train", VALID_CUT, testWindows),
    protocol("three_year_from_2024", "Choices were locked from bars before 2024.", threeDeterministic, "three", THREE_CUT, threeWindows),
  ],
};
await writeFile(output, JSON.stringify(report));
console.log("wrote", output);
