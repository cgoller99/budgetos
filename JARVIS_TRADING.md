# Jarvis Trading Intelligence (paper)

Isolated paper-trading research module. **No real-money execution. No Buxme customer/banking access. Does not spend the $5 AI ceiling.**

## What works now

- Public market data via Binance Vision / public kline hosts (BTCUSDT, ETHUSDT, SOLUSDT)
- Indicators + seven fixed rule strategies (trend, momentum, mean reversion, breakout, volume, volatility regime, trend pullback)
- Chronological backtests, purged walk-forward folds, multi-timeframe (15m / 1h / 4h) and multi-symbol research
- Paper broker: $1,000 start, 0.5% risk/trade, 3% daily loss, 10% drawdown, fees/spread/slippage, no leverage
- Auto-disable of underperforming strategies from backtest + live paper stats
- Trade review lessons for unsuccessful closed trades
- Autonomous hook: each Jarvis `runDayTick` also runs a paper trading tick (failures are isolated)
- Dashboard: `/jarvis/trading` (candles, equity, positions, rankings, agent network, pause/stop, voice brief)
- Chat tool: `get_trading_status` (paper-only snapshot)
- Persistence: `data/trading/trading-state.json` (separate from business `jarvis_state`)

## Honest research note

Starter rule sets have **not** demonstrated a validated edge after costs on public history in prior probes (profit factors often below 1; sample often below 500 trades). Hitting 500 trades and PF > 1.5 is a **preliminary research gate**, not proof of future profitability. Strategies can auto-disable when evidence is poor.

## Security / isolation

- `realMoneyEnabled` forced false; emergency stop / pause controls
- Trading store directory isolated from Buxme and business Jarvis state
- Whale/sentiment agents remain disconnected without paid feeds (no invented signals)
- Paper ticks use public market HTTP only — no AI Gateway spend

## Owner approval

Owner has approved continued paper-trading R&D and preparing this PR for merge. Still prohibited without a new explicit request:

- Real-money venues, leverage, withdrawals
- Paid market data / subscriptions
- Raising risk limits above the constants above

## Local check

```bash
node --test apps/jarvis/test/trading.test.mjs
```
