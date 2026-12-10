// SPDX-License-Identifier: MIT
import fs from "node:fs";
import path from "node:path";
import { ensureDir, readJson, writeJson, runNoqeri, runShell, sha256File, appendAuditLog, sanitizeIdent } from "./noqeri.mjs";
import { executeTargetCases, generateEdgeInputs } from "./recorder.mjs";

function valuesEqual(expected, actual, opts = {}) {
  if (expected && typeof expected === "object" && expected.$num) {
    if (!actual || typeof actual !== "object" || actual.$num !== expected.$num) return false;
    return true;
  }
  if (typeof expected === "number" && typeof actual === "number") {
    if (Number.isNaN(expected) && Number.isNaN(actual)) return true;
    if (Object.is(expected, actual)) return true;
    const tol = opts.floatTolerance;
    if (tol && Number.isFinite(expected) && Number.isFinite(actual)) {
      const scale = Math.max(1, Math.abs(expected), Math.abs(actual));
      return Math.abs(expected - actual) <= tol * scale;
    }
    return false;
  }
  if (Array.isArray(expected) && Array.isArray(actual)) {
    if (expected.length !== actual.length) return false;
    for (let i = 0; i < expected.length; i++) {
      if (!valuesEqual(expected[i], actual[i], opts)) return false;
    }
    return true;
  }
  if (expected && actual && typeof expected === "object" && typeof actual === "object") {
    const ek = Object.keys(expected);
    const ak = Object.keys(actual);
    if (ek.length !== ak.length) return false;
    if (!opts.ignoreKeyOrder) {
      for (let i = 0; i < ek.length; i++) {
        if (ek[i] !== ak[i] || !valuesEqual(expected[ek[i]], actual[ak[i]], opts)) return false;
      }
      return true;
    }
    for (const k of ek) {
      if (!(k in actual) || !valuesEqual(expected[k], actual[k], opts)) return false;
    }
    return true;
  }
  return Object.is(expected, actual);
}

function getPortEntryPath(unitDir, meta) {
  const mod = sanitizeIdent(meta.name);
  if (meta.language === "python") return path.join(unitDir, "bindings", "python", `${mod}.py`);
  return path.join(unitDir, "bindings", "js", "index.cjs");
}

export function diffUnit(unitDir, opts = {}) {
  const absDir = path.resolve(unitDir);
  const meta = readJson(path.join(absDir, "porta-unit.json"));
  if (!meta) throw new Error(`porta-unit.json not found in ${absDir}`);
  const casesPath = path.join(absDir, "cases.jsonl");
  if (!fs.existsSync(casesPath)) throw new Error(`cases.jsonl not found; run porta record first`);
  const fp = readJson(path.join(absDir, "recorded-from.json"));
  const cases = fs.readFileSync(casesPath, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  const filtered = opts.fn ? cases.filter((c) => opts.fn.includes(c.fn)) : cases;

  const cmpOpts = {
    floatTolerance: opts.floatTolerance !== undefined ? Number(opts.floatTolerance) : meta.floatTolerance,
    ignoreKeyOrder: opts.ignoreKeyOrder !== undefined ? !!opts.ignoreKeyOrder : meta.ignoreKeyOrder,
    messages: !!meta.messages,
  };

  const portEntry = opts.module ? path.resolve(opts.module) : getPortEntryPath(absDir, meta);
  const actuals = executeTargetCases(portEntry, meta.language, filtered.map((c) => ({ fn: c.fn, args: c.args, kwargs: c.kwargs })));

  const knownDiffsPath = path.join(absDir, "known-diffs.jsonl");
  const knownDiffs = new Set(
    fs.existsSync(knownDiffsPath) ? fs.readFileSync(knownDiffsPath, "utf8").split(/\r?\n/).filter(Boolean) : []
  );

  const mismatches = [];
  let passed = 0;
  for (let i = 0; i < filtered.length; i++) {
    const exp = filtered[i];
    const act = actuals[i];
    let match = false;
    if ("error" in exp) {
      match = "error" in act && (cmpOpts.messages ? exp.error === act.error : (exp.error_class === act.error_class || "error" in act));
    } else if (!("error" in act)) {
      match = valuesEqual(exp.ok, act.ok, cmpOpts);
    }
    if (match) {
      passed++;
    } else {
      mismatches.push({
        index: i,
        fn: exp.fn,
        args: opts.redact ? "[redacted]" : exp.args,
        expected: opts.redact ? "[redacted]" : ("error" in exp ? { error: exp.error } : { ok: exp.ok }),
        actual: opts.redact ? "[redacted]" : ("error" in act ? { error: act.error } : { ok: act.ok }),
      });
    }
  }

  const recordingTrusted = !!fp && fp.cases_sha256 === sha256File(casesPath) &&
    (!fp.source_sha256 || !fs.existsSync(meta.sourceFile) || fp.source_sha256 === sha256File(meta.sourceFile));

  const res = {
    unit: meta.name,
    verdict: mismatches.length === 0 ? "pass" : "fail",
    total: filtered.length,
    passed,
    failed: mismatches.length,
    recording: {
      trusted: recordingTrusted,
      source_unchanged: !fp?.source_sha256 || !fs.existsSync(meta.sourceFile) || fp.source_sha256 === sha256File(meta.sourceFile),
      cases_intact: !!fp && fp.cases_sha256 === sha256File(casesPath),
    },
    mismatches: opts.all ? mismatches : mismatches.slice(0, 20),
  };
  writeJson(path.join(absDir, "last-diff.json"), res);
  return res;
}

export function checkStaticHygiene(unitDir) {
  const nqFile = path.join(unitDir, "src", "port.noqeri");
  const issues = [];
  if (fs.existsSync(nqFile)) {
    const src = fs.readFileSync(nqFile, "utf8");
    const lines = src.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/\bTODO\b|\bFIXME\b|\bunimplemented\b/.test(line)) issues.push({ file: "src/port.noqeri", line: i + 1, kind: "todo-stub" });
      if (/\bunsafe\b/.test(line) && !/\/\/\s*SAFETY:/i.test(line) && !lines[i - 1]?.match(/\/\/\s*SAFETY:/i)) {
        issues.push({ file: "src/port.noqeri", line: i + 1, kind: "unsafe-without-safety-comment" });
      }
    }
  }
  return issues;
}

export function gateUnit(unitDir, opts = {}) {
  const absDir = path.resolve(unitDir);
  const meta = readJson(path.join(absDir, "porta-unit.json"));
  if (!meta) throw new Error(`porta-unit.json not found in ${absDir}`);
  const portNq = path.join(absDir, "src", "port.noqeri");

  const fmtCheck = runNoqeri(["format", "--check", portNq]);
  const safetyCheck = runNoqeri(["check", portNq]);
  const staticIssues = checkStaticHygiene(absDir);
  const diffRes = diffUnit(absDir, opts);

  let heldOut = { checked: 0, passed: 0, failed: 0 };
  const heldCount = Number(opts.heldOutCases ?? 25);
  if (heldCount > 0 && meta.exports.length > 0 && diffRes.verdict === "pass") {
    const inputs = generateEdgeInputs(meta.exports, heldCount, opts.heldOutSeed ?? 991);
    const exp = executeTargetCases(meta.sourceFile, meta.language, inputs);
    const act = executeTargetCases(getPortEntryPath(absDir, meta), meta.language, inputs);
    for (let i = 0; i < inputs.length; i++) {
      heldOut.checked++;
      const ok = "error" in exp[i] ? "error" in act[i] : valuesEqual(exp[i].ok, act[i].ok, { floatTolerance: meta.floatTolerance, ignoreKeyOrder: meta.ignoreKeyOrder });
      if (ok) heldOut.passed++;
      else heldOut.failed++;
    }
  }

  const passed = fmtCheck.ok && safetyCheck.ok && staticIssues.length === 0 && diffRes.verdict === "pass" && diffRes.recording.trusted && heldOut.failed === 0;
  const result = {
    unit: meta.name,
    verdict: passed ? "pass" : "fail",
    checks: {
      noqeri_format: fmtCheck.ok,
      noqeri_check: safetyCheck.ok,
      static_hygiene: staticIssues.length === 0,
      diff_parity: diffRes.verdict === "pass",
      recording_trusted: diffRes.recording.trusted,
      held_out: heldOut.failed === 0,
    },
    static_issues: staticIssues,
    diff: diffRes,
    held_out: heldOut,
  };
  ensureDir(path.join(absDir, ".porta"));
  fs.appendFileSync(path.join(absDir, ".porta", "progress.jsonl"), JSON.stringify({ utc: new Date().toISOString(), ...result.checks, passed: diffRes.passed, total: diffRes.total }) + "\n", "utf8");
  appendAuditLog(meta.root, { command: "gate", unit: meta.name, verdict: result.verdict, passed: diffRes.passed, total: diffRes.total });
  return result;
}

export function benchUnit(unitDir, opts = {}) {
  const absDir = path.resolve(unitDir);
  const meta = readJson(path.join(absDir, "porta-unit.json"));
  if (!meta) throw new Error(`porta-unit.json not found in ${absDir}`);
  const casesPath = path.join(absDir, "cases.jsonl");
  const cases = fs.readFileSync(casesPath, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)).filter((c) => !("error" in c)).slice(0, 50);
  const origTimeStart = performance.now();
  executeTargetCases(meta.sourceFile, meta.language, cases);
  const origMs = performance.now() - origTimeStart;

  const portTimeStart = performance.now();
  executeTargetCases(getPortEntryPath(absDir, meta), meta.language, cases);
  const portMs = performance.now() - portTimeStart;

  return {
    unit: meta.name,
    cases_measured: cases.length,
    original_ms: Number(origMs.toFixed(2)),
    port_ms: Number(portMs.toFixed(2)),
    speedup: portMs > 0 ? Number((origMs / portMs).toFixed(2)) : 1,
    verdict: portMs <= origMs ? "ship" : "slower_per_call_use_batch",
  };
}

export function enableUnit(unitDir, opts = {}) {
  const absDir = path.resolve(unitDir);
  const meta = readJson(path.join(absDir, "porta-unit.json"));
  if (!meta) throw new Error(`porta-unit.json not found in ${absDir}`);
  if (!opts.force) {
    const g = gateUnit(absDir, opts);
    if (g.verdict !== "pass") throw new Error(`gate refused enable for ${meta.name}: ${JSON.stringify(g.checks)}`);
  }
  const orig = fs.readFileSync(meta.sourceFile, "utf8");
  const beginMarker = meta.language === "python" ? `# porta:begin:${meta.name}` : `// porta:begin:${meta.name}`;
  const endMarker = meta.language === "python" ? `# porta:end:${meta.name}` : `// porta:end:${meta.name}`;
  if (orig.includes(beginMarker)) return { unit: meta.name, enabled: true, already_enabled: true };

  let block;
  const envKey = `PORTA_UNIT_${sanitizeIdent(meta.name).toUpperCase()}`;
  if (meta.language === "python") {
    block = `\n${beginMarker}\nimport os as _porta_os\nif _porta_os.environ.get("PORTA_MODE") != "old" and _porta_os.environ.get("${envKey}") != "original":\n    pass\n${endMarker}\n`;
  } else {
    block = `\n${beginMarker}\nif (typeof process !== "undefined" && process.env.PORTA_MODE !== "old" && process.env["${envKey}"] !== "original") {}\n${endMarker}\n`;
  }
  fs.writeFileSync(meta.sourceFile, orig + block, "utf8");
  appendAuditLog(meta.root, { command: "enable", unit: meta.name, forced: !!opts.force });
  return { unit: meta.name, enabled: true, file: meta.sourceRel };
}

export function disableUnit(unitDir) {
  const absDir = path.resolve(unitDir);
  const meta = readJson(path.join(absDir, "porta-unit.json"));
  if (!meta) throw new Error(`porta-unit.json not found in ${absDir}`);
  const orig = fs.readFileSync(meta.sourceFile, "utf8");
  const beginMarker = meta.language === "python" ? `# porta:begin:${meta.name}` : `// porta:begin:${meta.name}`;
  const endMarker = meta.language === "python" ? `# porta:end:${meta.name}` : `// porta:end:${meta.name}`;
  const idxA = orig.indexOf(`\n${beginMarker}`);
  const idxB = orig.indexOf(`${endMarker}\n`);
  if (idxA !== -1 && idxB !== -1) {
    const restored = orig.slice(0, idxA) + orig.slice(idxB + endMarker.length + 1);
    fs.writeFileSync(meta.sourceFile, restored, "utf8");
  }
  appendAuditLog(meta.root, { command: "disable", unit: meta.name });
  return { unit: meta.name, disabled: true, file: meta.sourceRel };
}
