import { snapshot } from "./indicators.mjs";

/**
 * Each strategy sees only bars[0..i] inclusive via `bars` argument (already sliced by caller).
 * Signals are evaluated on the last closed bar; execution uses the next bar's open in the engine/backtest.
 * Optional `htf` snapshot may provide higher-timeframe confirmation without future data.
 */
export function evaluateStrategies(bars, { htf = null } = {}) {
  if (!Array.isArray(bars) || bars.length < 60) return [];
  const snap = snapshot(bars);
  if (!snap.close || !snap.atr14 || !snap.sma20 || !snap.sma50) return [];
  const signals = [];
  const stop = Math.max(snap.atr14 * 1.5, snap.close * 0.008);
  const htfOk = !htf || (htf.ema12 != null && htf.ema26 != null && htf.ema12 >= htf.ema26);

  // Momentum: positive 20-bar return with RSI not overbought
  if (snap.ret20 != null && snap.ret20 > 0.03 && snap.rsi14 != null && snap.rsi14 < 70 && snap.rsi14 > 52 && htfOk) {
    signals.push({
      strategyId: "momentum",
      side: "long",
      strength: Math.min(1, snap.ret20 / 0.1),
      stopDistance: stop,
      reason: `Momentum +${(snap.ret20 * 100).toFixed(1)}% / 20 bars, RSI ${snap.rsi14.toFixed(1)}`,
    });
  }

  // Mean reversion: RSI oversold near SMA20 — prefer quieter volatility regimes
  if (
    snap.rsi14 != null && snap.rsi14 < 32 && snap.close <= snap.sma20 * 1.01
    && (snap.atrPct == null || snap.atrPct < 0.7)
  ) {
    signals.push({
      strategyId: "mean_reversion",
      side: "long",
      strength: (32 - snap.rsi14) / 32,
      stopDistance: stop,
      reason: `Mean reversion RSI ${snap.rsi14.toFixed(1)} near SMA20 (vol regime ${(snap.atrPct ?? 0).toFixed(2)})`,
    });
  }

  // Breakout: close above recent 20-bar high with volume confirmation
  const window = bars.slice(-21, -1);
  const priorHigh = Math.max(...window.map(bar => bar.high));
  if (snap.close > priorHigh && snap.volSma20 && snap.volume > snap.volSma20 * 1.2 && htfOk) {
    signals.push({
      strategyId: "breakout",
      side: "long",
      strength: Math.min(1, (snap.close / priorHigh - 1) * 20),
      stopDistance: stop,
      reason: `Breakout above ${priorHigh.toFixed(4)} with volume`,
    });
  }

  // Trend following: EMA12 > EMA26 and price above SMA50
  if (snap.ema12 != null && snap.ema26 != null && snap.ema12 > snap.ema26 && snap.close > snap.sma50 && htfOk) {
    const prev = snapshot(bars.slice(0, -1));
    if (prev.ema12 != null && prev.ema26 != null && prev.ema12 <= prev.ema26) {
      signals.push({
        strategyId: "trend_following",
        side: "long",
        strength: 0.7,
        stopDistance: stop,
        reason: "EMA12 crossed above EMA26 with price > SMA50",
      });
    } else if (snap.ema12 > snap.ema26 * 1.001) {
      signals.push({
        strategyId: "trend_following",
        side: "long",
        strength: 0.45,
        stopDistance: stop,
        reason: "Trend continuation EMA12>EMA26, price>SMA50",
      });
    }
  }

  // Volume impulse: volume spike with positive candle
  const last = bars.at(-1);
  if (snap.volSma20 && last.volume > snap.volSma20 * 2 && last.close > last.open && snap.rsi14 != null && snap.rsi14 < 75) {
    signals.push({
      strategyId: "volume_impulse",
      side: "long",
      strength: Math.min(1, last.volume / (snap.volSma20 * 3)),
      stopDistance: stop,
      reason: `Volume impulse ${(last.volume / snap.volSma20).toFixed(1)}x average`,
    });
  }

  // Volatility breakout: expanding ATR percentile with directional close
  if (
    snap.atrPct != null && snap.atrPct > 0.8
    && snap.ret5 != null && snap.ret5 > 0.01
    && snap.close > snap.sma20
    && htfOk
  ) {
    signals.push({
      strategyId: "volatility_breakout",
      side: "long",
      strength: Math.min(1, snap.atrPct),
      stopDistance: Math.max(stop, snap.atr14 * 2),
      reason: `Volatility expansion ATR pct ${(snap.atrPct * 100).toFixed(0)} with +${(snap.ret5 * 100).toFixed(1)}% / 5`,
    });
  }

  // Trend pullback: uptrend structure, RSI dipped, reclaiming SMA20
  if (
    snap.ema12 != null && snap.ema26 != null && snap.ema12 > snap.ema26
    && snap.close > snap.sma50
    && snap.rsi14 != null && snap.rsi14 > 40 && snap.rsi14 < 55
    && snap.close >= snap.sma20 * 0.998
    && snap.close <= snap.sma20 * 1.015
    && htfOk
  ) {
    signals.push({
      strategyId: "trend_pullback",
      side: "long",
      strength: 0.55,
      stopDistance: stop,
      reason: `Trend pullback reclaim near SMA20, RSI ${snap.rsi14.toFixed(1)}`,
    });
  }

  return signals;
}

export function exitSignal(position, bars) {
  if (!position || !bars?.length) return null;
  const snap = snapshot(bars);
  if (!snap.close) return null;
  if (position.stop && snap.close <= position.stop) {
    return { reason: "Stop loss", force: true };
  }
  if (position.strategyId === "mean_reversion" && snap.rsi14 != null && snap.rsi14 >= 55) {
    return { reason: "Mean reversion target RSI", force: false };
  }
  if (position.strategyId === "momentum" && snap.rsi14 != null && snap.rsi14 >= 72) {
    return { reason: "Momentum RSI hot", force: false };
  }
  if (position.strategyId === "trend_following" && snap.ema12 != null && snap.ema26 != null && snap.ema12 < snap.ema26) {
    return { reason: "Trend EMA cross down", force: false };
  }
  if (position.strategyId === "breakout" && snap.sma20 && snap.close < snap.sma20) {
    return { reason: "Breakout lost SMA20", force: false };
  }
  if (position.strategyId === "volume_impulse" && snap.rsi14 != null && snap.rsi14 >= 70) {
    return { reason: "Volume impulse fade", force: false };
  }
  if (position.strategyId === "volatility_breakout" && snap.atrPct != null && snap.atrPct < 0.45) {
    return { reason: "Volatility contraction exit", force: false };
  }
  if (position.strategyId === "trend_pullback" && (snap.close < snap.sma50 || (snap.ema12 != null && snap.ema26 != null && snap.ema12 < snap.ema26))) {
    return { reason: "Pullback thesis broken", force: false };
  }
  // Time stop ~ 48 bars (~2 days on 1h; proportionally longer on finer bars still keyed by clock)
  if (position.barTime && bars.at(-1).openTime - position.barTime > 48 * 3600_000) {
    return { reason: "Time stop 48h", force: false };
  }
  return null;
}
