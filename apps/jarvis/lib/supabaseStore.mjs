import { emptyState, normalizeState } from "./store.mjs";

const STATE_LIMIT = 900_000;

export function supabaseCredentials(env = {}) {
  const url = String(env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/$/, "");
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  return url && key ? { url, key } : null;
}

export function createSupabaseStore({ url, key, fetchImpl = fetch, id = "current" }) {
  const base = `${String(url).replace(/\/$/, "")}/rest/v1/jarvis_state`;
  let tail = Promise.resolve();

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

  async function readRow() {
    const result = await request(`?id=eq.${encodeURIComponent(id)}&select=document,version`, { method: "GET" });
    if (!result.ok || !Array.isArray(result.rows)) throw new Error("Jarvis state store is unavailable.");
    return result.rows[0] ?? null;
  }

  function parse(row, day) {
    if (!row?.document) return emptyState(day);
    return normalizeState(row.document, day);
  }

  async function save(state, version) {
    const body = JSON.stringify(state);
    if (body.length > STATE_LIMIT) throw new Error("Jarvis state is too large to store.");
    const payload = { id, document: state, version, updated_at: new Date().toISOString() };
    if (version === 1) {
      return request("", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(payload),
      });
    }
    return request(`?id=eq.${encodeURIComponent(id)}&version=eq.${version - 1}`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ document: state, version, updated_at: payload.updated_at }),
    });
  }

  async function updateOnce(day, mutator) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const row = await readRow();
      const next = parse(row, day);
      await mutator(next);
      const version = Number.isInteger(row?.version) ? row.version + 1 : 1;
      const saved = await save(next, version);
      if (saved.status === 409) continue;
      if (!saved.ok) throw new Error("Jarvis state store is unavailable.");
      if (Array.isArray(saved.rows) && saved.rows.length === 1) return structuredClone(next);
    }
    throw Object.assign(new Error("Jarvis store is locked; retry shortly."), { status: 503 });
  }

  return {
    mode: "supabase",
    read(day) {
      return exclusive(async () => structuredClone(parse(await readRow(), day)));
    },
    update(day, mutator) {
      return exclusive(() => updateOnce(day, mutator));
    },
  };
}
