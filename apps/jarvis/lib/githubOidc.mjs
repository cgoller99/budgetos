import { createRemoteJWKSet, jwtVerify } from "jose";

const ISSUER = "https://token.actions.githubusercontent.com";
const DEFAULT_AUDIENCE = "https://buxme.co";
const DEFAULT_REPOSITORY = "cgoller99/budgetos";
const DEFAULT_WORKFLOW = "jarvis-autonomy-tick.yml";
let remoteJwks;

function jwks() {
  remoteJwks ??= createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`));
  return remoteJwks;
}

function bearer(request) {
  const header = request?.headers?.get?.("authorization") || request?.headers?.authorization || "";
  const match = String(header).match(/^Bearer\s+(\S+)$/i);
  return match ? match[1].trim() : "";
}

/**
 * Accept the production cron secret or a GitHub Actions OIDC token for this repository's tick workflow.
 * Pull-request tokens are rejected so a fork workflow cannot start a tick.
 */
export async function authorizeJarvisCron(request, env = process.env, options = {}) {
  const token = bearer(request);
  const secret = String(env?.CRON_SECRET ?? "").trim();
  if (secret && token === secret) return { ok: true, via: "cron-secret" };
  if (!token) return { ok: false, via: "" };
  try {
    const { payload } = await jwtVerify(token, options.jwks || jwks(), {
      issuer: ISSUER,
      audience: options.audience || env?.JARVIS_CRON_AUDIENCE || DEFAULT_AUDIENCE,
    });
    const repository = options.repository || env?.JARVIS_GITHUB_REPOSITORY || DEFAULT_REPOSITORY;
    const workflow = options.workflow || DEFAULT_WORKFLOW;
    const ref = String(payload.workflow_ref || "");
    const eventName = String(payload.event_name || "");
    if (payload.repository !== repository) return { ok: false, via: "" };
    if (!ref.includes(`/.github/workflows/${workflow}@`)) return { ok: false, via: "" };
    if (eventName !== "schedule" && eventName !== "workflow_dispatch") return { ok: false, via: "" };
    return { ok: true, via: "github-oidc" };
  } catch {
    return { ok: false, via: "" };
  }
}
