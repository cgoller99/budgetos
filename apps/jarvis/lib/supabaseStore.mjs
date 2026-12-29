import { emptyState, normalizeState } from "./store.mjs";

const STATE_LIMIT = 900_000;
// The main document includes legacy paper-research history. Preserve it while
// allowing ordinary chat writes; other stores retain their original ceiling.
const MAIN_STATE_LIMIT = 1_200_000;

export function supabaseCredentials(env = {}) {
  const url = String(env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/$/, "");
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  return url && key ? { url, key } : null;
}

export function createSupabaseStore({ url, key, fetchImpl = fetch, id = "current", readCacheMs = 10_000, now = Date.now }) {
  const base = `${String(url).replace(/\/$/, "")}/rest/v1/jarvis_state`;
  let tail = Promise.resolve();
  // Each read returns the full JARVIS document (hundreds of KB). Collapse bursts of
  // dashboard requests while never serving cached data to a write transaction.
  let cachedRow = null;
  let cacheUntil = 0;
  let pendingRead = null;

  function exclusive(operation) {
    const run = tail.then(operation, operation);
    tail = run.then(() => undefined, () => undefined);
    return run;
  }

  async function request(query, options) {
    const response = await fetchImpl(`${base}${query}`, {
      ...options,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(options.headers ?? {}),
      },
      signal: AbortSignal.timeout(8000),
    });
    const rows = response.ok && typeof response.json === "function" ? await response.json().catch(() => null) : null;
    return { ok: response?.ok === true, status: response?.status || 0, rows };
  }

  async function readRow(fresh = false) {
    if (!fresh && cachedRow !== null && now() < cacheUntil) return cachedRow;
    if (!fresh && pendingRead) return pendingRead;
    const load = async () => {
      const result = await request(`?id=eq.${encodeURIComponent(id)}&select=document,version`, { method: "GET" });
      if (!result.ok || !Array.isArray(result.rows)) throw new Error("Jarvis state store is unavailable.");
      const row = result.rows[0] ?? null;
      if (!fresh) {
        cachedRow = row;
        cacheUntil = now() + readCacheMs;
      }
      return row;
    };
    if (fresh) return load();
    pendingRead = load();
    try { return await pendingRead; } finally { pendingRead = null; }
  }

  function parse(row, day) {
    if (!row?.document) return emptyState(day);
    return normalizeState(row.document, day);
  }

  // Query individual JSONB fields server-side instead of downloading the
  // entire persisted document for read-only dashboard endpoints.
  async function readSelected(paths) {
    if (!Array.isArray(paths) || !paths.length || paths.length > 24 ||
        paths.some(path => !/^[a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*)*$/.test(path))) {
      throw new Error("Invalid Jarvis dashboard projection.");
    }
    const select = paths.map((path, index) =>
      `f${index}:document->${path.split(".").join("->")}`).join(",");
    const result = await request(`?id=eq.${encodeURIComponent(id)}&select=${encodeURIComponent(select)}`, { method: "GET" });
    if (!result.ok || !Array.isArray(result.rows)) throw new Error("Jarvis dashboard projection is unavailable.");
    const row = result.rows[0] ?? {};
    const state = {};
    for (let index = 0; index < paths.length; index += 1) {
      let target = state;
      const keys = paths[index].split(".");
      for (const part of keys.slice(0, -1)) target = target[part] ??= {};
      target[keys.at(-1)] = row[`f${index}`] ?? null;
    }
    return state;
  }

  async function save(state, version) {
    const body = JSON.stringify(state);
    if (body.length > (id === "current" ? MAIN_STATE_LIMIT : STATE_LIMIT)) throw Object.assign(new Error("Jarvis storage capacity reached. Existing records are preserved; maintenance is required."), { status: 503 });
    const payload = { id, document: state, version, updated_at: new Date().toISOString() };
    if (version === 1) {
      return request("?select=version", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(payload),
      });
    }
    return request(`?id=eq.${encodeURIComponent(id)}&version=eq.${version - 1}&select=version`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ document: state, version, updated_at: payload.updated_at }),
    });
  }

  async function updateOnce(day, mutator) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const row = await readRow(true);
      const next = parse(row, day);
      const before = row ? JSON.stringify(next) : null;
      await mutator(next);
      // Fresh read proves the no-op; preserve initial insert and CAS for all actual changes.
      if (row && JSON.stringify(next) === before) {
        cachedRow = null; cacheUntil = 0;
        return structuredClone(next);
      }
      const version = Number.isInteger(row?.version) ? row.version + 1 : 1;
      const saved = await save(next, version);
      if (saved.status === 409) continue;
      if (!saved.ok) throw new Error("Jarvis state store is unavailable.");
      if (Array.isArray(saved.rows) && saved.rows.length === 1) {
        cachedRow = null;
        cacheUntil = 0;
        return structuredClone(next);
      }
    }
    throw Object.assign(new Error("Jarvis store is locked; retry shortly."), { status: 503 });
  }

  return {
    mode: "supabase",
    readSelected(_day, paths) {
      return readSelected(paths);
    },
    read(day) {
      return exclusive(async () => structuredClone(parse(await readRow(), day)));
    },
    update(day, mutator) {
      return exclusive(() => updateOnce(day, mutator));
    },
  };
}
