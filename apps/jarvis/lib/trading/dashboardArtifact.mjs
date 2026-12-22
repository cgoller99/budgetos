import { readFileSync, statSync } from "node:fs";

export class DashboardArtifactError extends Error {
  constructor(url, cause) {
    const kind = cause instanceof SyntaxError ? "invalid_json" :
      ["ENOENT", "ENOTDIR"].includes(cause.code) ? "missing" : "unreadable";
    const asset = url.pathname.split("/").at(-1);
    super("A packaged trading dashboard artifact is unavailable.", { cause });
    this.asset = asset;
    this.kind = kind;
  }
}

export function dashboardArtifactStamp(url) {
  try { return statSync(url).mtimeMs; }
  catch (cause) { throw new DashboardArtifactError(url, cause); }
}

export function readDashboardArtifact(url) {
  try { return JSON.parse(readFileSync(url, "utf8")); }
  catch (cause) { throw new DashboardArtifactError(url, cause); }
}
