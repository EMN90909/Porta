// SPDX-License-Identifier: MIT
import fs from "node:fs";
import path from "node:path";
import { ensureDir, readJson, writeJson, runNoqeri, runShell, sha256File, appendAuditLog, sanitizeIdent, PORTA_VERSION } from "./noqeri.mjs";
import { analyzeRepo, walkFiles } from "./languages.mjs";
import { bridgeUnit, buildUnit } from "./codegen.mjs";
import { recordUnit, edgeCaseValuesForKind, seededRng, executeTargetCases } from "./recorder.mjs";
import { diffUnit, gateUnit, benchUnit, enableUnit, disableUnit } from "./verifier.mjs";

export function profileRepo(root, cmdArgs, opts = {}) {
  const absRoot = path.resolve(root);
  const lang = opts.lang || "javascript";
  const analysis = analyzeRepo(absRoot, { lang });
  const t0 = performance.now();
  let run = { ok: false, stdout: "", stderr: "" };
  if ((cmdArgs[0] === "node" || lang === "javascript" || lang === "typescript") && cmdArgs.length >= 2) {
    const profDir = path.join(absRoot, ".porta", "cpuprof");
    ensureDir(profDir);
    run = runShell(cmdArgs[0], ["--cpu-prof", `--cpu-prof-dir=${profDir}`, ...cmdArgs.slice(1)], { cwd: absRoot });
  } else if (cmdArgs.length >= 1) {
    run = runShell(cmdArgs[0], cmdArgs.slice(1), { cwd: absRoot });
  }
  const elapsedMs = performance.now() - t0;
  const hotFunctions = [];
  for (const u of analysis.units) {
    for (const exp of u.exports) {
      hotFunctions.push({
        unit: u.id,
        file: u.path,
        fn: exp.name,
        line: exp.line,
        advice: u.supports_batch ? `port unit and bridge batch (${exp.name}:${exp.params[0]?.name || "items"})` : "port whole hot unit",
      });
    }
  }
  return {
    root: absRoot,
    elapsed_ms: Number(elapsedMs.toFixed(2)),
    workload_ok: run.ok,
    hot_functions: hotFunctions.slice(0, 20),
    recommendation: hotFunctions[0] || null,
  };
}

export function casesSummary(unitDir, opts = {}) {
  const absDir = path.resolve(unitDir);
  const casesPath = path.join(absDir, "cases.jsonl");
  if (!fs.existsSync(casesPath)) throw new Error(`cases.jsonl not found in ${absDir}`);
  const rows = fs.readFileSync(casesPath, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  const byFn = {};
  for (const r of rows) {
    const f = byFn[r.fn] || (byFn[r.fn] = { cases: 0, errors: 0, sources: {} });
    f.cases++;
    if ("error" in r) f.errors++;
    const src = r.source || "generated";
    f.sources[src] = (f.sources[src] || 0) + 1;
  }
  return { unit: path.basename(absDir), total: rows.length, functions: byFn };
}

export function mapRepo(root) {
  const absRoot = path.resolve(root);
  const nqDir = path.join(absRoot, "noqeri");
  const ported = [];
  if (fs.existsSync(nqDir)) {
    for (const name of fs.readdirSync(nqDir)) {
      const unitJson = path.join(nqDir, name, "porta-unit.json");
      if (!fs.existsSync(unitJson)) continue;
      const meta = readJson(unitJson);
      const diff = readJson(path.join(nqDir, name, "last-diff.json"));
      const fp = readJson(path.join(nqDir, name, "recorded-from.json"));
      const upstreamChanged = !!fp?.source_sha256 && fs.existsSync(meta.sourceFile) && fp.source_sha256 !== sha256File(meta.sourceFile);
      ported.push({
        name,
        source: meta.sourceRel,
        bridge: meta.bridge,
        exports: meta.exports?.map((e) => e.name) || [],
        cases: fp?.cases_count || 0,
        last_diff: diff ? `${diff.passed}/${diff.total}` : "unrun",
        changed_upstream: upstreamChanged,
      });
    }
  }
  const analysis = analyzeRepo(absRoot, {});
  const portedSources = new Set(ported.map((p) => p.source));
  const unported = analysis.units.filter((u) => !portedSources.has(u.path)).map((u) => ({ id: u.id, path: u.path, bridge: u.bridge }));
  return { root: absRoot, ported, remaining: unported };
}

export function rulesCmd(root, addRules = []) {
  const absRoot = path.resolve(root);
  const rulesFile = path.join(absRoot, "noqeri", "RULES.md");
  ensureDir(path.dirname(rulesFile));
  const existing = fs.existsSync(rulesFile) ? fs.readFileSync(rulesFile, "utf8") : "# Porta Port Rules\n";
  let next = existing;
  for (const r of addRules) {
    if (!existing.includes(r)) next += `- ${r}\n`;
  }
  if (next !== existing) fs.writeFileSync(rulesFile, next, "utf8");
  return { file: rulesFile, rules: next.split(/\r?\n/).filter((l) => l.startsWith("- ")) };
}

export function writeReport(unitDir, outDir) {
  const absDir = path.resolve(unitDir);
  const meta = readJson(path.join(absDir, "porta-unit.json"));
  const buildRes = buildUnit(absDir);
  const diffRes = diffUnit(absDir);
  const benchRes = benchUnit(absDir);
  const targetOut = path.resolve(outDir || path.join(absDir, "report"));
  ensureDir(targetOut);
  const md = [
    `# Porta Report: ${meta.name}`,
    ``,
    `- Source: \`${meta.sourceRel}\` (${meta.language})`,
    `- Parity: **${diffRes.passed}/${diffRes.total}** (${diffRes.verdict})`,
    `- Benchmark: Original ${benchRes.original_ms} ms vs Port ${benchRes.port_ms} ms (**${benchRes.speedup}x**) — verdict: \`${benchRes.verdict}\``,
    `- Native library: \`${path.basename(buildRes.built.shared)}\``,
    ``,
  ].join("\n");
  fs.writeFileSync(path.join(targetOut, "REPORT.md"), md, "utf8");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="120"><rect width="540" height="120" rx="8" fill="#111827"/><text x="20" y="34" fill="#f9fafb" font-family="monospace" font-size="16">Porta: ${meta.name} (Noqeri Native)</text><text x="20" y="64" fill="#34d399" font-family="monospace" font-size="14">Parity: ${diffRes.passed}/${diffRes.total} | Speedup: ${benchRes.speedup}x</text><text x="20" y="92" fill="#9ca3af" font-family="monospace" font-size="12">Language: ${meta.language} | Bridge: ${meta.bridge}</text></svg>\n`;
  fs.writeFileSync(path.join(targetOut, "card.svg"), svg, "utf8");
  return { report: path.join(targetOut, "REPORT.md"), card: path.join(targetOut, "card.svg"), parity: `${diffRes.passed}/${diffRes.total}`, speedup: benchRes.speedup };
}

export function appFrontDoor(root, opts = {}) {
  const absRoot = path.resolve(root);
  const appDir = path.join(absRoot, "noqeri", "app");
  ensureDir(path.join(appDir, "src"));
  fs.writeFileSync(path.join(appDir, "project.nqon"), `package {\n  name: "porta/app-front-door"\n  version: "0.1.0"\n  entry: "src/main.noqeri"\n  license: "MIT"\n}\n`, "utf8");
  fs.writeFileSync(path.join(appDir, "noqeri.lock"), `# Noqeri lockfile\nlock_version = 1\n`, "utf8");
  const mainNq = `// SPDX-License-Identifier: MIT\nprint("PORTA_APP_FRONT_DOOR_READY")\n`;
  fs.writeFileSync(path.join(appDir, "src", "main.noqeri"), mainNq, "utf8");
  const outBin = path.join(appDir, "porta-app");
  const bRes = runNoqeri(["build-exe", path.join(appDir, "src", "main.noqeri"), outBin, "-O2"]);
  if (!bRes.ok) throw new Error(`app front-door build failed: ${bRes.stderr}`);
  return { app_dir: appDir, binary: outBin, wired_units: [] };
}

export function obligationsList(root) {
  const absRoot = path.resolve(root);
  const analysis = analyzeRepo(absRoot, {});
  const items = [];
  for (const u of analysis.units) {
    for (const e of u.exports) {
      items.push({ family: "export", unit: u.id, file: u.path, line: e.line, name: e.name });
    }
    for (const r of (u.routes || [])) {
      items.push({ family: "route", unit: u.id, file: u.path, method: r.method, path: r.path });
    }
  }
  return { schema: "noqeri/porta-obligations@1", root: absRoot, count: items.length, obligations: items };
}

export function runDoctor(cwd) {
  const checks = {
    noqeri: runNoqeri(["--version"]),
    cc: runShell("cc", ["--version"]),
    node: runShell("node", ["--version"]),
    python3: runShell("python3", ["--version"]),
    go: runShell("go", ["version"]),
    ruby: runShell("ruby", ["--version"]),
    javac: runShell("javac", ["-version"]),
    dotnet: runShell("dotnet", ["--version"]),
    php: runShell("php", ["-v"]),
    rustc: runShell("rustc", ["--version"]),
  };
  const summary = {};
  for (const [k, v] of Object.entries(checks)) {
    summary[k] = v.ok ? (v.stdout || v.stderr).split("\n")[0].trim() : "missing";
  }
  const nqDoc = runNoqeri(["doctor", cwd || "."]);
  return { porta_version: PORTA_VERSION, noqeri_doctor: nqDoc.ok, toolchains: summary };
}

export function runSelfTest() {
  const tmp = fs.mkdtempSync("/tmp/porta-selftest-");
  try {
    const sampleJs = path.join(tmp, "math_mod.mjs");
    fs.writeFileSync(sampleJs, `export function add_nums(a, b) { return Number(a) + Number(b); }\n`, "utf8");
    const unitMeta = bridgeUnit({ root: tmp, unit: "math_mod.mjs", kind: "napi", name: "math-nq" });
    recordUnit(unitMeta.unitDir, { count: 10 });
    fs.writeFileSync(path.join(unitMeta.unitDir, "src", "port.noqeri"), `// SPDX-License-Identifier: MIT
module porta.math_nq

@abi("C")
export function nq_add_nums(a: i64, b: i64): i64 {
    return a + b
}

@abi("C")
export function porta_unit_version(): i64 {
    return 1
}
`, "utf8");
    runNoqeri(["format", path.join(unitMeta.unitDir, "src", "port.noqeri")], { cwd: unitMeta.unitDir });
    fs.writeFileSync(path.join(unitMeta.unitDir, "src", "port.cjs"), `exports.add_nums = (a, b) => Number(a) + Number(b);\n`, "utf8");
    const built = buildUnit(unitMeta.unitDir);
    const gatePass = gateUnit(unitMeta.unitDir, { heldOutCases: 5 });

    // Plant bug 1: wrong implementation must fail diff/gate
    fs.writeFileSync(path.join(unitMeta.unitDir, "src", "port.cjs"), `exports.add_nums = (a, b) => -999999;\n`, "utf8");
    const wrongCaught = diffUnit(unitMeta.unitDir).verdict === "fail";

    // Plant bug 2: TODO stub must fail static gate
    fs.writeFileSync(path.join(unitMeta.unitDir, "src", "port.cjs"), `exports.add_nums = (a, b) => Number(a) + Number(b);\n`, "utf8");
    fs.appendFileSync(path.join(unitMeta.unitDir, "src", "port.noqeri"), `// TODO: planted\n`, "utf8");
    const todoCaught = !gateUnit(unitMeta.unitDir, { heldOutCases: 0 }).checks.static_hygiene;

    return {
      passed: gatePass.verdict === "pass" && wrongCaught && todoCaught,
      checks: {
        clean_port_passed: gatePass.verdict === "pass",
        wrong_output_caught: wrongCaught,
        todo_stub_caught: todoCaught,
        native_bindings_compiled: Object.keys(built.built.bindings),
      },
    };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
