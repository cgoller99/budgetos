/** Paper-trading only. Never connects to real-money venues. */

export const TRADING_MODE = "paper";
export const STARTING_CASH = 1000;
export const RISK_PER_TRADE = 0.005; // 0.5%
export const DAILY_LOSS_LIMIT = 0.03; // 3%
export const MAX_DRAWDOWN = 0.10; // 10%
export const FEE_BPS = 10; // 0.10% per side (maker/taker-ish)
export const SLIPPAGE_BPS = 5; // 0.05% adverse
export const SPREAD_BPS = 4; // half-spread applied each way ≈ 0.04%
export const SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"];
export const INTERVAL = "1h";
export const RESEARCH_INTERVALS = ["15m", "1h", "4h"];
export const MIN_BARS = 120;
export const LIVE_LOOKBACK = 500;
export const DISABLE_PROFIT_FACTOR = 0.9;
export const DISABLE_MIN_TRADES = 30;
export const RESEARCH_TRADE_TARGET = 500;
export const RESEARCH_PF_TARGET = 1.5;
export const STRATEGY_IDS = [
  "momentum",
  "mean_reversion",
  "breakout",
  "trend_following",
  "volume_impulse",
  "volatility_breakout",
  "trend_pullback",
];

export const ISOLATION_NOTE =
  "Trading Intelligence is paper-only and isolated from Buxme customer data, banking, and business funds. Real-money trading is disabled. Paper ticks use public market data only and do not spend the $10 AI ceiling.";

/** Separate simulated books. Each starts at $1,000. Neither can borrow or touch business funds. */
export const BOOK_CASH = 1000;
export const CRYPTO_BENCHMARK = "BTCUSDT";
export const EQUITY_STOCKS = ["AAPL", "MSFT", "NVDA"];
export const EQUITY_ETFS = ["SPY", "QQQ"];
export const EQUITY_SYMBOLS = [...EQUITY_STOCKS, ...EQUITY_ETFS];
export const EQUITY_BENCHMARK = "SPY";
export const EQUITY_FEE_BPS = 1;
export const EQUITY_SLIPPAGE_BPS = 2;
export const EQUITY_SPREAD_BPS = 2;
/** Approximate SEC fee on sells. Not a broker invoice. */
export const EQUITY_SELL_FEE_BPS = 1.278;
export const HORIZONS = ["day", "swing", "long"];
export const DAY_STRATEGY_IDS = ["momentum", "breakout", "volume_impulse"];
export const LONG_STRATEGY_IDS = ["trend_following", "trend_pullback"];
