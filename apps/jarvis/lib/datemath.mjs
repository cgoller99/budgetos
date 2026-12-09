/**
 * Deterministic calendar arithmetic for deadlines. The model supplies ISO dates and an operation;
 * this module does the sums, so a due date is never a mental estimate. Dates are plain calendar
 * days (YYYY-MM-DD) computed at UTC midnight, which makes daylight-saving shifts irrelevant.
 * Public holidays are not known here. Pass them in `holidays` when they matter.
 */

export const TIME_ZONE = "America/New_York";
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_MS = 24 * 60 * 60 * 1000;

/** Parse a real calendar date. Returns the UTC-midnight timestamp, or null for anything else (including 2026-02-30). */
export function parseIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? "").trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = Date.UTC(year, month - 1, day);
  const check = new Date(time);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return time;
}

export function formatIsoDate(time) {
  return new Date(time).toISOString().slice(0, 10);
}

export function weekdayName(time) {
  return WEEKDAYS[new Date(time).getUTCDay()];
}

/** Today's calendar date in Eastern time, from any clock value. */
export function todayEastern(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(now instanceof Date ? now : new Date(now));
}

/** One line for the system prompt so the model always knows when "now" is. */
export function describeNow(now = new Date()) {
  const instant = now instanceof Date ? now : new Date(now);
  const day = todayEastern(instant);
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false }).format(instant);
  const weekday = weekdayName(parseIsoDate(day));
  return `Right now it is ${weekday} ${day}, ${clock} Eastern Time (${TIME_ZONE}). Use calculate_date for any day count, due date, or weekday; do not work it out in your head.`;
}

function fail(error) {
  return { ok: false, error };
}

function dateField(args, key) {
  const time = parseIsoDate(args[key]);
  return time === null ? null : time;
}

function holidaySet(list) {
  const set = new Set();
  for (const item of Array.isArray(list) ? list.slice(0, 60) : []) {
    const time = parseIsoDate(item);
    if (time !== null) set.add(time);
  }
  return set;
}

function isBusinessDay(time, holidays) {
  const day = new Date(time).getUTCDay();
  return day !== 0 && day !== 6 && !holidays.has(time);
}

const MAX_SPAN_DAYS = 36500;

export function calculateDate(args = {}, now = new Date()) {
  const op = String(args.op ?? "");
  const dated = (time, extra = {}) => ({ ok: true, op, date: formatIsoDate(time), weekday: weekdayName(time), ...extra });

  switch (op) {
    case "today": {
      const time = parseIsoDate(todayEastern(now));
      return dated(time, { timeZone: TIME_ZONE });
    }
    case "weekday_of": {
      const time = dateField(args, "date");
      if (time === null) return fail("date must be a real calendar date written YYYY-MM-DD.");
      return dated(time);
    }
    case "days_between": {
      const from = dateField(args, "from");
      const to = dateField(args, "to");
      if (from === null || to === null) return fail("from and to must be real calendar dates written YYYY-MM-DD.");
      const days = Math.round((to - from) / DAY_MS);
      return { ok: true, op, from: formatIsoDate(from), to: formatIsoDate(to), days, fromWeekday: weekdayName(from), toWeekday: weekdayName(to), note: "days is to minus from. Negative means the end date is earlier." };
    }
    case "add_days": {
      const from = dateField(args, "from");
      const days = Number(args.days);
      if (from === null) return fail("from must be a real calendar date written YYYY-MM-DD.");
      if (!Number.isInteger(days) || Math.abs(days) > MAX_SPAN_DAYS) return fail("days must be a whole number.");
      return dated(from + days * DAY_MS, { from: formatIsoDate(from), days });
    }
    case "add_business_days": {
      const from = dateField(args, "from");
      const days = Number(args.days);
      if (from === null) return fail("from must be a real calendar date written YYYY-MM-DD.");
      if (!Number.isInteger(days) || Math.abs(days) > 3650) return fail("days must be a whole number.");
      const holidays = holidaySet(args.holidays);
      const step = days < 0 ? -1 : 1;
      let current = from;
      let left = Math.abs(days);
      while (left > 0) {
        current += step * DAY_MS;
        if (isBusinessDay(current, holidays)) left -= 1;
      }
      return dated(current, { from: formatIsoDate(from), businessDays: days, note: holidays.size ? "Weekends and the listed holidays are skipped." : "Weekends are skipped. No holidays were listed, so none were skipped." });
    }
    case "next_weekday": {
      const from = dateField(args, "from");
      const wanted = WEEKDAYS.findIndex(name => name.toLowerCase() === String(args.weekday ?? "").trim().toLowerCase());
      if (from === null) return fail("from must be a real calendar date written YYYY-MM-DD.");
      if (wanted < 0) return fail("weekday must be a day name such as Friday.");
      let delta = (wanted - new Date(from).getUTCDay() + 7) % 7;
      if (delta === 0 && args.include_from !== true) delta = 7;
      return dated(from + delta * DAY_MS, { from: formatIsoDate(from), note: delta === 0 ? "Same day as from." : "The first such day after from." });
    }
    default:
      return fail("op must be one of today, weekday_of, days_between, add_days, add_business_days, next_weekday.");
  }
}
