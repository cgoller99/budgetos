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

## Model-written rules, scored December 2, 2026

The menu study let a model pick one of seven existing rules at 0.5% risk. This pass is a separate $10,000 paper book. Each model wrote its own symbols, core holding, entry, hold, and stop. A deterministic search then ran 9,720 training simulations of that rule and ranked them by the weakest of four training folds. The locked rule was scored once, at 25%, 50%, 75%, and 100% of capital. Nothing was borrowed. The record is `settings.aiPaperDesign` version 1, completed at 6:48 PM ET. `settings.aiPaperStudy` version 2 and both earlier result files are unchanged.

All six models answered HTTP 200. The run made 136,080 simulations and spent 30 cents. Combined with the earlier study, the day and the month stand at $1.41 of the $3 and $30 ceilings. No order was placed. Automatic reloading stayed off.

| Model | Calls | Prompt tokens | Completion tokens | Cents |
|---|---:|---:|---:|---:|
| Claude Opus 5.5 | 4 | 5,324 | 1,667 | 8 |
| GPT-6.2 Astra | 4 | 3,353 | 218 | 6 |
| Claude Sonnet 5.5 | 4 | 5,327 | 1,193 | 4 |
| GPT-4o Mini | 4 | 3,380 | 162 | 4 |
| GPT-6 Luna | 4 | 3,329 | 1,091 | 4 |
| GPT-6.2 Sol | 4 | 3,382 | 295 | 4 |

A p-value is a two-sided normal approximation and appears only with at least 60 daily excess returns. A fully invested benchmark holds the model's mix with 100% of the cash. A matched benchmark holds that mix at the strategy's average exposure.

### Test from January 1, 2025 through December 1, 2026

The model saw training profiles through June 30, 2024, then the training search and the second half of 2024, and then locked one id. Luna, Mini, Sol, and Opus locked cash. Sonnet and Astra locked a fully invested core, so at 100% utilization their result is the buy-and-hold of that core.

Full window, dollars on $10,000:

| Model | Locked rule | 25% | 50% | 75% | 100% | Fully invested | Matched at 100% | Max drawdown at 100% |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Sonnet 5.5 | Core QQQ, NVDA, META, MSFT | +439.92 | +879.83 | +1,319.75 | +1,759.66 | +1,759.66 | +1,759.66 | 26.8% |
| Astra | Core NVDA | +387.69 | +775.37 | +1,163.06 | +1,550.75 | +1,550.75 | +1,550.75 | 47.5% |
| Grid, not a model | Momentum on AAPL, MSFT, NVDA, BTC | +74.34 | +148.68 | +223.02 | +297.36 | +855.08 | +811.50 | 27.6% |
| Opus 5.5 | Cash | 0 | 0 | 0 | 0 | -105.63 | 0 | 0 |
| Luna | Cash | 0 | 0 | 0 | 0 | +1,550.75 | 0 | 0 |
| Mini | Cash | 0 | 0 | 0 | 0 | +2,039.80 | 0 | 0 |
| Sol | Cash | 0 | 0 | 0 | 0 | +2,205.83 | 0 | 0 |

Sonnet was ahead in 14 of 23 month-to-month changes. Astra was ahead in 15 of 23. The grid made 18 trades, won 9, and paid $73.82 in costs at 100%. Its full-window p-value versus the fully invested mix is 0.35. No full-window p-value in this test is below 0.05.

At 100% utilization, the same locks over the shorter slices:

| Model | First 30 days | First 90 days | First 365 days |
|---|---:|---:|---:|
| Sonnet 5.5 | +175.94 | -1,076.14 | +2,087.26 |
| Astra | -842.14 | -2,036.74 | +3,704.83 |
| Grid | -235.10 | -1,374.13 | +880.28 |
| Opus 5.5, Luna, Mini, Sol | 0 | 0 | 0 |

Those shorter Sonnet and Astra numbers equal their fully invested benchmarks. The 30-day and 90-day slices have fewer than 60 excess days, so they have no p-value. The grid's first 365 days made +$880.28 against a fully invested +$1,388.86, p 0.17.

### Test from January 1, 2024 through December 1, 2026

The lock used only profiles from before 2024. There was no second look. Full window at 100% utilization:

| Model | Locked rule | Net | Fully invested | Matched | Excess vs full | p vs full | Trades | Costs | Max drawdown | Up months |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Luna | Momentum, NVDA | +18,168.93 | +21,914.57 | +21,016.43 | -3,745.64 | 0.30 | 6 | 131.80 | 47.5% | 21/35 |
| Opus 5.5 | Momentum, NVDA, META, MSFT, AMZN | +9,598.04 | +10,197.67 | +9,545.44 | -599.63 | 0.64 | 24 | 87.07 | 28.1% | 21/35 |
| Sonnet 5.5 | Core QQQ, MSFT, META, NVDA, SPY | +9,162.97 | +9,162.97 | +9,155.02 | 0 | — | 0 | 0 | 29.4% | 22/35 |
| Mini | Momentum, AAPL | +7,648.64 | +8,914.68 | +8,391.00 | -1,266.03 | 0.60 | 6 | 63.55 | 30.2% | 22/35 |
| Grid, not a model | Momentum, AAPL, MSFT, NVDA, BTC | +7,459.08 | +9,469.73 | +9,010.19 | -2,010.65 | 0.17 | 27 | 184.68 | 29.8% | 19/35 |
| Sol | RSI, AMZN | +5,165.47 | +7,306.51 | +4,741.24 | -2,141.04 | 0.55 | 4 | 38.94 | 26.4% | 13/35 |
| Astra | Momentum, SOL | +2,979.06 | -2,897.76 | -1,739.75 | +5,876.82 | 0.71 | 64 | 2,578.25 | 56.5% | 13/35 |

Sonnet's matched benchmark differs by +$7.95, p 0.047, on a book with 99.9% exposure. That is the only full-window p-value below 0.05, and the dollar gap is $7.95. Astra's SOL book finished ahead of a falling SOL buy-and-hold by $5,876.82, with p 0.71. Opus finished $52.59 ahead of its matched benchmark, p 0.95, and $599.63 behind fully invested.

The same full window at the other utilizations:

| Model | 25% net | 25% vs full | 50% net | 50% vs full | 75% net | 75% vs full |
|---|---:|---:|---:|---:|---:|---:|
| Luna | +4,542.23 | -17,372.34 | +9,084.47 | -12,830.10 | +13,626.70 | -8,287.87 |
| Opus 5.5 | +2,399.51 | -7,798.16 | +4,799.02 | -5,398.65 | +7,198.53 | -2,999.14 |
| Sonnet 5.5 | +2,290.74 | -6,872.23 | +4,581.48 | -4,581.48 | +6,872.23 | -2,290.74 |
| Mini | +1,912.16 | -7,002.52 | +3,824.32 | -5,090.35 | +5,736.48 | -3,178.19 |
| Grid | +1,864.77 | -7,604.96 | +3,729.54 | -5,740.19 | +5,594.31 | -3,875.42 |
| Sol | +1,291.37 | -6,015.14 | +2,582.74 | -4,723.77 | +3,874.10 | -3,432.40 |
| Astra | +744.76 | +3,642.53 | +1,489.53 | +4,387.29 | +2,234.29 | +5,132.06 |

Luna's shortfall versus fully invested has p 0.032, 0.017, and 0.020 at 25%, 50%, and 75%. The grid's shortfall has p 0.035 at 50% and 0.025 at 75%. Astra's dollar lead over its falling benchmark has p 0.57, 0.50, and 0.43 at those three utilizations.

At 100%, the first slices of this test were:

| Model | First 30 days | First 90 days | First 365 days |
|---|---:|---:|---:|
| Luna | +2,668.05 | +8,234.21 | +15,710.51 |
| Opus 5.5 | +1,289.77 | +3,726.21 | +7,535.48 |
| Sonnet 5.5 | +1,178.75 | +3,088.95 | +6,286.35 |
| Grid | +652.35 | +3,494.82 | +7,382.33 |
| Mini | -229.62 | -1,090.06 | +2,978.07 |
| Sol | 0 | 0 | +1,251.17 |
| Astra | -2,839.29 | +4,504.11 | +1,994.01 |

Luna's fully invested mix made +$2,736.99, +$8,341.57, and +$17,911.26 on those three slices. Astra's fully invested SOL mix made -$500.31, +$9,835.12, and +$8,547.72. The 30-day slices have no p-value. On the first 365 days, holding only 25% was significantly behind the fully invested mix for Opus (p 0.036), Sonnet (p 0.038), the grid (p 0.009), and Luna (p 0.013).

## Production model study

`apps/jarvis/scripts/run-ai-live.mjs` runs only on the production build of the `budgetos` Vercel project, where the gateway login exists. Other projects, preview builds, and local builds skip it. One build claims a lock in `jarvis_state`. It calls `openai/gpt-6-luna`, `openai/gpt-4o-mini`, and the stronger catalog models only while the next call still fits under a $2 run cap and the $3 and $30 ceilings. Choices for the 2025 test are made from bars through June 30, 2024. A separate choice for the three-year test is made only from bars before 2024. The test prices are not in the prompt. Replies, token counts, costs, and paper results are written to `settings.aiPaperStudy`. A failure exits 0 so the site build continues. No order is placed. Automatic credit reloading is not changed. The first production pass on December 2 connected all six models and spent $0.52, but the choice text was cut off before it could be scored. The next pass parses every complete choice and scores it. The first pass stays on the study record.

## Broad universe, December 2, 2026

Paper only. No leverage and no orders. The search was trained on prices before January 1, 2024 and scored once from that date through December 2, 2026. That span is two years and eleven months, not a completed third year. Starting cash is $10,000 on every book. Complete trades are in `apps/jarvis/lib/trading/simulation-breadth.json`.

The universe that loaded is 1,535 equity series (502 large, 397 mid, 567 small, 27 broad and sector ETFs, 8 commodity ETFs, 21 names with a pre-2024 decline of at least 70%, and 13 other former index names) plus 135 crypto pairs, of which 54 existed before the test. Yahoo had no history for 245 removed tickers, so the stock list is still tilted toward companies that survived. News and point-in-time earnings were not available. A first pass with no minimum price turned sub-penny prints, especially FRCB and CPWR, into six-figure paper profits. Those fills are not tradeable. The numbers below require a stock price of at least $5 and $1,000,000 of daily dollar volume, scaled down for shorter bars. Those floors were added after the bad pass, not by hunting for the cutoff with the best test result. The bad pass is stored with the report as `rejectedNoPriceFloor`.

417,596 simulations ran: 276,660 stock, 69,304 crypto, 69,304 ETF, 2,116 intraday, and 212 training revisions of the model rules. Twenty-four locked books were scored on the test. Significance uses that family. A raw p-value under 0.05 is not treated as a finding unless the Bonferroni and Benjamini-Hochberg values are also under 0.05. The approximate training-trial haircut is 5.09.

SPY buy-and-hold made $5,629.24. An equal-weight hold of the stock panel made $4,698.05. Bitcoin made $3,937.99.

The stock rule with the strongest adjusted result buys the five strongest 120-day large-cap momentum names and holds them about 60 trading days. It ended at $147,880.94, up $137,880.94. Maximum drawdown was 54.1%. Win rate 60.6%, profit factor 5.51, costs $734.77, Sharpe 1.71, Sortino 1.81. Twenty-three of 35 months were positive, and the worst month was about -22%. The raw p-value versus equal weight was 0.0018. Bonferroni was 0.043 and Benjamini-Hochberg was 0.040. Four trades, SNDK, LITE, BE, and MRNA, account for about $131,000 of the gain. SNDK did not exist in the training window; its series starts February 13, 2025. The first 30 days made $255.92, the first 90 days $4,558.66, and the first year $14,149.77. The latest 30 and 90 days lost $525.60 and $531.44. A 54% drawdown and twelve losing months is not a smooth monthly edge.

The other stock horizons made $34,032.15 (20-day hold, drawdown 40.4%, p 0.074), $29,916.97 (5-day, drawdown 52.4%, p 0.129), and $14,486.47 (1-day, drawdown 39.3%, p 0.293). None stayed significant after the family correction.

The six model rules, before any local rewrite, all finished ahead of SPY in dollars and none cleared the family correction:

| Model | Ending | Net | Max drawdown | Win rate | Profit factor | Costs | Up months | Sharpe | Sortino | p vs equal weight |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Opus 5.5 | $35,247.23 | $25,247.23 | 33.1% | 51.4% | 2.71 | $273.39 | 21/35 | 1.13 | 1.14 | 0.077 |
| Astra | $34,249.69 | $24,249.69 | 44.4% | 48.8% | 2.34 | $467.67 | 21/35 | 0.98 | 0.96 | 0.091 |
| Sol | $29,393.76 | $19,393.76 | 40.2% | 47.7% | 2.22 | $434.11 | 23/35 | 0.94 | 0.92 | 0.114 |
| Luna | $28,200.41 | $18,200.41 | 28.4% | 38.2% | 1.92 | $578.04 | 20/35 | 1.11 | 1.10 | 0.093 |
| Sonnet 5.5 | $19,436.48 | $9,436.48 | 22.0% | 42.9% | 1.54 | $446.86 | 20/35 | 0.75 | 0.78 | 0.403 |
| GPT-4o Mini | $16,062.97 | $6,062.97 | 37.7% | 40.4% | 1.23 | $788.92 | 16/35 | 0.51 | 0.47 | 0.666 |

An equal-weight blend of those six original books ended at $27,450.02, up $17,450.02, with a 29.3% maximum drawdown. That blend was not in the 24-book significance family. Sonnet and Opus replies were cut off by the token limit; the rule fields were intact and the notes were not. The gateway spend for the six calls was $0.07. The day total is $1.48 and the month total is $1.48, inside the $3 and $30 ceilings.

A one-pass neighborhood search on training data, not a second model call, then raised several books by moving them toward the same long momentum rule. The revised Opus book made $87,588.54 (Bonferroni 0.079). Those rewrites are labeled training-neighborhood in the result file. They are not independent model discoveries, and they concentrate in the same handful of names.

Crypto did not beat bitcoin. The best crypto book made $2,143.67 against bitcoin's $3,937.99, with a 51.7% drawdown. The other three crypto books lost money. ETF momentum held for 60 days made $8,929.69 against SPY's $5,629.24, drawdown 21.7%, 25 of 35 months up, p 0.273. The other ETF books were closer to the ETF equal-weight gain of $4,546.64 and were not significant.

Intraday samples are short and sit inside the same years already used for daily tests. Five-minute stock bars cover about 3,242 bars and lost $90.42. Fifteen-minute lost $76.28. Hourly lost $483.41 while the same basket's passive hold made $1,298.80. Crypto 5-minute, 15-minute, and 1-hour books all lost money. No scalping or day-trading rule showed a significant edge.

One series, STI, jumps from $5.04 to $22.71 on June 4, 2026 with an implausible dollar-volume print. It is a reused ticker, not the old SunTrust listing. A five-day momentum book lost $6,150.54 on it. That print is a remaining data defect.

Consistent positive months without a large drawdown did not show up. The only family-adjusted stock win gave back more than half the account on the way up and was negative over the latest 90 days. The smoother ETF book did not clear a statistical test against the market.

The six models were then shown only their training results and asked to rewrite the rule. That call spent $0.08 on December 2, 2026, at 7:33 PM Eastern. The day total is $1.56 and the month total is $1.56. Three notes were cut off by the token limit. The numbers in those replies were complete. A 40-bar hold and invested weights of 0.85 and 0.90 are not on the search grid, so the stored copy snapped them. The test below uses the numbers the models wrote. Each rule was scored once. None of the six clears a six-test correction, and none clears a 30-test correction that also counts the earlier locked books.

| Model | What changed | Ending | Net | Max drawdown | Win rate | Profit factor | Costs | Up months | Sharpe | Sortino | p vs equal weight |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Luna | 120-day large-cap momentum, 20 names, risk-on, fully invested | $39,687.75 | $29,687.75 | 34.3% | 56.3% | 3.47 | $262.61 | 22/35 | 1.19 | 1.21 | 0.056 |
| Astra | same family, 10% stop | $33,217.31 | $23,217.31 | 30.8% | 45.9% | 2.70 | $278.01 | 21/35 | 1.12 | 1.13 | 0.086 |
| Sol | same family, 75% invested, 10% stop | $26,503.16 | $16,503.16 | 27.7% | 45.9% | 2.61 | $215.10 | 21/35 | 1.02 | 1.02 | 0.151 |
| Opus | 40-bar hold, 90% invested, 15% stop | $25,603.02 | $15,603.02 | 39.4% | 47.8% | 2.26 | $182.83 | 19/35 | 0.92 | 0.93 | 0.162 |
| Sonnet | 40-bar hold, any cap, 85% invested, 15% stop | $15,063.55 | $5,063.55 | 32.3% | 36.2% | 1.39 | $255.59 | 18/35 | 0.46 | 0.47 | 0.767 |
| GPT-4o Mini | 60-bar hold, 10 names, 10% stop, any regime | $11,354.75 | $1,354.75 | 36.0% | 18.2% | 1.14 | $211.85 | 16/35 | 0.15 | 0.16 | 0.686 |

Luna's rewrite made more than its first rule. Astra's drawdown fell from 44.4% to 30.8% while the profit fell by about $1,000. Sol, Opus, Sonnet, and Mini all made less than their first rules. Mini's 10% stop turned the win rate into 18.2% and finished behind SPY. The largest revised winners are still LITE, SNDK, WDC, CIEN, and BE. An equal-weight blend of the six rewrites ended at $23,692.73, up $13,692.73, with a 28.8% drawdown, Sharpe 0.90, and a p-value of 0.208. That blend made less than the blend of the six original rules and less than Luna alone. The rewrites did not find a new opportunity. They moved toward the same long large-cap momentum rule, and the untouched test did not confirm the changes.

## Consistency checks, December 2, 2026

The rules below were already frozen. This pass did not search for a new rule and did not spend any AI money. SPY's price-only buy-and-hold ended at $15,622.98, up $5,622.98, with a 20.0% drawdown from February 20, 2025 to April 7, 2025. An equal-weight hold of the stock panel ended at $14,692.17. Fills use the exchange open, so these are price returns. Dividends are not collected. The same opens are used for the passive books.

Removing the four largest large-cap trades by subtraction, SNDK $54,588.64, LITE $32,037.25, BE $27,070.02, and MRNA $17,568.20, takes away $131,264.11. That is 95.2% of the published $137,880.94 profit. The account would have ended at $16,616.83. Running the same frozen rule with those four symbols blocked still ended at $70,405.93, because MU, WDC, CIEN, APP, and PLTR took their place. Drawdown stayed at 51.4%. The profit moved to the next names. It did not become a broad result.

Wider books and smaller position caps were scored once and not adopted. Ten names ended at $75,837.71 with a 49.8% drawdown. Twenty names ended at $53,320.80 with a 43.4% drawdown. A 5% cap on the five-name book ended at $31,429.05 with a 24.6% drawdown and $78 of costs, because most of the cash stayed idle. Inverse-volatility weights ended at $110,901.66 with a 47.4% drawdown. Luna and Astra already hold twenty names, so a 5% or 10% cap changes nothing: Luna's full book is 3.75% per name and Astra's is 5%.

A drawdown brake flattens after the loss is visible and then stays in cash. It cannot guarantee the target, because the breach bar can go through it. The large-cap 10% brake tripped on April 16, 2024 at an 11.9% drawdown and ended at $13,125.24. The 15% brake ended at $12,480.17 after a 16.2% breach. The 20% brake ended at $12,570.89 after a 21.8% breach. Astra's 20% brake overshot to 26.8% and ended at $8,909.52, a loss of $1,090.48. ETF's 15% brake ended at $9,988.63, a loss of $11.37.

| Frozen book | Ending | Net | Max drawdown | Costs | Months up | Weeks up | Worst week | Loss in the SPY decline | Sharpe |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Large-cap momentum | $147,880.94 | $137,880.94 | 54.1% | $734.77 | 24/36 | 99/153 | −23.0% | −51.2% | 1.71 |
| Astra original | $34,249.69 | $24,249.69 | 44.4% | $467.67 | 23/36 | 94/153 | −19.0% | −42.3% | 0.98 |
| Luna original | $28,200.41 | $18,200.41 | 28.4% | $578.04 | 22/36 | 93/153 | −11.4% | −21.6% | 1.11 |
| ETF momentum | $18,929.69 | $8,929.69 | 21.7% | $103.96 | 26/36 | 93/153 | −11.4% | −4.8% | 0.94 |
| SPY | $15,622.98 | $5,622.98 | 20.0% | one entry |  |  |  | −20.0% |  |

SPY fell in 12 of the 36 months. The large-cap book was up in 5 of those 12 months and fell 15.9% and 18.8% in February and March 2025, against SPY's 3.6% and 6.1%. Astra was up in 4 of the 12 and fell 13.6% and 15.4% in those two months. Luna was up in 4 of the 12, and its decline-window loss was close to SPY's. The ETF book was up in 5 of the 12 and lost 4.8% while SPY lost 20%. Its worst month was March 2026, at −9.3%. None of the four books was positive every month, and none stayed inside a 10% drawdown.

The panel still has survivorship and ticker problems. Yahoo had no daily history for 245 requested symbols, and 14 removed tickers had no usable pre-2024 history. Twenty-eight loaded series begin during the test, including SNDK on February 13, 2025. Eighty-one of 135 crypto pairs also begin during the test and were kept out of the search. SLE's first adjusted close is $90,720, which is not a usable price. STI starts on May 2, 2022 at $499 and then jumps from $5.04 to $22.71 on June 4, 2026. MRNA rose 177% on August 19, 2026, from $62.96 to $174.38, inside the large-cap book's winning trade. Adjusted close-to-close jumps of at least 80%, from a previous close of at least $5, are listed in `simulation-consistency.json`. There are 36 of them. Tens of thousands of other open-versus-adjusted-close gaps are dividend adjustments, not separate prices.

Four independent paper books were opened at 9:36 PM Eastern on December 2, 2026. Each starts at $10,000. No order has been filled, costs are $0, and the opening week and the partial month of December 2026 are flat. The historical test ends on December 2, 2026. The books wait for a daily bar after that date. The recorded horizon runs through March 2, 2027. The large-cap book would buy MRNA, CRL, OKTA, VEEV, and PTC at 20% each. Luna and Astra each have twenty pending names at their frozen weights. The ETF rule has no qualifying very-liquid fund, so that book stays in cash. None of the diagnostic variants replaced these frozen rules. The opening ledger is `apps/jarvis/lib/trading/forward-breadth.json`.

The hosted autonomy tick now marks those four books. `runPaperTick` probes the newest completed daily session. A session on or before December 2 does nothing. The next completed session fills the frozen targets at that session's open, using the same 4 basis-point entry and 4.278 basis-point exit already in the historical engine. Later sessions mark open to open, apply Luna's 10% stop when the prior low has gone through it, and keep every closed loss. When a hold ends, the same frozen rule ranks the stored roster from that session's closes and dollar volume. If less than 80% of the roster has a dollar print for the signal session, the book does not swap names and the miss is stored. No rule is refit on the 2024–2026 test. The check spends $0 and places no brokerage order. The hosted tick copies the forward ledger into the durable Jarvis record after every check, because the serverless trading file does not survive a restart. The Trading Intelligence page reads that record. It shows each forward book and the four combined, with cash, invested capital, recorded returns, open positions, planned orders, the blotter, rejected decisions, and the hosted-worker record. A line is labeled recorded only when the store wrote it. Historical studies stay in their own section and are not shown as live or real-money results. The owner's computer is not part of the schedule: GitHub Actions calls `GET /api/cron/jarvis-priorities` from GitHub's runners, and Vercel calls that same route at 2:15 AM Eastern. The Actions workflow is active, and its only recorded success is the December 2, 2026 run at 12:02 PM Eastern. These books start marking on the next hosted tick after this build is in production. Before the December 3 regular session, the newest SPY bar was still December 2, so there is no forward fill yet.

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
node --test apps/jarvis/test/trading.test.mjs apps/jarvis/test/spec-engine.test.mjs apps/jarvis/test/ai-design.test.mjs apps/jarvis/test/breadth-engine.test.mjs apps/jarvis/test/ai-breadth.test.mjs
```
