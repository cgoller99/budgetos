/** Cross-sectional paper engine. A close can set a signal. The fill is the next open. Gross exposure stays at or below the cash on hand. */

export const LOOKBACKS = [5, 10, 20, 60, 120];
export const SIGNALS = ["momentum", "breakout", "volume", "volatility", "relative_strength", "sector_rotation"];
export const HOLDS = [1, 5, 20, 60];
export const TOPS = [3, 5, 10, 20];
export const REGIMES = ["any", "risk_on", "risk_off"];
export const LIQS = ["any", "liquid", "very_liquid"];
export const CAPS = ["any", "large", "mid", "small"];
export const STOPS = [0, 0.05, 0.1, 0.15];
export const THRESHOLDS = [0, 0.02, 0.05, 0.1];
export const GROSS_LEVELS = [0.25, 0.5, 0.75, 1];
const VOLUME_GATES = [0, 0.5, 1, 2];
const COST = {
  equity: { entry: 0.0004, exit: 0.0004278 },
  crypto: { entry: 0.0017, exit: 0.0017 },
};

export function buildPanel(series, { assetClass = "equity" } = {}) {
  const rows = (series || []).filter(row => row?.bars?.length >= 80 && row.symbol);
  const dateSet = new Set();
  for (const row of rows) for (const bar of row.bars) dateSet.add(bar[0]);
  const time = Float64Array.from([...dateSet].sort((a, b) => a - b));
  const T = time.length;
  const indexOf = new Map();
  for (let t = 0; t < T; t += 1) indexOf.set(time[t], t);
  const symbols = rows.map(row => row.symbol);
  const n = symbols.length;
  const open = rows.map(() => new Float64Array(T).fill(NaN));
  const high = rows.map(() => new Float64Array(T).fill(NaN));
  const low = rows.map(() => new Float64Array(T).fill(NaN));
  const close = rows.map(() => new Float64Array(T).fill(NaN));
  const dollar = rows.map(() => new Float64Array(T).fill(NaN));
  const cap = new Uint8Array(n);
  const removed = new Uint8Array(n);
  const sectorNames = [];
  const sectorOf = new Map();
  const sector = new Uint16Array(n);
  rows.forEach((row, i) => {
    const name = row.sector || "Unknown";
    if (!sectorOf.has(name)) {
      sectorOf.set(name, sectorNames.length);
      sectorNames.push(name);
    }
    sector[i] = sectorOf.get(name);
    cap[i] = row.cap === "large" ? 1 : row.cap === "mid" ? 2 : row.cap === "small" ? 3 : 0;
    removed[i] = row.asset === "removed" ? 1 : 0;
    for (const bar of row.bars) {
      const t = indexOf.get(bar[0]);
      if (t == null) continue;
      open[i][t] = bar[1];
      high[i][t] = bar[2];
      low[i][t] = bar[3];
      close[i][t] = bar[4];
      dollar[i][t] = bar[4] * (bar[5] || 0);
    }
  });
  const monthId = new Uint16Array(T);
  for (let t = 0; t < T; t += 1) {
    const date = new Date(time[t]);
    monthId[t] = date.getUTCFullYear() * 12 + date.getUTCMonth();
  }
  return { assetClass, symbols, n, T, time, monthId, open, high, low, close, dollar, cap, sector, sectorNames, removed };
}

function matrix(n, T) {
  const out = new Float32Array(n * T);
  out.fill(NaN);
  return out;
}

export function precompute(panel) {
  const { n, T } = panel;
  const mom = {};
  const breakout = {};
  for (const length of LOOKBACKS) {
    const momRow = matrix(n, T);
    const breakRow = matrix(n, T);
    for (let i = 0; i < n; i += 1) {
      const close = panel.close[i];
      const high = panel.high[i];
      for (let t = length; t < T; t += 1) {
        if (close[t] > 0 && close[t - length] > 0) momRow[i * T + t] = close[t] / close[t - length] - 1;
        let peak = -Infinity;
        for (let k = t - length; k < t; k += 1) if (high[k] > peak) peak = high[k];
        if (close[t] > 0 && peak > 0) breakRow[i * T + t] = close[t] / peak - 1;
      }
    }
    mom[length] = momRow;
    breakout[length] = breakRow;
  }
  const volumeZ = matrix(n, T);
  const vol20 = matrix(n, T);
  const vol60 = matrix(n, T);
  const expansion = matrix(n, T);
  for (let i = 0; i < n; i += 1) {
    let dollarSum = 0;
    let dollarCount = 0;
    const returns = [];
    let retSum = 0;
    for (let t = 1; t < T; t += 1) {
      const prev = panel.close[i][t - 1];
      const price = panel.close[i][t];
      const ret = prev > 0 && price > 0 ? price / prev - 1 : NaN;
      returns.push(ret);
      if (Number.isFinite(ret)) retSum += ret;
      if (returns.length > 60) {
        const old = returns.shift();
        if (Number.isFinite(old)) retSum -= old;
      }
      const volWindow = returns.slice(-20);
      if (volWindow.length === 20 && volWindow.every(Number.isFinite)) {
        const mean = volWindow.reduce((sum, value) => sum + value, 0) / 20;
        let square = 0;
        for (const value of volWindow) square += (value - mean) ** 2;
        vol20[i * T + t] = Math.sqrt(square / 20);
      }
      if (returns.length === 60 && returns.every(Number.isFinite)) {
        const mean = retSum / 60;
        let square = 0;
        for (const value of returns) square += (value - mean) ** 2;
        vol60[i * T + t] = Math.sqrt(square / 60);
      }
      const dollars = panel.dollar[i][t];
      if (dollars > 0) {
        if (dollarCount === 20) dollarSum -= panel.dollar[i][t - 20];
        else dollarCount += 1;
        dollarSum += dollars;
        if (dollarCount === 20 && t >= 20) {
          const base = dollarSum - dollars;
          if (base > 0) volumeZ[i * T + t] = dollars / (base / 20) - 1;
        }
      }
      if (vol60[i * T + t] > 0 && Number.isFinite(vol20[i * T + t])) expansion[i * T + t] = vol20[i * T + t] / vol60[i * T + t] - 1;
    }
  }
  const relative = {};
  const sectorScore = {};
  for (const length of LOOKBACKS) {
    const rel = matrix(n, T);
    const sec = matrix(n, T);
    for (let t = 0; t < T; t += 1) {
      const sums = new Float64Array(panel.sectorNames.length);
      const counts = new Uint16Array(panel.sectorNames.length);
      for (let i = 0; i < n; i += 1) {
        const value = mom[length][i * T + t];
        if (!Number.isFinite(value)) continue;
        sums[panel.sector[i]] += value;
        counts[panel.sector[i]] += 1;
      }
      for (let i = 0; i < n; i += 1) {
        const count = counts[panel.sector[i]];
        if (!count) continue;
        const sectorMom = sums[panel.sector[i]] / count;
        sec[i * T + t] = sectorMom;
        const value = mom[length][i * T + t];
        if (Number.isFinite(value)) rel[i * T + t] = value - sectorMom;
      }
    }
    relative[length] = rel;
    sectorScore[length] = sec;
  }
  const spy = panel.symbols.indexOf("SPY") >= 0 ? panel.symbols.indexOf("SPY") : panel.symbols.indexOf("BTCUSDT");
  const spyUp = new Uint8Array(T);
  if (spy >= 0) {
    let sum = 0;
    let filled = 0;
    for (let t = 0; t < T; t += 1) {
      const price = panel.close[spy][t];
      if (price > 0) {
        sum += price;
        filled += 1;
        if (filled > 100) {
          sum -= panel.close[spy][t - 100];
          filled = 100;
        }
      }
      spyUp[t] = filled >= 100 && price > sum / filled ? 1 : 0;
    }
  }
  const liqRank = new Uint16Array(n * T);
  const ids = Array.from({ length: n }, (_, index) => index);
  for (let t = 0; t < T; t += 1) {
    ids.sort((a, b) => (panel.dollar[b][t] || 0) - (panel.dollar[a][t] || 0));
    for (let rank = 0; rank < n; rank += 1) liqRank[ids[rank] * T + t] = rank;
  }
  function scoreAt(signal, lookback, i, t) {
    const at = i * T + t;
    if (signal === "momentum") return mom[lookback][at];
    if (signal === "breakout") return breakout[lookback][at];
    if (signal === "volume") return mom[20][at] > 0 ? volumeZ[at] : NaN;
    if (signal === "volatility") return mom[20][at] > 0 ? expansion[at] : NaN;
    if (signal === "relative_strength") return relative[lookback][at];
    const sectorMom = sectorScore[lookback][at];
    const own = mom[lookback][at];
    return Number.isFinite(sectorMom) ? sectorMom + (Number.isFinite(own) ? own * 0.01 : 0) : NaN;
  }
  const order = {};
  for (const signal of SIGNALS) {
    order[signal] = {};
    for (const lookback of LOOKBACKS) {
      const packed = new Int16Array(T * n);
      for (let t = 0; t < T; t += 1) {
        ids.sort((a, b) => rankScore(scoreAt(signal, lookback, a, t), scoreAt(signal, lookback, b, t)));
        for (let rank = 0; rank < n; rank += 1) packed[t * n + rank] = ids[rank];
      }
      order[signal][lookback] = packed;
    }
  }
  return { panel, mom, volumeZ, expansion, spyUp, liqRank, order, vol20, scoreAt, regimeSymbol: spy >= 0 ? panel.symbols[spy] : "" };
}

function rankScore(left, right) {
  const leftOk = Number.isFinite(left);
  const rightOk = Number.isFinite(right);
  if (leftOk && rightOk) return right - left;
  if (leftOk) return -1;
  if (rightOk) return 1;
  return 0;
}

function gateFor(spec) {
  if (spec.signal === "volume" || spec.signal === "volatility") {
    const index = THRESHOLDS.indexOf(spec.minScore);
    return VOLUME_GATES[index >= 0 ? index : 0];
  }
  return Number(spec.minScore) || 0;
}

function feePair(assetClass, liquid) {
  const base = assetClass === "crypto" ? COST.crypto : COST.equity;
  const extra = liquid ? 0 : 0.005;
  return { entry: base.entry + extra, exit: base.exit + extra };
}

export function simulate(prepared, spec, start, end, options = {}) {
  const cash = Number(options.cash) > 0 ? Number(options.cash) : 10000;
  const recordTrades = options.recordTrades === true;
  const { panel, liqRank } = prepared;
  const { n, T, time, open, low, monthId } = panel;
  const gross = Math.min(1, Math.max(0, Number(spec.gross) || 0));
  const topK = Math.max(1, spec.topK | 0);
  const hold = Math.max(1, spec.hold | 0);
  const held = new Int16Array(topK).fill(-1);
  const dollars = new Float64Array(topK);
  const spent = new Float64Array(topK);
  const entryPx = new Float64Array(topK);
  let bank = cash;
  let peak = cash;
  let maxDrawdown = 0;
  let trades = 0;
  let wins = 0;
  let profit = 0;
  let loss = 0;
  let costs = 0;
  let exposureSum = 0;
  let marked = 0;
  let upMonths = 0;
  let months = 0;
  let monthMark = -1;
  let monthEquity = cash;
  let since = hold;
  const curve = [];
  const markTimes = [];
  const tradeLog = [];
  const stop = Math.min(end, T);
  const nameCap = Number(spec.maxNameWeight);
  let halted = false;
  let brake = null;

  function equityNow() {
    let invested = 0;
    for (let slot = 0; slot < topK; slot += 1) if (held[slot] >= 0) invested += dollars[slot];
    return { equity: bank + invested, invested };
  }

  function closeSlot(slot, when, reason) {
    const id = held[slot];
    if (id < 0) return;
    const liquid = liqRank[id * T + Math.max(0, start)] <= n * 0.7;
    const charge = dollars[slot] * feePair(panel.assetClass, liquid).exit;
    costs += charge;
    const proceeds = dollars[slot] - charge;
    const pnl = proceeds - spent[slot];
    bank += proceeds;
    trades += 1;
    if (pnl > 0) {
      wins += 1;
      profit += pnl;
    } else loss -= pnl;
    if (recordTrades) {
      for (let i = tradeLog.length - 1; i >= 0; i -= 1) {
        if (tradeLog[i].symbol === panel.symbols[id] && tradeLog[i].exit == null) {
          tradeLog[i].exit = when;
          tradeLog[i].pnl = pnl;
          tradeLog[i].reason = reason;
          break;
        }
      }
    }
    held[slot] = -1;
    dollars[slot] = 0;
    spent[slot] = 0;
  }

  function pick(signal) {
    return selectIds(prepared, spec, signal);
  }

  for (let t = Math.max(1, start + 1); t < stop; t += 1) {
    for (let slot = 0; slot < topK; slot += 1) {
      const id = held[slot];
      if (id < 0) continue;
      const prev = open[id][t - 1];
      const now = open[id][t];
      const barLow = low[id][t - 1];
      if (!(prev > 0)) continue;
      if (spec.stopPct > 0 && entryPx[slot] > 0 && barLow > 0 && barLow <= entryPx[slot] * (1 - spec.stopPct)) {
        const stopPx = Math.min(prev, entryPx[slot] * (1 - spec.stopPct));
        dollars[slot] *= stopPx / prev;
        closeSlot(slot, time[t - 1], "stop");
        continue;
      }
      if (now > 0) dollars[slot] *= now / prev;
    }
    since += 1;
    if (!halted && since >= hold) {
      since = 0;
      const signal = t - 1;
      const picks = pick(signal);
      for (let slot = 0; slot < topK; slot += 1) {
        if (held[slot] >= 0 && !picks.includes(held[slot])) closeSlot(slot, time[t], "rebalance");
      }
      const { equity } = equityNow();
      for (const [id, slotDollars] of budgetsFor(prepared, spec, signal, picks, equity, gross, topK, nameCap)) {
        if (arrayHas(held, id)) continue;
        let slot = -1;
        for (let i = 0; i < topK; i += 1) if (held[i] < 0) { slot = i; break; }
        if (slot < 0 || !(slotDollars > 0) || bank < slotDollars) continue;
        const fill = open[id][t];
        if (!(fill > 0)) continue;
        const liquid = liqRank[id * T + signal] <= n * 0.7;
        const charge = slotDollars * feePair(panel.assetClass, liquid).entry;
        bank -= slotDollars;
        costs += charge;
        held[slot] = id;
        spent[slot] = slotDollars;
        dollars[slot] = slotDollars - charge;
        entryPx[slot] = fill;
        if (recordTrades) tradeLog.push({ symbol: panel.symbols[id], entry: time[t], entryDollars: slotDollars });
      }
    }
    let markedNow = equityNow();
    peak = Math.max(peak, markedNow.equity);
    if (peak > 0) maxDrawdown = Math.max(maxDrawdown, (peak - markedNow.equity) / peak);
    const brakeAt = Number(spec.drawdownBrake);
    if (!halted && brakeAt > 0 && peak > 0 && (peak - markedNow.equity) / peak >= brakeAt) {
      const drawdownAtTrip = (peak - markedNow.equity) / peak;
      for (let slot = 0; slot < topK; slot += 1) if (held[slot] >= 0) closeSlot(slot, time[t], "brake");
      halted = true;
      markedNow = equityNow();
      brake = {
        date: new Date(time[t]).toISOString().slice(0, 10),
        drawdownAtTrip,
        overshoot: drawdownAtTrip - brakeAt,
        equityAfterExit: markedNow.equity,
      };
    }
    exposureSum += markedNow.equity > 0 ? markedNow.invested / markedNow.equity : 0;
    marked += 1;
    if (monthMark < 0) {
      monthMark = monthId[t];
      monthEquity = markedNow.equity;
    } else if (monthId[t] !== monthMark) {
      months += 1;
      if (markedNow.equity > monthEquity) upMonths += 1;
      monthEquity = markedNow.equity;
      monthMark = monthId[t];
    }
    if (recordTrades) {
      curve.push(markedNow.equity);
      markTimes.push(time[t]);
    }
  }
  const openPositions = [];
  if (options.keepOpen) {
    const marked = equityNow();
    for (let slot = 0; slot < topK; slot += 1) {
      if (held[slot] < 0) continue;
      openPositions.push({
        symbol: panel.symbols[held[slot]],
        dollars: dollars[slot],
        weight: marked.equity > 0 ? dollars[slot] / marked.equity : 0,
      });
    }
  } else {
    for (let slot = 0; slot < topK; slot += 1) if (held[slot] >= 0) closeSlot(slot, time[Math.max(0, stop - 1)] || 0, "end");
  }
  const ending = options.keepOpen ? equityNow().equity : bank;
  if (recordTrades && curve.length) curve[curve.length - 1] = ending;
  return {
    starting: cash,
    ending,
    net: ending - cash,
    returnPct: cash > 0 ? ending / cash - 1 : 0,
    maxDrawdown,
    trades,
    wins,
    winRate: trades ? wins / trades : 0,
    profitFactor: loss > 0 ? profit / loss : profit > 0 ? Infinity : 0,
    costs,
    avgExposure: marked ? exposureSum / marked : 0,
    positiveMonths: upMonths,
    months,
    curve,
    markTimes,
    tradeLog,
    openPositions,
    brake,
    spec: { ...spec },
  };
}

export function selectIds(prepared, spec, signal, { requireNextOpen = true } = {}) {
  const { panel, liqRank, spyUp, order } = prepared;
  const { n, T, open } = panel;
  const topK = Math.max(1, spec.topK | 0);
  const ranks = order[spec.signal]?.[spec.lookback];
  if (!ranks || signal < 0 || signal >= T) return [];
  if (spec.regime === "risk_on" && !spyUp[signal]) return [];
  if (spec.regime === "risk_off" && spyUp[signal]) return [];
  const gate = gateFor(spec);
  const capCode = spec.cap === "large" ? 1 : spec.cap === "mid" ? 2 : spec.cap === "small" ? 3 : 0;
  const blocked = new Set(Array.isArray(spec.blockSymbols) ? spec.blockSymbols : []);
  const minDollar = minimumDollar(panel);
  const picks = [];
  for (let rank = 0; rank < n && picks.length < topK; rank += 1) {
    const id = ranks[signal * n + rank];
    const score = prepared.scoreAt(spec.signal, spec.lookback, id, signal);
    if (!(score > gate)) break;
    if (capCode && panel.cap[id] !== capCode) continue;
    if (blocked.has(panel.symbols[id])) continue;
    if (!(panel.close[id][signal] > 0)) continue;
    if (requireNextOpen && !(open[id][signal + 1] > 0)) continue;
    if (panel.assetClass !== "crypto" && panel.close[id][signal] < 5) continue;
    if (!(panel.dollar[id][signal] >= minDollar)) continue;
    const percentile = n > 1 ? liqRank[id * T + signal] / (n - 1) : 0;
    if (spec.liquidity === "liquid" && percentile > 0.5) continue;
    if (spec.liquidity === "very_liquid" && percentile > 0.2) continue;
    picks.push(id);
  }
  return picks;
}

function budgetsFor(prepared, spec, signal, picks, equity, gross, topK, nameCap) {
  const capDollars = Number.isFinite(nameCap) && nameCap > 0 ? equity * Math.min(nameCap, 1) : Infinity;
  const equal = Math.min(equity * gross / topK, capDollars);
  if (spec.weighting !== "inverse_vol" || !picks.length) return picks.map(id => [id, equal]);
  const vol20 = prepared.vol20;
  const width = prepared.panel.T;
  const raw = picks.map(id => {
    const vol = vol20?.[id * width + signal];
    return Number.isFinite(vol) ? 1 / Math.max(vol, 1e-4) : 0;
  });
  const sum = raw.reduce((total, value) => total + value, 0);
  if (!(sum > 0)) return picks.map(id => [id, equal]);
  const room = equity * gross * picks.length / topK;
  return picks.map((id, index) => [id, Math.min(room * raw[index] / sum, capDollars)]);
}

function minimumDollar(panel) {
  const gaps = [];
  for (let t = 1; t < Math.min(panel.T, 40); t += 1) gaps.push(panel.time[t] - panel.time[t - 1]);
  gaps.sort((a, b) => a - b);
  const typical = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 86400000;
  return 1_000_000 * Math.min(1, Math.max(typical, 60_000) / 86400000);
}

function arrayHas(list, value) {
  for (let i = 0; i < list.length; i += 1) if (list[i] === value) return true;
  return false;
}

export function indexAt(panel, stamp) {
  let low = 0;
  let high = panel.T;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (panel.time[mid] < stamp) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function selectionScore(result) {
  if (!result || result.trades < 8) return -Infinity;
  return result.net - result.starting * result.maxDrawdown * 0.5 + result.positiveMonths * result.starting * 0.002;
}

function remember(list, limit, row) {
  if (list.length < limit || row.score > list[list.length - 1].score) {
    list.push(row);
    list.sort((a, b) => b.score - a.score);
    if (list.length > limit) list.pop();
  }
}

export function searchTraining(prepared, options = {}) {
  const start = options.start;
  const end = options.end;
  const signals = options.signals || SIGNALS;
  const holds = options.holds || HOLDS;
  const caps = options.caps || CAPS;
  const lookbacks = options.lookbacks || LOOKBACKS;
  const tops = options.tops || TOPS;
  const regimes = options.regimes || REGIMES;
  const liquidities = options.liquidities || LIQS;
  const stops = options.stops || STOPS;
  const thresholds = options.thresholds || THRESHOLDS;
  const spec = { allocation: "equal", gross: 1 };
  let simulations = 0;
  const top = [];
  const byHold = new Map(holds.map(hold => [hold, []]));
  for (const signal of signals) {
    for (const lookback of lookbacks) {
      for (const hold of holds) {
        for (const topK of tops) {
          for (const regime of regimes) {
            for (const liquidity of liquidities) {
              for (const cap of caps) {
                for (const stopPct of stops) {
                  for (const minScore of thresholds) {
                    spec.signal = signal;
                    spec.lookback = lookback;
                    spec.hold = hold;
                    spec.topK = topK;
                    spec.regime = regime;
                    spec.liquidity = liquidity;
                    spec.cap = cap;
                    spec.stopPct = stopPct;
                    spec.minScore = minScore;
                    spec.gross = 1;
                    const result = simulate(prepared, spec, start, end);
                    simulations += 1;
                    if (options.onProgress && simulations % 20000 === 0) options.onProgress(simulations);
                    const score = selectionScore(result);
                    if (score === -Infinity) continue;
                    const row = { spec: { ...spec }, trainNet: result.net, maxDrawdown: result.maxDrawdown, trades: result.trades, positiveMonths: result.positiveMonths, months: result.months, costs: result.costs, score };
                    remember(top, 25, row);
                    remember(byHold.get(hold), 8, row);
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  const folded = [];
  for (const row of top) folded.push(lockFolds(prepared, row, start, end));
  simulations += top.length * 4;
  const holdWinners = [];
  for (const [hold, rows] of byHold) {
    let winner = null;
    for (const row of rows) {
      const locked = folded.find(item => sameSpec(item.spec, row.spec)) || lockFolds(prepared, row, start, end);
      if (!folded.includes(locked)) {
        folded.push(locked);
        simulations += 4;
      }
      if (!winner || locked.worstFold > winner.worstFold || (locked.worstFold === winner.worstFold && locked.score > winner.score)) winner = locked;
    }
    if (winner) holdWinners.push({ hold, ...chooseGross(prepared, winner, start, end, () => { simulations += 1; }) });
  }
  let winner = null;
  for (const row of folded) {
    if (!winner || row.worstFold > winner.worstFold || (row.worstFold === winner.worstFold && row.score > winner.score)) winner = row;
  }
  if (winner) winner = chooseGross(prepared, winner, start, end, () => { simulations += 1; });
  return { simulations, winner, top: folded, byHold: holdWinners };
}

function sameSpec(left, right) {
  return left.signal === right.signal && left.lookback === right.lookback && left.hold === right.hold && left.topK === right.topK && left.regime === right.regime && left.liquidity === right.liquidity && left.cap === right.cap && left.stopPct === right.stopPct && left.minScore === right.minScore && left.gross === right.gross;
}

function lockFolds(prepared, row, start, end) {
  const span = (end - start) / 4;
  const folds = [];
  for (let fold = 0; fold < 4; fold += 1) {
    const from = Math.floor(start + span * fold);
    const to = fold === 3 ? end : Math.floor(start + span * (fold + 1));
    folds.push(simulate(prepared, row.spec, from, to).net);
  }
  return { ...row, folds, worstFold: Math.min(...folds) };
}

function chooseGross(prepared, winner, start, end, count) {
  let best = winner;
  for (const gross of GROSS_LEVELS) {
    const result = simulate(prepared, { ...winner.spec, gross }, start, end);
    if (count) count();
    const score = selectionScore(result);
    if (score > best.score) best = { ...winner, spec: { ...winner.spec, gross }, trainNet: result.net, maxDrawdown: result.maxDrawdown, trades: result.trades, positiveMonths: result.positiveMonths, months: result.months, costs: result.costs, score };
  }
  return best;
}

export function passiveHold(panel, ids, start, end, cash = 10000) {
  const names = ids.filter(id => panel.open[id][Math.min(start + 1, panel.T - 1)] > 0);
  if (!names.length) return { net: 0, ending: cash, curve: [cash] };
  const entryFee = panel.assetClass === "crypto" ? 0.0017 : 0.0004;
  const each = cash * (1 - entryFee) / names.length;
  let value = 0;
  const entry = [];
  for (const id of names) {
    const fill = panel.open[id][Math.min(start + 1, panel.T - 1)];
    entry.push(fill > 0 ? each / fill : 0);
  }
  const curve = [];
  const stop = Math.min(end, panel.T);
  for (let t = Math.max(start + 1, 1); t < stop; t += 1) {
    let mark = 0;
    for (let i = 0; i < names.length; i += 1) {
      const price = panel.open[names[i]][t];
      if (price > 0) mark += entry[i] * price;
    }
    value = mark;
    curve.push(value);
  }
  const ending = value || cash;
  return { net: ending - cash, ending, curve };
}

export function scaleCurve(curve, exposure, cash = 10000) {
  const weight = Math.min(1, Math.max(0, exposure));
  return curve.map(value => cash + (value - cash) * weight);
}

export function performanceRatios(curve, dates, rates, barsPerYear) {
  if (!curve || curve.length < 3) return { sharpe: null, sortino: null, steps: [] };
  const steps = [];
  for (let i = 1; i < curve.length; i += 1) {
    if (!(curve[i - 1] > 0)) continue;
    const gain = curve[i] / curve[i - 1] - 1;
    steps.push(gain - riskFree(dates?.[i] || 0, rates) / barsPerYear);
  }
  if (steps.length < 3) return { sharpe: null, sortino: null, steps };
  const mean = steps.reduce((sum, value) => sum + value, 0) / steps.length;
  const variance = steps.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (steps.length - 1);
  const deviation = Math.sqrt(variance);
  let down = 0;
  let downCount = 0;
  for (const value of steps) if (value < 0) {
    down += value * value;
    downCount += 1;
  }
  const downside = downCount ? Math.sqrt(down / downCount) : 0;
  return {
    sharpe: deviation > 0 ? mean / deviation * Math.sqrt(barsPerYear) : null,
    sortino: downside > 0 ? mean / downside * Math.sqrt(barsPerYear) : null,
    steps,
  };
}

function riskFree(stamp, rates) {
  if (!rates?.length) return 0;
  let value = rates[0][1];
  for (const point of rates) {
    if (point[0] > stamp) break;
    value = point[1];
  }
  return value / 100;
}

export function excessTest(left, right) {
  const n = Math.min(left?.length || 0, right?.length || 0);
  if (n < 60) return { tStat: null, pValue: null, days: n };
  let sum = 0;
  const excess = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    excess[i] = left[i] - right[i];
    sum += excess[i];
  }
  const mean = sum / n;
  let square = 0;
  for (let i = 0; i < n; i += 1) square += (excess[i] - mean) ** 2;
  const deviation = Math.sqrt(square / (n - 1));
  if (!(deviation > 0)) return { tStat: null, pValue: null, days: n };
  const tStat = mean / (deviation / Math.sqrt(n));
  return { tStat, pValue: twoSidedP(tStat), days: n };
}

export function twoSidedP(z) {
  const abs = Math.abs(Number(z) || 0);
  const t = 1 / (1 + 0.2316419 * abs);
  const d = Math.exp(-0.5 * abs * abs) / Math.sqrt(2 * Math.PI);
  const tail = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return Math.min(1, Math.max(0, 2 * tail));
}

export function benjaminiHochberg(pValues) {
  const rows = pValues.map((pValue, index) => ({ index, pValue })).filter(row => Number.isFinite(row.pValue));
  rows.sort((a, b) => a.pValue - b.pValue);
  const adjusted = new Array(pValues.length).fill(null);
  let running = 1;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    running = Math.min(running, rows[i].pValue * rows.length / (i + 1));
    adjusted[rows[i].index] = Math.min(1, running);
  }
  return adjusted;
}

export function bonferroni(pValue, tests) {
  if (!Number.isFinite(pValue)) return null;
  return Math.min(1, pValue * Math.max(1, tests));
}

export function parseBreadthSpec(text) {
  const source = String(text || "").replace(/```json|```/gi, "");
  const start = source.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return accept(source.slice(start, i + 1));
    }
  }
  return accept(salvage(source.slice(start)));
}

function accept(fragment) {
  try {
    const raw = JSON.parse(fragment);
    if (raw?.unavailable || raw?.requiresNews || raw?.requiresEarnings) return { unavailable: String(raw.unavailable || raw.requiresNews || raw.requiresEarnings) };
    return snapBreadthSpec(raw);
  } catch {
    return null;
  }
}

function salvage(fragment) {
  let text = String(fragment || "").trim().replace(/,\s*$/, "");
  if (!text) return "";
  if ((text.match(/"/g) || []).length % 2 === 1) text += '"';
  return `${text}}`;
}

export function snapBreadthSpec(raw) {
  if (!raw || typeof raw !== "object") return null;
  const signal = SIGNALS.includes(raw.rank || raw.signal) ? (raw.rank || raw.signal) : null;
  if (!signal) return null;
  const market = ["stocks", "etf", "crypto"].includes(raw.market) ? raw.market : "stocks";
  return {
    market,
    signal,
    lookback: nearest(raw.lookback, LOOKBACKS),
    hold: nearest(raw.hold ?? raw.holdBars, HOLDS),
    topK: nearest(raw.names ?? raw.topK, TOPS),
    regime: REGIMES.includes(raw.regime) ? raw.regime : "any",
    liquidity: LIQS.includes(raw.liquidity) ? raw.liquidity : "liquid",
    cap: market === "stocks" && CAPS.includes(raw.cap) ? raw.cap : "any",
    stopPct: nearest(raw.stopLoss ?? raw.stopPct, STOPS),
    minScore: nearest(raw.minScore, THRESHOLDS),
    allocation: "equal",
    gross: nearest(raw.invested ?? raw.gross, GROSS_LEVELS),
    note: String(raw.note || "").replace(/\s+/g, " ").slice(0, 180),
  };
}

function nearest(value, choices) {
  const number = Number(value);
  if (!Number.isFinite(number)) return choices[0];
  let best = choices[0];
  for (const choice of choices) if (Math.abs(choice - number) < Math.abs(best - number)) best = choice;
  return best;
}

export function gridSize() {
  return SIGNALS.length * LOOKBACKS.length * HOLDS.length * TOPS.length * REGIMES.length * LIQS.length * CAPS.length * STOPS.length * THRESHOLDS.length;
}
