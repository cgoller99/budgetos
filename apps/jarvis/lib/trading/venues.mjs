/** Future brokerage seams. Nothing here can send an order. */

export const LIVE_TRADING_ENABLED = false;

export const FUTURE_VENUES = [
  {
    id: "coinbase",
    kind: "crypto",
    status: "not_connected",
    withdrawals: "forbidden",
    note: "Interface reserved. No API key is read and no account is linked.",
  },
  {
    id: "kraken",
    kind: "crypto",
    status: "not_connected",
    withdrawals: "forbidden",
    note: "Interface reserved. No API key is read and no account is linked.",
  },
  {
    id: "alpaca",
    kind: "us-equity",
    status: "not_connected",
    withdrawals: "forbidden",
    note: "Interface reserved. Paper and live keys stay unused.",
  },
];

export function marketDataSource(id) {
  if (id === "binance_public" || id === "nasdaq_public") {
    return { id, connected: true, liveTrading: false, paid: false };
  }
  return { id: id || "unknown", connected: false, liveTrading: false, paid: false };
}

export function accountAdapter() {
  return { connected: false, liveTrading: false, balances: null };
}

export function placeLiveOrder() {
  throw new Error("Live trading is disabled. No exchange or brokerage is connected.");
}

export function cancelLiveOrder() {
  throw new Error("Live trading is disabled. No exchange or brokerage is connected.");
}
