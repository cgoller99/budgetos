/** Deterministic interpreter for a model-written paper rule. No orders and no leverage. */

export const UTILIZATIONS = [0.25, 0.5, 0.75, 1];
export const ENTRIES = ["sma_cross", "rsi", "breakout", "momentum", "pullback", "trend"];
const FASTS = [10, 20, 40];
const SLOWS = [50, 100, 150];
const HOLDS = [10, 20, 60, 120];
const STOPS = [0, 2, 4];
const CORES = [0, 0.25, 0.5, 0.75, 1];
const RSIS = [25, 35, 45];

function nearest(value, choices) {
  const number = Number(value);
  if (!Number.isFinite(number)) return choices[0];
  let best = choices[0];
  for (const choice of choices) {
    if (Math.abs(choice - number) < Math.abs(best - number)) best = choice;
  }
  return best;
}

function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

export function snapSpec(raw, allowed) {
  const universe = allowed instanceof Set ? allowed : new Set(allowed || []);
  const names = (list) => [...new Set((Array.isArray(list) ? list : []).map(item => String(item || "")).filter(symbol => universe.has(symbol)))];
  const coreSymbols = names(raw?.coreSymbols);
  const activeSymbols = names(raw?.activeSymbols).filter(symbol => !coreSymbols.includes(symbol));
  if (!coreSymbols.length && !activeSymbols.length) return null;
  const entry = ENTRIES.includes(raw?.entry) ? raw.entry : "trend";
  const side = raw?.side === "long_short" ? "long_short" : "long";
  let coreWeight = CORES.includes(Number(raw?.coreWeight)) ? Number(raw.coreWeight) : nearest(raw?.coreWeight, CORES);
  if (!coreSymbols.length) coreWeight = 0;
  if (!activeSymbols.length) coreWeight = 1;
  return {
    coreSymbols,
    activeSymbols,
    coreWeight,
    side,
    entry,
    fast: nearest(raw?.fast, FASTS),
    slow: nearest(raw?.slow, SLOWS),
    hold: nearest(raw?.hold ?? raw?.maxHold, HOLDS),
    stopAtr: nearest(raw?.stopAtr, STOPS),
    rsi: nearest(raw?.rsi ?? raw?.threshold, RSIS),
    note: String(raw?.note || raw?.reason || "").replace(/\s+/g, " ").slice(0, 160),
  };
}

export function parseSpec(text, allowed) {
  const source = String(text || "").replace(/```json|```/gi, "");
  const match = source.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return snapSpec(JSON.parse(match[0]), allowed);
  } catch {
    return null;
  }
}

export function parseLock(text, ids) {
  const source = String(text || "").replace(/```json|```/gi, "");
  const match = source.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const body = JSON.parse(match[0]);
    const id = String(body.lock || body.id || "");
    if (id === "cash") return { id: "cash" };
    if (ids.has(id)) return { id };
  } catch {
    return null;
  }
  return null;
}

function rollingSma(values, period) {
  const out = new Float64Array(values.length);
  out.fill(NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function rollingRsi(close, period) {
  const out = new Float64Array(close.length);
  out.fill(NaN);
  let gains = 0;
  let losses = 0;
  for (let i = 1; i < close.length; i += 1) {
    const delta = close[i] - close[i - 1];
    if (delta >= 0) gains += delta;
    else losses -= delta;
    if (i > period) {
      const old = close[i - period] - close[i - period - 1];
      if (old >= 0) gains -= old;
      else losses += old;
    }
    if (i >= period) {
      if (losses === 0) out[i] = 100;
      else {
        const rs = (gains / period) / (losses / period);
        out[i] = 100 - 100 / (1 + rs);
      }
    }
  }
  return out;
}

function rollingAtr(bars, period) {
  const out = new Float64Array(bars.length);
  out.fill(NaN);
  const tr = new Float64Array(bars.length);
  for (let i = 1; i < bars.length; i += 1) {
    const high = bars[i].high;
    const low = bars[i].low;
    const prev = bars[i - 1].close;
    tr[i] = Math.max(high - low, Math.abs(high - prev), Math.abs(low - prev));
  }
  let sum = 0;
  for (let i = 1; i < bars.length; i += 1) {
    sum += tr[i];
    if (i > period) sum -= tr[i - period];
    if (i >= period) out[i] = sum / period;
  }
  return out;
}

function rollingExtreme(values, period, max) {
  const out = new Float64Array(values.length);
  out.fill(NaN);
  for (let i = period; i < values.length; i += 1) {
    let extreme = max ? -Infinity : Infinity;
    for (let j = i - period; j < i; j += 1) extreme = max ? Math.max(extreme, values[j]) : Math.min(extreme, values[j]);
    out[i] = extreme;
  }
  return out;
}

export function precomputeSymbol(bars) {
  const ordered = [...(bars || [])].filter(bar => bar?.close > 0 && bar?.open > 0).sort((a, b) => a.openTime - b.openTime);
  const n = ordered.length;
  const close = new Float64Array(n);
  const open = new Float64Array(n);
  const high = new Float64Array(n);
  const low = new Float64Array(n);
  const time = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    close[i] = ordered[i].close;
    open[i] = ordered[i].open;
    high[i] = ordered[i].high || ordered[i].close;
    low[i] = ordered[i].low || ordered[i].close;
    time[i] = ordered[i].openTime;
  }
  const sma = {};
  for (const period of [...FASTS, ...SLOWS]) sma[period] = rollingSma(close, period);
  return {
    symbol: ordered[0]?.symbol || "",
    n,
    close,
    open,
    high,
    low,
    time,
    sma,
    rsi: rollingRsi(close, 14),
    atr: rollingAtr(ordered, 14),
    rollHigh: { 20: rollingExtreme(high, 20, true), 55: rollingExtreme(high, 55, true) },
    rollLow: { 20: rollingExtreme(low, 20, false), 55: rollingExtreme(low, 55, false) },
  };
}

export function signalAt(prep, index, spec) {
  if (!prep || index < 0 || index >= prep.n) return 0;
  const close = prep.close[index];
  const fast = prep.sma[spec.fast]?.[index];
  const slow = prep.sma[spec.slow]?.[index];
  let signal = 0;
  if (spec.entry === "sma_cross") {
    if (Number.isFinite(fast) && Number.isFinite(slow) && fast !== slow) signal = fast > slow ? 1 : -1;
  } else if (spec.entry === "rsi") {
    const rsi = prep.rsi[index];
    if (Number.isFinite(rsi)) {
      if (rsi <= spec.rsi) signal = 1;
      else if (rsi >= 100 - spec.rsi) signal = -1;
    }
  } else if (spec.entry === "breakout") {
    const look = spec.slow >= 100 ? 55 : 20;
    const hi = prep.rollHigh[look][index];
    const lo = prep.rollLow[look][index];
    if (Number.isFinite(hi) && close > hi) signal = 1;
    else if (Number.isFinite(lo) && close < lo) signal = -1;
  } else if (spec.entry === "momentum") {
    const look = spec.fast;
    if (index >= look && prep.close[index - look] > 0) {
      const change = close / prep.close[index - look] - 1;
      const gate = spec.rsi >= 45 ? 0.08 : spec.rsi >= 35 ? 0.04 : 0.02;
      if (change >= gate) signal = 1;
      else if (change <= -gate) signal = -1;
    }
  } else if (spec.entry === "pullback") {
    const rsi = prep.rsi[index];
    if (Number.isFinite(slow) && Number.isFinite(rsi) && close > slow && rsi <= spec.rsi + 10) signal = 1;
    else if (Number.isFinite(slow) && close < slow) signal = -1;
  } else if (Number.isFinite(slow)) {
    signal = close >= slow ? 1 : -1;
  }
  if (spec.side !== "long_short" && signal < 0) return 0;
  return signal;
}

function buyPx(price, cost) {
  return price * (1 + (cost.spread / 2 + cost.slip + cost.fee) / 10_000);
}
function sellPx(price, cost) {
  return price * (1 - (cost.spread / 2 + cost.slip + cost.sell) / 10_000);
}

function dateKey(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function runActive(prep, spec, budget, cost, from, to, liquidityBps, record) {
  let start = 0;
  while (start < prep.n && prep.time[start] < from) start += 1;
  if (start >= prep.n || !(budget > 0)) return { pnl: 0, trades: 0, wins: 0, costs: 0, points: [], endEquity: budget };
  let cash = budget;
  let shares = 0;
  let entryI = -1;
  let entryNotional = 0;
  let stop = 0;
  let pending = 0;
  let trades = 0;
  let wins = 0;
  let costs = 0;
  const points = record?.points ? [] : null;
  const foldPnl = record?.folds ? new Array(record.folds.length).fill(0) : null;

  function foldAdd(openedAt, amount) {
    if (!foldPnl) return;
    for (let i = 0; i < record.folds.length; i += 1) {
      const fold = record.folds[i];
      if (openedAt >= fold.from && openedAt < fold.to) foldPnl[i] += amount;
    }
  }

  function closeAt(i, rawPrice) {
    if (!shares) return;
    const side = Math.sign(shares);
    const fill = side > 0 ? sellPx(rawPrice, cost) : buyPx(rawPrice, cost);
    const held = Math.max(1, i - entryI);
    const borrow = side < 0 ? Math.abs(shares) * prep.open[entryI] * cost.borrow * held / 10_000 : 0;
    const extra = Math.abs(shares) * prep.open[entryI] * liquidityBps / 10_000;
    const proceeds = side > 0 ? shares * fill : cash - Math.abs(shares) * fill;
    const tradePnl = proceeds - borrow - extra - (side > 0 ? entryNotional : entryNotional);
    cash = side > 0 ? proceeds - extra : proceeds - borrow - extra;
    costs += Math.abs(shares) * prep.open[entryI] * (cost.fee + cost.sell + cost.spread + cost.slip * 2) / 10_000 + borrow + extra;
    trades += 1;
    if (tradePnl > 0) wins += 1;
    foldAdd(prep.time[i], tradePnl);
    shares = 0;
    entryI = -1;
    stop = 0;
    entryNotional = 0;
  }

  for (let i = Math.max(1, start); i < prep.n && prep.time[i] <= to; i += 1) {
    if (shares && entryI < i) {
      const side = Math.sign(shares);
      const stopped = spec.stopAtr > 0 && ((side > 0 && prep.low[i] <= stop) || (side < 0 && prep.high[i] >= stop));
      if (stopped) closeAt(i, stop);
      else if (i - entryI >= spec.hold) closeAt(i, prep.close[i]);
    }
    if (pending && prep.time[i] >= from) {
      if (shares && Math.sign(shares) !== pending) closeAt(i, prep.open[i]);
      if (!shares && pending && cash > 0) {
        const fill = pending > 0 ? buyPx(prep.open[i], cost) : sellPx(prep.open[i], cost);
        if (fill > 0) {
          const qty = cash / fill;
          entryNotional = cash;
          if (pending > 0) {
            shares = qty;
            cash = 0;
          } else {
            shares = -qty;
            cash += qty * fill;
          }
          entryI = i;
          const atr = prep.atr[i - 1];
          stop = Number.isFinite(atr) && spec.stopAtr > 0 ? prep.open[i] + (pending > 0 ? -1 : 1) * spec.stopAtr * atr : 0;
        }
      }
    }
    pending = signalAt(prep, i, spec);
    if (points) {
      const price = prep.close[i];
      points.push({ t: prep.time[i], equity: cash + shares * price, gross: Math.abs(shares) * price, base: budget });
    }
  }
  let last = start;
  while (last + 1 < prep.n && prep.time[last + 1] <= to) last += 1;
  if (shares && entryI < last) closeAt(last, prep.close[last]);
  else if (shares) {
    cash = entryNotional;
    shares = 0;
  }
  return { pnl: cash - budget, trades, wins, costs, points: points || [], foldPnl, endEquity: cash };
}

function buyAndHold(prep, budget, cost, from, to, liquidityBps, dividends, recordPoints = false) {
  const start = prep.time.findIndex(time => time >= from && time <= to);
  if (start < 0 || !(budget > 0) || start >= prep.n - 1) return { pnl: 0, endEquity: budget, points: [] };
  let last = start;
  while (last + 1 < prep.n && prep.time[last + 1] <= to) last += 1;
  if (last === start) return { pnl: 0, endEquity: budget, points: [] };
  const entry = buyPx(prep.open[start], cost);
  const shares = budget / entry;
  let dividendCash = 0;
  const startKey = dateKey(prep.time[start]);
  const endKey = dateKey(prep.time[last]);
  for (const dividend of dividends || []) {
    if (dividend.exDate >= startKey && dividend.exDate <= endKey) dividendCash += shares * dividend.amount;
  }
  const exit = sellPx(prep.close[last], cost);
  const extra = shares * prep.open[start] * liquidityBps / 10_000;
  const pnl = shares * (exit - entry) + dividendCash - extra;
  if (!recordPoints) return { pnl, endEquity: budget + pnl, points: [] };
  const points = [];
  let cashDiv = 0;
  let divIndex = 0;
  const sorted = [...(dividends || [])].sort((a, b) => a.exDate.localeCompare(b.exDate));
  for (let i = start; i <= last; i += 1) {
    const key = dateKey(prep.time[i]);
    while (divIndex < sorted.length && sorted[divIndex].exDate <= key && sorted[divIndex].exDate >= startKey) {
      cashDiv += shares * sorted[divIndex].amount;
      divIndex += 1;
    }
    const price = i === last ? exit : prep.close[i];
    points.push({ t: prep.time[i], equity: shares * (i === start ? entry : price) + cashDiv - (i === last ? extra : 0), gross: Math.abs(shares * prep.close[i]) });
  }
  return { pnl, endEquity: budget + pnl, points };
}

function normalizeSpec(spec) {
  const next = { ...spec };
  if (!next.coreSymbols.length) next.coreWeight = 0;
  if (!next.activeSymbols.length) next.coreWeight = 1;
  return next;
}

function sleeveSymbols(spec) {
  const usable = normalizeSpec(spec);
  return {
    spec: usable,
    core: usable.coreWeight > 0 ? usable.coreSymbols : [],
    active: usable.coreWeight < 1 ? usable.activeSymbols : [],
  };
}

export function runPortfolio(seriesMap, spec, { from, to, cash = 10000, utilization = 1, record = false, folds = null } = {}) {
  const deployed = clamp(Number(utilization) || 0, 0, 1);
  const sleeves = sleeveSymbols(spec);
  spec = sleeves.spec;
  const coreBudget = cash * deployed * spec.coreWeight;
  const activeBudget = cash * deployed * (1 - spec.coreWeight);
  const idle = cash - coreBudget - activeBudget;
  const coreEach = sleeves.core.length ? coreBudget / sleeves.core.length : 0;
  const activeEach = sleeves.active.length ? activeBudget / sleeves.active.length : 0;
  let pnl = 0;
  let trades = 0;
  let wins = 0;
  let costs = 0;
  const foldPnl = folds ? new Array(folds.length).fill(0) : null;
  const curves = [];
  for (const symbol of sleeves.core) {
    const series = seriesMap.get(symbol);
    if (!series) continue;
    const held = buyAndHold(series.prep, coreEach, series.cost, from, to, series.liquidityBps, series.dividends, record);
    pnl += held.pnl;
    if (record) {
      const points = held.points.length ? held.points : [{ t: from, equity: coreEach, gross: 0, base: coreEach }];
      curves.push(points.map(point => ({ ...point, base: coreEach })));
    }
  }
  for (const symbol of sleeves.active) {
    const series = seriesMap.get(symbol);
    if (!series) continue;
    const active = runActive(series.prep, spec, activeEach, series.cost, from, to, series.liquidityBps, { points: record, folds });
    pnl += active.pnl;
    trades += active.trades;
    wins += active.wins;
    costs += active.costs;
    if (foldPnl && active.foldPnl) {
      for (let i = 0; i < foldPnl.length; i += 1) foldPnl[i] += active.foldPnl[i] || 0;
    }
    if (record) {
      const points = active.points.length ? active.points : [{ t: from, equity: activeEach, gross: 0, base: activeEach }];
      curves.push(points.map(point => ({ ...point, base: activeEach })));
    }
  }
  if (!record) {
    return {
      starting: cash,
      ending: cash + pnl,
      net: pnl,
      returnPct: cash > 0 ? pnl / cash : 0,
      trades,
      wins,
      winRate: trades ? wins / trades : 0,
      costs,
      maxDrawdown: 0,
      avgExposure: 0,
      foldPnl,
      utilization: deployed,
      entryGross: cash > 0 ? (coreBudget + activeBudget) / cash : 0,
      curve: [],
    };
  }
  const summary = summarize(curves, idle, cash, pnl, trades, wins, costs);
  summary.foldPnl = foldPnl;
  summary.utilization = deployed;
  summary.entryGross = (coreBudget + activeBudget) / cash;
  return summary;
}

function summarize(curves, idle, cash, pnl, trades, wins, costs) {
  const merged = mergeCurves(curves, idle, cash);
  let peak = cash;
  let maxDrawdown = 0;
  let exposureSum = 0;
  peak = cash;
  maxDrawdown = 0;
  exposureSum = 0;
  const monthEnd = new Map();
  for (const point of merged) {
    peak = Math.max(peak, point.equity);
    if (peak > 0) maxDrawdown = Math.max(maxDrawdown, (peak - point.equity) / peak);
    exposureSum += point.equity > 0 ? point.gross / point.equity : 0;
    monthEnd.set(dateKey(point.t).slice(0, 7), point.equity);
  }
  const monthKeys = [...monthEnd.keys()].sort();
  let positiveMonths = 0;
  for (let i = 1; i < monthKeys.length; i += 1) {
    if (monthEnd.get(monthKeys[i]) > monthEnd.get(monthKeys[i - 1])) positiveMonths += 1;
  }
  return {
    starting: cash,
    ending: cash + pnl,
    net: pnl,
    returnPct: cash > 0 ? pnl / cash : 0,
    trades,
    wins,
    winRate: trades ? wins / trades : 0,
    costs,
    maxDrawdown,
    avgExposure: merged.length ? exposureSum / merged.length : 0,
    maxEntryGross: (cash - idle) / cash,
    positiveMonths,
    months: Math.max(0, monthKeys.length - 1),
    days: merged.length,
    curve: merged,
  };
}

function mergeCurves(curves, idle, cash) {
  const times = new Set();
  for (const curve of curves) for (const point of curve) times.add(point.t);
  const ordered = [...times].sort((a, b) => a - b);
  const indexes = curves.map(() => 0);
  const last = curves.map(curve => ({ equity: curve[0] ? curve[0].base : 0, gross: 0 }));
  const out = [];
  for (const time of ordered) {
    let equity = idle;
    let gross = 0;
    for (let i = 0; i < curves.length; i += 1) {
      const curve = curves[i];
      while (indexes[i] < curve.length && curve[indexes[i]].t <= time) {
        last[i] = curve[indexes[i]];
        indexes[i] += 1;
      }
      equity += last[i].equity || 0;
      gross += last[i].gross || 0;
    }
    out.push({ t: time, equity, gross });
  }
  if (!out.length) out.push({ t: 0, equity: cash, gross: 0 });
  return out;
}

export function passiveMix(seriesMap, spec, { from, to, cash = 10000, exposure = 1 } = {}) {
  const sleeves = sleeveSymbols(spec);
  const names = [...sleeves.core, ...sleeves.active];
  if (!names.length) return { net: 0, ending: cash, returnPct: 0, curve: [{ t: from, equity: cash, gross: 0 }] };
  const usable = sleeves.spec;
  const coreShare = usable.coreWeight / Math.max(1, sleeves.core.length);
  const activeShare = (1 - usable.coreWeight) / Math.max(1, sleeves.active.length);
  const deployed = clamp(exposure, 0, 1) * cash;
  const curves = [];
  let pnl = 0;
  for (const symbol of sleeves.core) {
    const series = seriesMap.get(symbol);
    if (!series) continue;
    const held = buyAndHold(series.prep, deployed * coreShare, series.cost, from, to, series.liquidityBps, series.dividends, true);
    pnl += held.pnl;
    curves.push(held.points.map(point => ({ ...point, base: deployed * coreShare })));
  }
  for (const symbol of sleeves.active) {
    const series = seriesMap.get(symbol);
    if (!series) continue;
    const held = buyAndHold(series.prep, deployed * activeShare, series.cost, from, to, series.liquidityBps, series.dividends, true);
    pnl += held.pnl;
    curves.push(held.points.map(point => ({ ...point, base: deployed * activeShare })));
  }
  const idle = cash - deployed;
  const curve = mergeCurves(curves, idle, cash);
  return { net: pnl, ending: cash + pnl, returnPct: cash > 0 ? pnl / cash : 0, curve };
}

export function scoreSpec(seriesMap, spec, options) {
  const result = runPortfolio(seriesMap, spec, { ...options, record: true });
  const full = passiveMix(seriesMap, spec, { ...options, exposure: 1 });
  const matchedExposure = clamp(result.avgExposure, 0, 1);
  const matched = passiveMix(seriesMap, spec, { ...options, exposure: matchedExposure });
  const versusMatched = excessStats(result.curve, matched.curve);
  const versusFull = excessStats(result.curve, full.curve);
  const { curve, foldPnl, ...rest } = result;
  return {
    ...rest,
    fullyInvestedNet: full.net,
    fullyInvestedEnding: full.ending,
    matchedNet: matched.net,
    matchedExposure,
    excessVsFull: result.net - full.net,
    excessVsMatched: result.net - matched.net,
    tStat: versusMatched.tStat,
    pValue: versusMatched.pValue,
    tStatVsFull: versusFull.tStat,
    pValueVsFull: versusFull.pValue,
    daysCompared: versusMatched.days,
  };
}

function excessStats(strategy, benchmark) {
  if (!strategy?.length || !benchmark?.length) return { tStat: null, pValue: null, days: 0 };
  const bench = new Map(benchmark.map(point => [point.t, point.equity]));
  const excess = [];
  let previousS = null;
  let previousB = null;
  for (const point of strategy) {
    const other = bench.get(point.t);
    if (!(other > 0) || !(point.equity > 0) || !(previousS > 0) || !(previousB > 0)) {
      previousS = point.equity;
      previousB = other;
      continue;
    }
    excess.push(point.equity / previousS - other / previousB);
    previousS = point.equity;
    previousB = other;
  }
  if (excess.length < 60) return { tStat: null, pValue: null, days: excess.length };
  const mean = excess.reduce((sum, value) => sum + value, 0) / excess.length;
  const variance = excess.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (excess.length - 1);
  const deviation = Math.sqrt(variance);
  if (!(deviation > 0)) return { tStat: null, pValue: null, days: excess.length };
  const tStat = mean / (deviation / Math.sqrt(excess.length));
  return { tStat, pValue: twoSidedP(tStat), days: excess.length };
}

export function twoSidedP(z) {
  const abs = Math.abs(Number(z) || 0);
  const t = 1 / (1 + 0.2316419 * abs);
  const d = Math.exp(-0.5 * abs * abs) / Math.sqrt(2 * Math.PI);
  const tail = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return clamp(2 * tail, 0, 1);
}

export function expandCandidates(spec) {
  const base = { ...spec };
  const out = [];
  const seen = new Set();
  function add(next) {
    const snapped = { ...base, ...next };
    const key = JSON.stringify([snapped.entry, snapped.fast, snapped.slow, snapped.hold, snapped.stopAtr, snapped.coreWeight, snapped.side, snapped.rsi]);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ ...snapped, id: `c${String(out.length).padStart(4, "0")}` });
  }
  for (const entry of ENTRIES) {
    for (const fast of FASTS) {
      for (const slow of SLOWS) {
        for (const hold of HOLDS) {
          for (const stopAtr of STOPS) {
            for (const coreWeight of CORES) {
              for (const rsi of RSIS) {
                add({ entry, fast, slow, hold, stopAtr, coreWeight, rsi });
              }
            }
          }
        }
      }
    }
  }
  return out.map(row => normalizeSpec(row));
}

export function trainingFolds(from, to, parts = 4) {
  if (!(to > from)) return [];
  const span = (to - from) / parts;
  const folds = [];
  for (let i = 0; i < parts; i += 1) {
    folds.push({ from: from + span * i, to: i === parts - 1 ? to : from + span * (i + 1) });
  }
  return folds;
}

export function searchTraining(seriesMap, spec, { from, to, cash = 10000 } = {}) {
  const candidates = expandCandidates(spec);
  const folds = trainingFolds(from, to, 4);
  const rows = [];
  for (const candidate of candidates) {
    const result = runPortfolio(seriesMap, candidate, { from, to, cash, utilization: 1, folds });
    const foldPnl = result.foldPnl || [];
    const worstFold = foldPnl.length ? Math.min(...foldPnl) : result.net;
    rows.push({
      id: candidate.id,
      spec: candidate,
      trainNet: result.net,
      trades: result.trades,
      winRate: result.winRate,
      foldPnl,
      foldNet: foldPnl.reduce((sum, value) => sum + value, 0),
      worstFold,
    });
  }
  rows.sort((a, b) => b.worstFold - a.worstFold || b.trainNet - a.trainNet);
  return { simulations: rows.length, folds: folds.length, rows, winner: rows[0] || null };
}

export function windowProfile(prep, from, to) {
  let start = -1;
  let end = -1;
  for (let i = 0; i < prep.n; i += 1) {
    if (prep.time[i] >= from && prep.time[i] < to) {
      if (start < 0) start = i;
      end = i;
    }
  }
  if (start < 0 || end <= start || !(prep.open[start] > 0)) return null;
  let peak = prep.close[start];
  let drawdown = 0;
  for (let i = start; i <= end; i += 1) {
    peak = Math.max(peak, prep.close[i]);
    if (peak > 0) drawdown = Math.max(drawdown, (peak - prep.close[i]) / peak);
  }
  const last = Math.max(start, end - 60);
  return {
    bars: end - start + 1,
    trainReturn: prep.close[end] / prep.open[start] - 1,
    maxDrawdown: drawdown,
    last60: prep.close[last] > 0 ? prep.close[end] / prep.close[last] - 1 : 0,
  };
}

export function roundMetric(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}
