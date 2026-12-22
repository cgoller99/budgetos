import { etParts, etTimestamp, isUsEquitySessionOpen } from "./session.mjs";
const NASDAQ_HEADERS = {
  Accept: "application/json",
  Origin: "https://www.nasdaq.com",
  Referer: "https://www.nasdaq.com/",
};
function chartPoints(body) {
  const chart = body?.data?.chart ?? body?.data ?? body?.chart;
  if (Array.isArray(chart)) return chart;
  if (Array.isArray(chart?.data)) return chart.data;
  return [];
}


/** Nasdaq chart x may encode ET wall-clock components as though they were UTC.
 * Decode only when the provider's explicit minute label corroborates x. */
function normalizeNasdaqChartPoints(points, now) {
  const ceiling = now.getTime();
  if (!Number.isFinite(ceiling)) return [];
  return points.flatMap(point => {
    if (!Number.isSafeInteger(point?.x)) return [];
    const date = new Date(point.x);
    if (!Number.isFinite(date.getTime())) return [];
    const label = /^([1-9]|1[0-2]):([0-5][0-9])\s+(AM|PM)\s+ET$/i.exec(String(point.z?.dateTime ?? "").trim());
    if (!label) return [];
    const hour = Number(label[1]) % 12 + (label[3].toUpperCase() === "PM" ? 12 : 0);
    const minute = Number(label[2]);
    const parts = etParts(date);
    let at = point.x;
    if (parts.hour !== hour || parts.minute !== minute) {
      if (date.getUTCHours() !== hour || date.getUTCMinutes() !== minute) return [];
      at = etTimestamp(date.toISOString().slice(0, 10), hour, minute)
        + date.getUTCSeconds() * 1000 + date.getUTCMilliseconds();
      const corrected = etParts(new Date(at));
      if (corrected.hour !== hour || corrected.minute !== minute) return [];
    }
    return at <= ceiling ? [{ ...point, x: at }] : [];
  }).sort((a, b) => a.x - b.x);
}


const symbols = Object.freeze(["AAPL","MSFT","NVDA","SPY","QQQ"]);
const etfs = new Set(["SPY","QQQ"]);
const ttl = 120000;
export function createEquityPriceDisplay({ fetchImpl = (...args) => fetch(...args), clock = Date.now } = {}) {
  let cache, pending;
  async function read() {
    const now = clock();
    if (cache && now >= cache.at && now - cache.at < ttl) return cache.rows;
    if (pending) return pending;
    pending = Promise.all(symbols.map(async symbol => {
      try {
        const assetClass = etfs.has(symbol) ? "etf" : "stocks";
        const response = await fetchImpl("https://api.nasdaq.com/api/quote/"+symbol+"/chart?assetclass="+assetClass, { method:"GET", headers:NASDAQ_HEADERS, signal:AbortSignal.timeout(6000), redirect:"error", cache:"no-store" });
        if (!response.ok) return {symbol, price:null, at:null};
        const chart = chartPoints(await response.json());
        const points = normalizeNasdaqChartPoints(chart.slice(-1500), new Date(clock()));
        const latest = points.findLast(p=>Number.isFinite(Number(p.y)) && Number(p.y)>0 && isUsEquitySessionOpen(new Date(p.x)));
        if (latest) return {symbol, price:Number(latest.y), at:new Date(latest.x).toISOString()};
      } catch { /* Missing quotes are never fabricated. */ }
      return {symbol, price:null, at:null};
    })).then(rows => {cache={at:clock(),rows};return rows;}).finally(()=>{pending=undefined;});
    return pending;
  }
  return async function display(request) {
    const headers = {"Cache-Control":"private, no-store","Vary":"Cookie"};
    if (request.method!=="GET") return Response.json({error:"Method not allowed"},{status:405,headers:{...headers,Allow:"GET"}});
    const rows = await read(); const now = clock();
    return Response.json({source:"Nasdaq", quotes:rows.map(row=>{const age=now-Date.parse(row.at);return {...row,fresh:Number.isFinite(age)&&age>=0&&age<600000};})},{headers});
  };
}
export const equityPriceDisplay = createEquityPriceDisplay();
