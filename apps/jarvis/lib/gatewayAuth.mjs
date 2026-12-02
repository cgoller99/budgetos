/** Headers the AI Gateway expects. An OIDC bearer without the auth-method header is treated as an API key. */

export function gatewayHeaders(credential) {
  const token = String(credential?.token ?? "").trim();
  if (!token) return null;
  const source = credential.source === "oidc" ? "oidc" : "api-key";
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "ai-gateway-auth-method": source,
    "ai-gateway-protocol-version": "0.0.1",
  };
}
