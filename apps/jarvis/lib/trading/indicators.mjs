/** Pure indicator helpers. Callers must only pass bars already available at time t (no look-ahead). */

export function sma(values, period) {
  if (!Array.isArray(values) || values.length < period || period < 1) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i += 1) sum += values[i];
  return sum / period;
}

export function ema(values, period) {
  if (!Array.isArray(values) || values.length < period || period < 1) return null;
  const k = 2 / (period + 1);
  let prev = values[0];
  for (let i = 1; i < values.length; i += 1) prev = values[i] * k + prev * (1 - k);
  return prev;
}

export function rsi(closes, period = 14) {
  if (!Array.isArray(closes) || closes.length < period + 1) return null;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i += 1) {
    const delta = closes[i] - closes[i - 1];
    if (delta >= 0) gains += delta;
    else losses -= delta;
  }
  if (losses === 0) return 100;
  const rs = (gains / period) / (losses / period);
  return 100 - 100 / (1 + rs);
}

export function atr(bars, period = 14) {
  if (!Array.isArray(bars) || bars.length < period + 1) return null;
  const trs = [];
  for (let i = 1; i < bars.length; i += 1) {
    const high = bars[i].high;
    const low = bars[i].low;
    const prevClose = bars[i - 1].close;
    trs.push(Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose)));
  }
  return sma(trs, period);
}

export function returns(closes) {
  const out = [];
  for (let i = 1; i < closes.length; i += 1) out.push((closes[i] - closes[i - 1]) / closes[i - 1]);
  return out;
}

export function stdev(values) {
  if (!values?.length) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const varSum = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  return Math.sqrt(varSum);
}

export function seriesCloses(bars) {
  return bars.map(bar => bar.close);
}

/** ATR percentile vs prior window (exclusive of current bar ATR in ranking set). */
export function atrPercentile(bars, period = 14, lookback = 100) {
  if (!Array.isArray(bars) || bars.length < period + lookback + 2) return null;
  const series = [];
  for (let end = period + 1; end <= bars.length; end += 1) {
    const value = atr(bars.slice(0, end), period);
    if (value != null) series.push(value);
  }
  if (series.length < lookback) return null;
  const current = series.at(-1);
  const window = series.slice(-lookback - 1, -1);
  const below = window.filter(value => value <= current).length;
  return below / window.length;
}

export function realizedVol(closes, period = 20) {
  if (!Array.isArray(closes) || closes.length < period + 1) return null;
  const slice = returns(closes.slice(-(period + 1)));
  return stdev(slice);
}

export function snapshot(bars) {
  const closes = seriesCloses(bars);
  const volumes = bars.map(bar => bar.volume);
  const atr14 = atr(bars, 14);
  return {
    close: closes.at(-1),
    sma20: sma(closes, 20),
    sma50: sma(closes, 50),
    ema12: ema(closes, 12),
    ema26: ema(closes, 26),
    rsi14: rsi(closes, 14),
    atr14,
    atrPct: atrPercentile(bars, 14, 80),
    realizedVol20: realizedVol(closes, 20),
    volSma20: sma(volumes, 20),
    volume: volumes.at(-1),
    ret20: closes.length > 20 ? (closes.at(-1) - closes.at(-21)) / closes.at(-21) : null,
    ret5: closes.length > 5 ? (closes.at(-1) - closes.at(-6)) / closes.at(-6) : null,
  };
}
