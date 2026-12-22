import { rateReader } from "../jarvis/revenueFx.mjs";
// Stripe balance transaction amounts are signed integers in settlement minor units.
const earnings = new Set(["charge", "refund", "refund_failure", "charge_failure", "dispute", "dispute_reversal", "fee", "network_cost"]);
const transfers = new Set(["topup", "topup_reversal", "payout", "payout_reversal", "payout_cancel", "payout_failure"]);
export async function summarizeStripeLedger(transactions) {
  const currencies = new Map();
  const zeroDecimal = new Set("bif clp djf gnf jpy kmf krw mga pyg rwf vnd vuv xaf xof xpf".split(" "));
  const threeDecimal = new Set("bhd jod kwd omr tnd".split(" "));
  const rate = rateReader();
  let usd = 0, fxComplete = true;
  const unsupported = new Set();
  let count = 0;
  let first = null;
  let last = null;
  for await (const row of transactions) {
    const category = row.reporting_category;
    if (!Number.isSafeInteger(row.net) || !Number.isSafeInteger(row.amount) ||
        !Number.isSafeInteger(row.fee) || row.net !== row.amount - row.fee ||
        !/^[a-z]{3}$/.test(row.currency) || !Number.isSafeInteger(row.created)) throw Error("Invalid balance transaction");
    count++;
    first = first === null ? row.created : Math.min(first, row.created);
    last = last === null ? row.created : Math.max(last, row.created);
    if (transfers.has(category) && row.fee === 0) continue;
    if (!earnings.has(category) && !transfers.has(category)) { unsupported.add(category || "unknown"); continue; }
    const bucket = currencies.get(row.currency) || {netMinor:0, grossSalesMinor:0};
    bucket.netMinor += transfers.has(category) ? -row.fee : row.net;
    if (category === "charge") bucket.grossSalesMinor += row.amount;
    if (!Number.isSafeInteger(bucket.netMinor) || !Number.isSafeInteger(bucket.grossSalesMinor)) throw Error("Ledger total overflow");
    currencies.set(row.currency, bucket);
    const minor = transfers.has(category) ? -row.fee : row.net;
    if (minor) {
      try {
        const divisor = zeroDecimal.has(row.currency) ? 1 : threeDecimal.has(row.currency) ? 1000 : 100;
        usd += minor / divisor * await rate(row.currency.toUpperCase(), new Date(row.created * 1000).toISOString().slice(0,10));
      } catch { fxComplete = false; }
    }
  }
  return {estimatedNetUsd:fxComplete && !unsupported.size ? Math.round(usd*100)/100 : null, count, first, last, currencies:Object.fromEntries(currencies), unsupported:[...unsupported], complete:unsupported.size === 0};
}
