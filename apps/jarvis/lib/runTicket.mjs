const TOKEN = /^[a-f0-9]{64}$/;

export function ticketShape(value) {
  return TOKEN.test(String(value ?? "").trim());
}

export async function claimRunTicket(header, env = {}, fetchImpl = fetch) {
  const token = String(header ?? "").trim();
  if (!ticketShape(token)) return false;
  const url = String(env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/$/, "");
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!url || !key) return false;
  const now = new Date().toISOString();
  let response;
  try {
    response = await fetchImpl(`${url}/rest/v1/jarvis_run_tickets?token=eq.${token}&used_at=is.null&expires_at=gt.${encodeURIComponent(now)}`, {
      method: "PATCH",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify({ used_at: now }),
    });
  } catch {
    return false;
  }
  if (!response?.ok || typeof response.json !== "function") return false;
  const rows = await response.json();
  return Array.isArray(rows) && rows.length === 1;
}
