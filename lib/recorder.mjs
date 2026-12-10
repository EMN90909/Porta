// SPDX-License-Identifier: MIT
import fs from "node:fs";
import path from "node:path";
import { ensureDir, readJson, writeJson, runShell, sha256File } from "./noqeri.mjs";

export function seededRng(seed = 1337) {
  let s = BigInt(seed) & ((1n << 64n) - 1n);
  return () => {
    s ^= s >> 12n;
    s ^= (s << 25n) & ((1n << 64n) - 1n);
    s ^= s >> 27n;
    const out = (s * 0x2545F4914F6CDD1Dn) & ((1n << 64n) - 1n);
    return Number(out >> 11n) / 9007199254740992;
  };
}

export function edgeCaseValuesForKind(kind, rng) {
  const ints = [0, 1, -1, 2, -2, 7, 42, -42, 255, 256, 1024, -1024, 65535, 2147483647, -2147483648, Math.floor((rng() - 0.5) * 10000)];
  const floats = [0, -0, 1.0, -1.0, 0.5, 0.1 + 0.2, 1e-9, -1e-9, 1234567.89, NaN, Infinity, -Infinity, (rng() - 0.5) * 1000];
  const strings = ["", " ", "0", "42", "abc", "hello world", "ünïcödé", "Istanbul İstanbul", "😀🚀", "line1\nline2", "a'b\"c\\d", "100ms", "1.5 hrs", "  --flag  "];
  if (kind === "int" || kind === "uint") {
    const v = ints[Math.floor(rng() * ints.length)];
    return kind === "uint" ? Math.abs(v) : v;
  }
  if (kind === "float") {
    const v = floats[Math.floor(rng() * floats.length)];
    if (Number.isNaN(v)) return { $num: "NaN" };
    if (v === Infinity) return { $num: "Infinity" };
    if (v === -Infinity) return { $num: "-Infinity" };
    if (Object.is(v, -0)) return { $num: "-0" };
    return v;
  }
  if (kind === "bool") return rng() < 0.5;
  if (kind === "string") return strings[Math.floor(rng() * strings.length)];
  if (kind === "array") return [1, 2, "three", strings[Math.floor(rng() * strings.length)]];
  if (kind === "object") return { long: rng() < 0.5, threshold: 0.3, a: 1, b: "x" };
  const pool = [...ints.slice(0, 6), ...strings.slice(0, 8), true, false, null];
  return pool[Math.floor(rng() * pool.length)];
}

export function generateEdgeInputs(exportsList, count = 200, seed = 42) {
  const rng = seededRng(seed);
  const cases = [];
  for (const exp of exportsList) {
    for (let i = 0; i < count; i++) {
      const args = (exp.params || []).map((p) => edgeCaseValuesForKind(p.kind, rng));
      cases.push({ fn: exp.name, args, source: "generated" });
    }
  }
  return cases;
}

export function encodeSpecialValue(v) {
  if (typeof v === "number") {
    if (Number.isNaN(v)) return { $num: "NaN" };
    if (v === Infinity) return { $num: "Infinity" };
    if (v === -Infinity) return { $num: "-Infinity" };
    if (Object.is(v, -0)) return { $num: "-0" };
  }
  if (Array.isArray(v)) return v.map(encodeSpecialValue);
  if (v && typeof v === "object") {
    if (v.$num || v.$date || v.$bigint) return v;
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = encodeSpecialValue(val);
    return out;
  }
  return v;
}

export function decodeSpecialValue(v) {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    if (v.$num === "NaN") return NaN;
    if (v.$num === "Infinity") return Infinity;
    if (v.$num === "-Infinity") return -Infinity;
    if (v.$num === "-0") return -0;
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = decodeSpecialValue(val);
    return out;
  }
  if (Array.isArray(v)) return v.map(decodeSpecialValue);
  return v;
}

function runBatchInNode(sourceFile, inputs) {
  const helper = `
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const modPath = process.argv[2];
const dec = (v) => {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    if (v.$num === "NaN") return NaN;
    if (v.$num === "Infinity") return Infinity;
    if (v.$num === "-Infinity") return -Infinity;
    if (v.$num === "-0") return -0;
    const o = {}; for (const [k, val] of Object.entries(v)) o[k] = dec(val); return o;
  }
  if (Array.isArray(v)) return v.map(dec);
  return v;
};
const enc = (v) => {
  if (typeof v === "number") {
    if (Number.isNaN(v)) return { $num: "NaN" };
    if (v === Infinity) return { $num: "Infinity" };
    if (v === -Infinity) return { $num: "-Infinity" };
    if (Object.is(v, -0)) return { $num: "-0" };
  }
  if (Array.isArray(v)) return v.map(enc);
  if (v && typeof v === "object") {
    const o = {}; for (const [k, val] of Object.entries(v)) o[k] = enc(val); return o;
  }
  return v;
};
let mod;
try {
  mod = await import(pathToFileURL(modPath).href);
} catch {
  mod = createRequire(import.meta.url)(modPath);
}
const fs = await import("node:fs");
const lines = fs.readFileSync(0, "utf8").split("\\n").filter(Boolean);
for (const l of lines) {
  const c = JSON.parse(l);
  try {
    const fn = (typeof mod === "function" && (!c.fn || c.fn === mod.name || c.fn === "default"))
      ? mod
      : (typeof mod?.default === "function" && (!c.fn || c.fn === mod.default.name || c.fn === "default"))
        ? mod.default
        : (mod[c.fn] || mod.default?.[c.fn]);
    if (typeof fn !== "function") throw new Error("Missing function: " + c.fn);
    const res = await fn(...(c.args || []).map(dec));
    process.stdout.write(JSON.stringify({ ...c, ok: enc(res) }) + "\\n");
  } catch (e) {
    process.stdout.write(JSON.stringify({ ...c, error: e?.message || String(e), error_class: e?.name || "Error" }) + "\\n");
  }
}
`;
  const tmpJs = path.join("/tmp", `porta-node-runner-${process.pid}.mjs`);
  fs.writeFileSync(tmpJs, helper, "utf8");
  try {
    const r = runShell("node", [tmpJs, sourceFile], { input: inputs.map((c) => JSON.stringify(c)).join("\n") + "\n" });
    if (!r.ok && !r.stdout) throw new Error(`node recorder failed: ${r.stderr}`);
    return r.stdout.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } finally {
    fs.rmSync(tmpJs, { force: true });
  }
}

function runBatchInPython(sourceFile, inputs) {
  const helper = `
import importlib.util, json, math, sys
spec = importlib.util.spec_from_file_location("porta_target", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
def enc(v):
    if isinstance(v, float):
        if math.isnan(v): return {"$num": "NaN"}
        if math.isinf(v): return {"$num": "Infinity" if v > 0 else "-Infinity"}
        if math.copysign(1.0, v) < 0 and v == 0.0: return {"$num": "-0"}
    if isinstance(v, list): return [enc(x) for x in v]
    if isinstance(v, tuple): return [enc(x) for x in v]
    if isinstance(v, dict): return {k: enc(val) for k, val in v.items()}
    return v
def dec(v):
    if isinstance(v, dict) and "$num" in v:
        return {"NaN": float("nan"), "Infinity": float("inf"), "-Infinity": float("-inf"), "-0": -0.0}[v["$num"]]
    if isinstance(v, dict): return {k: dec(val) for k, val in v.items()}
    if isinstance(v, list): return [dec(x) for x in v]
    return v
for line in sys.stdin:
    if not line.strip(): continue
    c = json.loads(line)
    try:
        fn = getattr(mod, c["fn"])
        args = [dec(a) for a in c.get("args", [])]
        kwargs = {k: dec(v) for k, v in c.get("kwargs", {}).items()}
        res = fn(*args, **kwargs)
        print(json.dumps({**c, "ok": enc(res)}))
    except Exception as e:
        print(json.dumps({**c, "error": str(e), "error_class": type(e).__name__}))
`;
  const tmpPy = path.join("/tmp", `porta-py-runner-${process.pid}.py`);
  fs.writeFileSync(tmpPy, helper, "utf8");
  try {
    const r = runShell("python3", [tmpPy, sourceFile], { input: inputs.map((c) => JSON.stringify(c)).join("\n") + "\n" });
    if (!r.ok && !r.stdout) throw new Error(`python recorder failed: ${r.stderr}`);
    return r.stdout.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } finally {
    fs.rmSync(tmpPy, { force: true });
  }
}

export function executeTargetCases(sourceFile, lang, inputs) {
  if (lang === "python") return runBatchInPython(sourceFile, inputs);
  return runBatchInNode(sourceFile, inputs);
}

export function recordUnit(unitDir, opts = {}) {
  const absDir = path.resolve(unitDir);
  const meta = readJson(path.join(absDir, "porta-unit.json"));
  if (!meta) throw new Error(`porta-unit.json not found in ${absDir}`);
  if (opts.floatTolerance !== undefined) meta.floatTolerance = Number(opts.floatTolerance) || null;
  if (opts.ignoreKeyOrder !== undefined) meta.ignoreKeyOrder = !!opts.ignoreKeyOrder;
  if (opts.messages !== undefined) meta.messages = !!opts.messages;
  if (opts.pinClock !== undefined) meta.pinClock = !!opts.pinClock;
  writeJson(path.join(absDir, "porta-unit.json"), meta);

  let inputs = generateEdgeInputs(meta.exports, Number(opts.count ?? 200), 42);
  if (opts.inputs && fs.existsSync(opts.inputs)) {
    const extra = fs.readFileSync(opts.inputs, "utf8").split(/\r?\n/).filter(Boolean).map((l) => ({ ...JSON.parse(l), source: "inputs" }));
    inputs = [...extra, ...inputs];
  }

  const modTarget = opts.module ? path.resolve(opts.module) : meta.sourceFile;
  const recorded = executeTargetCases(modTarget, meta.language, inputs);
  const casesPath = path.join(absDir, "cases.jsonl");
  fs.writeFileSync(casesPath, recorded.map((c) => JSON.stringify(c)).join("\n") + "\n", "utf8");

  const srcHash = fs.existsSync(meta.sourceFile) ? sha256File(meta.sourceFile) : null;
  const fingerprint = {
    schema: "noqeri/recorded-from@1",
    recorded_at: new Date().toISOString(),
    source: meta.sourceRel,
    source_sha256: srcHash,
    cases_sha256: sha256File(casesPath),
    cases_count: recorded.length,
    pinned_clock: meta.pinClock ? 1700000000000 : null,
  };
  writeJson(path.join(absDir, "recorded-from.json"), fingerprint);
  return {
    unit: meta.name,
    recorded: recorded.length,
    ok_count: recorded.filter((c) => !("error" in c)).length,
    error_count: recorded.filter((c) => "error" in c).length,
    fingerprint: fingerprint.cases_sha256,
  };
}
