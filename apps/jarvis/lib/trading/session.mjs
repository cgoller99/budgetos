/** US equity regular session in America/New_York. Crypto is not gated by this clock. */

const HOLIDAYS = new Set([
  "2025-01-01", "2025-01-20", "2025-02-17", "2025-04-18", "2025-05-26", "2025-06-19",
  "2025-07-04", "2025-09-01", "2025-11-27", "2025-12-25",
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19",
  "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18",
  "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);

export function etParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = type => parts.find(part => part.type === type)?.value || "";
  return {
    weekday: get("weekday"),
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: Number(get("hour")),
    minute: Number(get("minute")),
  };
}

export function etDateKey(now = new Date()) {
  const parts = etParts(now);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function etTimestamp(ymd, hour, minute) {
  const [year, month, day] = String(ymd).split("-").map(Number);
  let utc = Date.UTC(year, month - 1, day, hour + 5, minute);
  for (let i = 0; i < 4; i += 1) {
    const parts = etParts(new Date(utc));
    const wanted = Date.UTC(year, month - 1, day, hour, minute);
    const actual = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), parts.hour, parts.minute);
    const delta = wanted - actual;
    if (delta === 0) break;
    utc += delta;
  }
  return utc;
}

export function isUsEquitySessionOpen(now = new Date()) {
  const parts = etParts(now);
  const key = etDateKey(now);
  if (HOLIDAYS.has(key)) return false;
  if (parts.weekday === "Sat" || parts.weekday === "Sun") return false;
  const minutes = parts.hour * 60 + parts.minute;
  return minutes >= (9 * 60 + 30) && minutes < 16 * 60;
}

export function minutesToEquityClose(now = new Date()) {
  const parts = etParts(now);
  return (16 * 60) - (parts.hour * 60 + parts.minute);
}

/** Day-trading positions must be flat into the close and while the session is shut. */
export function shouldFlattenDayTrade(now = new Date()) {
  if (!isUsEquitySessionOpen(now)) return true;
  return minutesToEquityClose(now) <= 15;
}
