# Jarvis Trading Intelligence (paper)

Isolated paper-trading research module. **No real-money execution. No Buxme customer/banking access.**

## What works now

- Public market data via Binance Vision / public kline hosts (BTCUSDT, ETHUSDT, SOLUSDT)
- Indicators, five fixed rule strategies, chronological backtests, walk-forward folds
- Paper broker: $1,000 start, 0.5% risk/trade, 3% daily loss, 10% drawdown, fees/spread/slippage, no leverage
- Autonomous hook: each Jarvis `runDayTick` also runs a paper trading tick
- Dashboard: `/jarvis/trading` (candles, equity, positions, rankings, agent network, pause/stop, voice brief)
- Persistence: `data/trading/trading-state.json` (separate from business `jarvis_state`)

## Honest research note

Initial live historical probes on public BTC data show these **starter rule sets are not yet edge-positive** after costs (profit factors below 1, trade counts often below the 500-trade research target on 1h). Strategies can auto-disable when evidence is poor. Validation targets in the brief remain targets, not claims.

## Owner approval required before

- Merging/deploying this branch to production (explicit request)
- Any real-money venue, withdrawal permission, paid market data, or live order routing
- Raising risk limits or enabling leverage

## Local check

```bash
node --test apps/jarvis/test/trading.test.mjs
```
