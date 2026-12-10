// SPDX-License-Identifier: MIT
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync, execFileSync } from "node:child_process";

export const PORTA_VERSION = "0.5.0";
export const PORTA_RESULT_BUDGET_BYTES = Number(process.env.PORTA_RESULT_BUDGET_BYTES || 32768);

export function findNoqeriCompiler() {
  const candidates = [
    process.env.NOQERI_COMPILER,
    process.env.NOQERI,
    "/home/antigravity/EMN90909/Noqeri/build/noqeri",
    "/home/antigravity/EMN90909/Noqeri/build/release/noqeri",
    path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../Noqeri/build/noqeri"),
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  const which = spawnSync("which", ["noqeri"], { encoding: "utf8" });
  if (which.status === 0 && which.stdout.trim()) return which.stdout.trim();
  return null;
}

export function runNoqeri(args, opts = {}) {
  const bin = findNoqeriCompiler();
  if (!bin) {
    return { status: 127, stdout: "", stderr: "noqeri compiler binary not found (set NOQERI_COMPILER)", ok: false };
  }
  const res = spawnSync(bin, args, {
    encoding: "utf8",
    cwd: opts.cwd || process.cwd(),
    env: { ...process.env, ...(opts.env || {}) },
    timeout: opts.timeout || 60000,
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout || "",
    stderr: res.stderr || "",
    ok: res.status === 0,
    bin,
  };
}

export function sha256String(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

export function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

export function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function readJson(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

export function writeJson(filePath, value) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + "\n", "utf8");
}

export function appendAuditLog(repoRoot, entry) {
  const auditPath = path.join(repoRoot, ".porta", "audit.jsonl");
  ensureDir(path.dirname(auditPath));
  let commit = "";
  const git = spawnSync("git", ["-C", repoRoot, "rev-parse", "--short", "HEAD"], { encoding: "utf8" });
  if (git.status === 0) commit = git.stdout.trim();
  const full = {
    utc: new Date().toISOString(),
    porta_version: PORTA_VERSION,
    git_commit: commit || null,
    ...entry,
  };
  fs.appendFileSync(auditPath, JSON.stringify(full) + "\n", "utf8");
  return auditPath;
}

export function applyDetailBudget(payload, detail = "auto", cacheDir = null) {
  const json = JSON.stringify(payload);
  if (detail === "complete" || (detail === "auto" && Buffer.byteLength(json) <= PORTA_RESULT_BUDGET_BYTES)) {
    return payload;
  }
  const resultId = sha256String(json);
  const storeDir = cacheDir || path.join(process.env.HOME || "/tmp", ".cache", "porta", "results");
  ensureDir(storeDir);
  fs.writeFileSync(path.join(storeDir, `${resultId}.json`), json, "utf8");
  const summary = {
    ...(typeof payload === "object" && payload !== null ? {
      root: payload.root,
      language: payload.language,
      detected_languages: payload.detected_languages,
      start_here: payload.start_here,
      risks_count: Array.isArray(payload.risks) ? payload.risks.length : undefined,
      units_count: Array.isArray(payload.units) ? payload.units.length : undefined,
      units: Array.isArray(payload.units)
        ? payload.units.slice(0, 10).map((u, idx) => ({ at: `/units/${idx}`, id: u.id, path: u.path, bridge: u.bridge, exports_count: u.exports?.length ?? 0 }))
        : undefined,
    } : {}),
    delivery: {
      view: "summary",
      bytes: Buffer.byteLength(json),
      budget_bytes: PORTA_RESULT_BUDGET_BYTES,
      result_id: resultId,
      hint: `porta result ${resultId} --pointer /units`,
    },
  };
  return summary;
}

export function readStoredResult(resultId, opts = {}) {
  const storeDir = opts.cacheDir || path.join(process.env.HOME || "/tmp", ".cache", "porta", "results");
  const target = path.join(storeDir, `${resultId}.json`);
  if (!fs.existsSync(target)) throw new Error(`stored result not found: ${resultId}`);
  let current = JSON.parse(fs.readFileSync(target, "utf8"));
  if (opts.pointer) {
    const parts = opts.pointer.split("/").slice(1).map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
    for (const seg of parts) {
      if (current == null || !(seg in current)) throw new Error(`JSON pointer segment not found: ${seg}`);
      current = current[seg];
    }
  }
  if (Array.isArray(current)) {
    if (opts.match && typeof opts.match === "object") {
      current = current.filter((item) =>
        Object.entries(opts.match).every(([k, v]) => item && item[k] === v)
      );
    }
    const offset = Number(opts.offset || 0);
    const limit = Number(opts.limit || 25);
    const slice = current.slice(offset, offset + limit);
    return {
      total: current.length,
      offset,
      next_offset: offset + slice.length < current.length ? offset + slice.length : null,
      items: slice,
    };
  }
  return current;
}

export function sanitizeIdent(name) {
  return String(name).replace(/[^A-Za-z0-9_]/g, "_").replace(/^(\d)/, "_$1");
}

export function runShell(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    cwd: opts.cwd || process.cwd(),
    env: { ...process.env, ...(opts.env || {}) },
    input: opts.input,
    timeout: opts.timeout || 60000,
    maxBuffer: 32 * 1024 * 1024,
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout || "",
    stderr: res.stderr || "",
    error: res.error ? res.error.message : null,
    ok: res.status === 0 && !res.error,
  };
}
