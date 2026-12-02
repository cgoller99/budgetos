# Jarvis Trading Intelligence (paper)

Isolated paper-trading research module. **No real-money execution. No Buxme customer/banking access. Does not spend the $10 AI ceiling.**

## What works now

- Public crypto data via Binance Vision / public kline hosts (BTCUSDT, ETHUSDT, SOLUSDT)
- Public US stock and ETF data via Nasdaq's quote API (AAPL, MSFT, NVDA, SPY, QQQ). No paid feed and no invented older history
- Two separate paper accounts, each starting at $1,000: cryptocurrency, and US stocks/ETFs
- Benchmarks: buy-and-hold BTC for the crypto book, buy-and-hold SPY for the equity book, using only stored bars and the same cost model
- Equity horizons: day (regular-session 5-minute bars), swing (daily), and long-term trend rules (daily)
- Equity session: 9:30–16:00 America/New_York, weekdays, with a fixed NYSE holiday list. Day trades flatten in the last 15 minutes and while the session is closed. No new equity orders outside the regular session
- Corporate actions from the free feed: cash dividends on the ex-date, earnings dates that block new entries on the report date and the prior session. The free feed does not publish the next earnings date or a split calendar. A split is applied only when an open price gaps to an integer ratio (2, 3, 4, 5, 10 or the reverse) within 3%
- Equity costs: about 1 bp commission, 2 bp spread, 2 bp slippage, and about 1.278 bp extra on sells. Crypto costs are unchanged
- Indicators + seven fixed rule strategies (trend, momentum, mean reversion, breakout, volume, volatility regime, trend pullback)
- Chronological backtests, purged walk-forward folds, multi-timeframe (15m / 1h / 4h) and multi-symbol crypto research
- Paper broker: 0.5% risk/trade, 3% daily loss, 10% drawdown, fees/spread/slippage, no leverage. Unsuccessful strategies auto-disable after enough trades and the record stays in the trading store
- Auto-disable of underperforming strategies from backtest + live paper stats
- Trade review lessons for unsuccessful closed trades
- Autonomous hook: each Jarvis `runDayTick` also runs a paper trading tick (failures are isolated)
- Dashboard: `/jarvis/trading` (candles, equity, positions, rankings, agent network, pause/stop, voice brief)
- Chat tool: `get_trading_status` (paper-only snapshot)
- Persistence: `data/trading/trading-state.json` (separate from business `jarvis_state`)

## Honest research note

Starter rule sets have **not** demonstrated a validated edge after costs on public history in prior probes (profit factors often below 1; sample often below 500 trades). Hitting 500 trades and PF > 1.5 is a **preliminary research gate**, not proof of future profitability. Strategies can auto-disable when evidence is poor.

Nasdaq's public historical route, as probed from this environment, returns roughly the last two months of daily bars. That is shorter than the 60-bar indicator minimum and the 80-bar backtest minimum, so swing and long-term research is stored as "not enough history" until the window fills. It is not treated as a failed strategy, and older prices are not filled in. Day-trading research uses regular-session 5-minute bars accumulated from the same free chart, one session at a time. A single session is not evidence of an edge.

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
