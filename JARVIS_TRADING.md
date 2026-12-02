# Jarvis Trading Intelligence (paper)

Isolated paper-trading research module. **No real-money execution. No Buxme customer/banking access.** The paper tick does not call a model. The production study below can spend only inside the $3 daily and $30 monthly ceilings.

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

The live paper tick still requests about 80 calendar days of Nasdaq history so the 15-minute pass stays small. A separate pull with `fromdate=2023-01-01` and `limit=1200` returned 981 sessions (January 3, 2023 through November 30, 2026) for the historical simulation. Those bars are not written into the $1,000 books, and prices that the feed does not return are not invented. Day-trading research still uses regular-session 5-minute bars accumulated one session at a time.

## $10,000 historical simulation (not the $1,000 books)

Run on December 1, 2026 from public Binance Vision daily bars and the Nasdaq history above. Each figure is an out-of-sample walk-forward: a strategy is eligible only when the prior 252 closed bars had at least 8 trades, a profit factor above 1, and a positive net. The next 126 bars are then scored. Training bars begin in 2023. Scored trades begin April 29, 2024 for crypto and January 4, 2024 for stocks and ETFs, and stop at the December 1, 2026 close. Position size is 0.5% of equity at risk, so most simulated cash stays idle. Buy-and-hold benchmarks invest 100%. Real money is off. The two $1,000 paper books were not reset.

| Book | Start | End | Net | Trades | Win rate | Profit factor | Max drawdown | Costs | Benchmark |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Major crypto | $2,000 | $1,930.41 | -$69.59 | 207 | 37.2% | 0.67 | 4.2% | $17.90 | BTC -5.7% |
| Meme and altcoins | $2,000 | $2,009.35 | +$9.35 | 246 | 43.1% | 1.04 | 2.0% | $39.30 | Equal-weight -72.3% |
| Individual stocks | $2,000 | $2,034.20 | +$34.20 | 324 | 57.4% | 1.26 | 0.6% | $2.64 | SPY +56.4% |
| ETFs | $2,000 | $1,985.90 | -$14.10 | 304 | 53.9% | 0.93 | 1.5% | $9.44 | SPY +56.4% |
| Mixed markets | $2,000 | $1,996.40 | -$3.60 | 1,081 | 49.3% | 0.98 | 0.9% | $14.73 | SPY +56.4% |
| Five books combined | $10,000 | $9,956.26 | -$43.74 | 2,162 |  |  |  | $84.01 |  |
| Autonomous allocation | $10,000 | $9,872.34 | -$127.66 | 1,081 | 49.3% | 0.89 | 3.2% | $103.19 | SPY +56.4% |

The autonomous $10,000 is a separate experiment. It is not taken from the five books. JARVIS lost simulated money on both the combined books and the autonomous book. The stock book made $34.20. The meme book made $9.35 after an extra 50 basis-point liquidity charge, while a fully invested basket of DOGE, SHIB, PEPE, and BONK fell about 72%. That gap is mostly idle cash, not a claim that the rules predicted the crash. Sharpe was negative on the major-crypto book (-0.94) and on the autonomous book (-0.47). It was 0.71 on the stock book. Shorter windows and the 4-hour holdouts are in `apps/jarvis/lib/trading/simulation-results.json`. Several of those windows also lost money. The last 30 daily bars of the major-crypto book had no accepted signal, so that slice ended where it started.

Simulated shorts are included in the nets above (major crypto shorts -$7.94, autonomous shorts -$34.64). They post cash collateral and a borrow charge. They are not sent to an exchange. Foreign exchange, commodities, metals, bonds, REITs, and international stocks were not simulated: no free multi-year history came back. Forward paper trading is armed at these ending balances and does not place an order until a completed daily bar is newer than the test.

## December 2 rerun and confirmation review

The December 1 losses above are preserved in `simulation-results.json` under `preserved`. They were not replaced. A rerun of the same rules on December 2, 2026, with one newer completed session, lost $42.66 across the five books and $125.66 on the autonomous book. That is the same result plus the new bar, not evidence that a stronger model trades better.

A second rule was fixed before that rerun. Inside each training window, the strategy is chosen on the earlier bars only. It is rejected when the last 63 training bars, after a 5-bar gap, already contain at least 3 trades and a negative net. The test window is not used for that decision. That review lost more: five books -$76.20, autonomous book -$208.24. It is a failed follow-up, and it stays in the file.

No AI Gateway credential was available, so no frontier model was called. AI operating cost for this test is $0. The bulk of the scoring is deterministic. On December 2 the forward check found no daily bar newer than the December 1 test, so it recorded zero paper orders. Real money stayed off.

## December 2 alternative rules

A later pass scored six pre-registered reviews on the same daily bars and the same costs: the existing baseline, long-only, a training cost filter, a training regime filter, 0.25% risk, and 1% risk. Each review also has an adaptive book that weights names by that fold's training profit factor and caps each name at 25%. The untouched test window does not set the choice. All six reviews are stored in `simulation-ai-compare.json`. The earlier results file was not overwritten.

The four-book baseline in that file lost $38.28. Long-only lost $29.00. The regime filter lost $37.33. The cost filter lost $58.01. Quarter size lost $19.08. Double size lost $70.96. Quarter size loses less because the edge is negative, not because a new strategy was found. Major-crypto losses remain after shorts are removed. Stocks and ETFs match the December 2 baseline trade counts. A 15-minute holdout on Bitcoin, Ether, and Solana stayed in cash. GDELT returned HTTP 429. SEC EDGAR answered and was not used to trade.

This environment still has no AI Gateway credential, and the production free tier refused `openai/gpt-6-luna` on December 2. No model reply was invented. AI cost for this pass is $0. Adding AI Gateway credit is an owner action. Paper trading stayed on.

## Production model study

`apps/jarvis/scripts/run-ai-live.mjs` runs only on the production build of the `budgetos` Vercel project, where the gateway login exists. Other projects, preview builds, and local builds skip it. One build claims a lock in `jarvis_state`. It calls `openai/gpt-6-luna`, `openai/gpt-4o-mini`, and the stronger catalog models only while the next call still fits under a $2 run cap and the $3 and $30 ceilings. Choices for the 2025 test are made from bars through June 30, 2024. A separate choice for the three-year test is made only from bars before 2024. The test prices are not in the prompt. Replies, token counts, costs, and paper results are written to `settings.aiPaperStudy`. A failure exits 0 so the site build continues. No order is placed. Automatic credit reloading is not changed. The first production pass on December 2 connected all six models and spent $0.52, but the choice text was cut off before it could be scored. The second pass parsed the completed choices and scored them. Both passes are stored. Together they cost $1.08. The day's AI ledger, including the earlier $0.03, is $1.11 of the $3 daily ceiling and $1.11 of the $30 monthly ceiling.

Every model answered through the production gateway. GPT-6 Luna, GPT-4o Mini, GPT-6.2 Sol, Claude Sonnet 5.5, Claude Opus 5.5, and GPT-6.2 Astra each returned HTTP 200. The fair comparison uses 0.5% risk. The models chose that risk, so the separate adaptive-risk result matches, except GPT-4o Mini's adaptive book, which lost more. Luna's and Sol's validation revisions did not return a usable choice list, so those revisions were not scored. GDELT did not answer. SEC EDGAR answered and was not used to trade. On the 15-minute test from November 6, 2026, Luna chose cash for Bitcoin, Ether, and Solana. That test had no trades. Buy-and-hold of $1,000 lost about $222, $261, and $210.

The four $2,000 books are major crypto, meme coins, US stocks, and ETFs. Buy-and-hold invests the whole book. The rules risk 0.5% per trade, so most of the simulated cash stays idle.

Choices locked on data through June 30, 2024, then scored from January 1, 2025:

| Window | Deterministic | GPT-6 Luna | GPT-4o Mini | GPT-6.2 Sol | Sonnet 5.5 | Opus 5.5 | Astra | Buy-and-hold |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| First 30 days | -$7.03 | -$23.96 | -$14.37 | -$17.31 | -$23.96 | -$15.87 | -$17.31 | +$174.48 |
| First 90 days | -$22.91 | -$43.39 | -$32.97 | -$34.27 | -$43.39 | -$34.53 | -$34.27 | -$1,860.85 |
| First 365 days | +$3.43 | +$19.24 | -$3.60 | +$19.24 | +$19.24 | +$21.98 | +$19.24 | -$951.85 |
| Full test | -$74.15 | -$69.78 | -$86.85 | -$82.27 | -$69.78 | -$72.72 | -$82.27 | -$1,702.92 |

Choices locked on data before 2024, then scored from January 2024 through the latest bar:

| Window | Deterministic | GPT-6 Luna | GPT-4o Mini | GPT-6.2 Sol | Sonnet 5.5 | Opus 5.5 | Astra | Buy-and-hold |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| First 30 days | +$23.45 | +$35.50 | +$22.84 | +$29.67 | +$33.54 | +$33.54 | +$29.67 | -$309.70 |
| First 90 days | +$57.82 | +$251.50 | +$114.22 | +$175.79 | +$204.05 | +$204.05 | +$175.79 | +$6,806.61 |
| First 365 days | +$79.07 | +$286.69 | +$139.07 | +$221.21 | +$240.57 | +$240.57 | +$221.21 | +$13,728.41 |
| Full test | +$5.01 | +$215.47 | +$51.23 | +$141.29 | +$192.38 | +$192.38 | +$141.29 | +$3,147.22 |

Luna made the most of the model books on the three-year test, $215.47 after costs, against buy-and-hold of $3,147.22. On that same test the stock book buy-and-hold made $1,955.65 while the best model, GPT-4o Mini, made $12.94. The ETF buy-and-hold made $1,095.43 while the models made $38.46. The smaller losses in the 2025 crypto and meme windows come mostly from leaving cash idle while a fully invested buy-and-hold fell. No model beat buy-and-hold on the combined books across the three-year test. The earlier walk-forward losses of $43.74 and $127.66 remain in `simulation-results.json`.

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
