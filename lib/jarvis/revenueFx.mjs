// Daily reference rates are estimates. Use the latest published rate on or before the reporting date.
export function rateReader() {
  const cache = new Map();
  return async function usdRate(currency, day) {
    if (currency === "USD") return 1;
    if (!/^[A-Z]{3}$/.test(currency) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error("Invalid rate request");
    const key = currency + day;
    if (!cache.has(key)) {
      const response = await fetch("https://api.frankfurter.dev/v1/" + day + "?base=" + currency + "&symbols=USD", {signal:AbortSignal.timeout(6000)});
      if (!response.ok) throw Error("Historical rate unavailable");
      const data = await response.json();
      const age = Date.parse(day) - Date.parse(data.date);
      if (data.base !== currency || !(data.rates?.USD > 0) || !Number.isFinite(data.rates.USD) || !(age >= 0 && age <= 7 * 86400000)) throw Error("Invalid reference rate");
      cache.set(key, data.rates.USD);
    }
    return cache.get(key);
  };
}
