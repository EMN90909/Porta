#!/usr/bin/env node
// SPDX-License-Identifier: MIT
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { PORTA_VERSION, applyDetailBudget, readStoredResult, readJson } from "../lib/noqeri.mjs";
import { analyzeRepo } from "../lib/languages.mjs";
import { bridgeUnit, buildUnit, writeBindingFiles } from "../lib/codegen.mjs";
import { recordUnit, generateEdgeInputs, executeTargetCases } from "../lib/recorder.mjs";
import { diffUnit, gateUnit, benchUnit, enableUnit, disableUnit } from "../lib/verifier.mjs";
import { profileRepo, casesSummary, mapRepo, rulesCmd, writeReport, appFrontDoor, obligationsList, runDoctor, runSelfTest } from "../lib/app.mjs";

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      flags._rest = argv.slice(i + 1);
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq !== -1) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith("-")) {
          if (key in flags) {
            flags[key] = Array.isArray(flags[key]) ? [...flags[key], next] : [flags[key], next];
          } else {
            flags[key] = next;
          }
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(a);
    }
  }
  return { positionals, flags };
}

function asArray(v) {
  if (v === undefined || v === true) return [];
  return Array.isArray(v) ? v : String(v).split(",").map((s) => s.trim()).filter(Boolean);
}

function runMcpServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  const tools = [
    { name: "analyze", description: "Plan porting a repository to Noqeri + polyglot native bindings." },
    { name: "profile", description: "Profile a workload and recommend hot functions and batch classes." },
    { name: "bridge", description: "Scaffold a Noqeri port unit and bindings for TS/JS, Python, Go, Ruby, Java, C, C#, PHP, Rust." },
    { name: "refresh", description: "Regenerate language wrappers for a bridged unit." },
    { name: "record", description: "Record original edge-case inputs and outputs into cases.jsonl." },
    { name: "build", description: "Build Noqeri native library and host extension binaries." },
    { name: "diff", description: "Diff the built port against recorded cases.jsonl." },
    { name: "gate", description: "Run format, check, static hygiene, build, diff, and held-out checks." },
    { name: "bench", description: "Benchmark original vs Noqeri port." },
    { name: "enable", description: "Switch an original unit over to the Noqeri port with kill switch." },
    { name: "disable", description: "Restore the original unit cleanly." },
    { name: "selftest", description: "Verify differential checks catch planted bugs." },
  ];
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let req;
    try { req = JSON.parse(line); } catch { return; }
    const reply = (result, error) => {
      process.stdout.write(JSON.stringify(error ? { jsonrpc: "2.0", id: req.id, error } : { jsonrpc: "2.0", id: req.id, result }) + "\n");
    };
    if (req.method === "initialize") return reply({ protocolVersion: "2024-11-05", serverInfo: { name: "noqeri-porta", version: PORTA_VERSION }, capabilities: { tools: {} } });
    if (req.method === "tools/list") return reply({ tools });
    if (req.method === "tools/call") {
      try {
        const { name, arguments: a = {} } = req.params || {};
        let out;
        if (name === "analyze") out = analyzeRepo(a.root, { lang: a.lang, wholeApp: a.whole_app });
        else if (name === "bridge") out = bridgeUnit({ root: a.root, unit: a.unit, kind: a.kind, name: a.name, out: a.out });
        else if (name === "build") out = buildUnit(a.unit_dir || a.crate || ".");
        else if (name === "record") out = recordUnit(a.unit_dir || a.crate || ".", a);
        else if (name === "diff") out = diffUnit(a.unit_dir || a.crate || ".", a);
        else if (name === "gate") out = gateUnit(a.unit_dir || a.crate || ".", a);
        else if (name === "bench") out = benchUnit(a.unit_dir || a.crate || ".", a);
        else if (name === "enable") out = enableUnit(a.unit_dir || a.crate || ".", a);
        else if (name === "disable") out = disableUnit(a.unit_dir || a.crate || ".");
        else if (name === "selftest") out = runSelfTest();
        else return reply(null, { code: -32601, message: `Unknown tool: ${name}` });
        return reply({ content: [{ type: "text", text: JSON.stringify(out, null, 2) }], isError: out?.verdict === "fail" });
      } catch (e) {
        return reply({ content: [{ type: "text", text: String(e.message || e) }], isError: true });
      }
    }
    reply(null, { code: -32601, message: `Unsupported method: ${req.method}` });
  });
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
    console.log(`porta ${PORTA_VERSION} — Noqeri gradual polyglot migration toolkit (rust-anything parity)
Usage:
  porta analyze <root> [--lang ...] [--whole-app] [--detail auto|summary|complete]
  porta profile <root> -- <cmd...>
  porta bridge <root> --unit <id|file> [--kind napi|wasm|c-abi] [--out <dir>] [--name <name>] [--batch fn:param]
  porta refresh <unitDir>
  porta build <unitDir>
  porta record <unitDir> [--count 200] [--inputs file.jsonl] [--pin-clock] [--float-tolerance N] [--ignore-key-order]
  porta diff <unitDir> [--redact] [--all]
  porta gate <unitDir> [--held-out-cases 25]
  porta bench <unitDir>
  porta fuzz <unitDir> [--cases 100] [--seed N] [--keep]
  porta enable <unitDir> [--force]
  porta disable <unitDir>
  porta go <root> -- <cmd...>
  porta app <front-door|obligations|replay> <root>
  porta cases <unitDir>
  porta map <root>
  porta rules <root> [--add "..."]
  porta report <unitDir> [--out dir]
  porta obligations <root>
  porta doctor [root]
  porta selftest
  porta result <id> [--pointer /units]
  porta mcp`);
    return;
  }

  const cmd = args[0];
  const { positionals, flags } = parseArgs(args.slice(1));
  let out;
  if (cmd === "mcp") { runMcpServer(); return; }
  if (cmd === "--version" || cmd === "version") { out = { porta_version: PORTA_VERSION }; }
  else if (cmd === "analyze") {
    const raw = analyzeRepo(positionals[0] || flags.root || ".", { lang: flags.lang, wholeApp: !!flags["whole-app"] });
    out = applyDetailBudget(raw, flags.detail || "auto");
  } else if (cmd === "profile") {
    out = profileRepo(positionals[0] || flags.root || ".", flags._rest || positionals.slice(1), { lang: flags.lang });
  } else if (cmd === "bridge") {
    out = bridgeUnit({
      root: positionals[0] || flags.root || ".",
      unit: flags.unit || positionals[1],
      lang: flags.lang,
      kind: flags.kind,
      out: flags.out,
      name: flags.name,
      batch: asArray(flags.batch),
      keep: asArray(flags.keep),
      endState: flags["end-state"],
      allocator: flags.allocator,
    });
  } else if (cmd === "refresh") {
    const udir = path.resolve(positionals[0] || flags.crate || ".");
    const meta = readJson(path.join(udir, "porta-unit.json"));
    if (!meta) throw new Error(`porta-unit.json not found in ${udir}`);
    writeBindingFiles(meta);
    out = { refreshed: meta.name, unitDir: udir };
  } else if (cmd === "build") {
    out = buildUnit(positionals[0] || ".");
  } else if (cmd === "record") {
    out = recordUnit(positionals[0] || ".", {
      count: flags.count,
      inputs: flags.inputs,
      module: flags.module,
      floatTolerance: flags["float-tolerance"],
      ignoreKeyOrder: flags["ignore-key-order"],
      messages: flags.messages,
      pinClock: flags["pin-clock"],
    });
  } else if (cmd === "diff") {
    out = diffUnit(positionals[0] || ".", {
      fn: flags.fn ? asArray(flags.fn) : undefined,
      module: flags.module,
      floatTolerance: flags["float-tolerance"],
      ignoreKeyOrder: flags["ignore-key-order"],
      redact: !!flags.redact,
      all: !!flags.all,
    });
  } else if (cmd === "gate") {
    out = gateUnit(positionals[0] || ".", { heldOutCases: flags["held-out-cases"], heldOutSeed: flags["held-out-seed"] });
  } else if (cmd === "bench") {
    out = benchUnit(positionals[0] || ".", {});
  } else if (cmd === "enable") {
    out = enableUnit(positionals[0] || ".", { force: !!flags.force });
  } else if (cmd === "disable") {
    out = disableUnit(positionals[0] || ".");
  } else if (cmd === "fuzz") {
    const udir = path.resolve(positionals[0] || ".");
    const meta = readJson(path.join(udir, "porta-unit.json"));
    const cases = generateEdgeInputs(meta.exports, Number(flags.cases || 50), Number(flags.seed || 777));
    const exp = executeTargetCases(meta.sourceFile, meta.language, cases);
    const modEntry = meta.language === "python" ? path.join(udir, "bindings", "python", `${meta.name.replace(/-/g, "_")}.py`) : path.join(udir, "bindings", "js", "index.cjs");
    const act = executeTargetCases(modEntry, meta.language, cases);
    let mismatches = 0;
    for (let i = 0; i < cases.length; i++) if (JSON.stringify(exp[i].ok) !== JSON.stringify(act[i].ok)) mismatches++;
    out = { unit: meta.name, seed: Number(flags.seed || 777), checked: cases.length, mismatches };
  } else if (cmd === "go") {
    const root = positionals[0] || ".";
    const prof = profileRepo(root, flags._rest || positionals.slice(1), { lang: flags.lang });
    const top = prof.recommendation;
    if (!top) throw new Error("No portable hot function found");
    const meta = bridgeUnit({ root, unit: top.file, lang: flags.lang });
    const rec = recordUnit(meta.unitDir, { count: Number(flags.count || 50) });
    out = { stage: "waiting_for_port", pick: top, unitDir: meta.unitDir, recorded: rec.recorded, next: `Implement ${path.join(meta.unitDir, "src", "port.noqeri")} and run porta build && porta gate` };
  } else if (cmd === "app") {
    const sub = positionals[0];
    const root = positionals[1] || ".";
    if (sub === "front-door") out = appFrontDoor(root, { target: flags.target, port: flags.port, lang: flags.lang });
    else if (sub === "obligations") out = obligationsList(root);
    else throw new Error(`Unknown app subcommand: ${sub}`);
  } else if (cmd === "cases") { out = casesSummary(positionals[0] || "."); }
  else if (cmd === "map") { out = mapRepo(positionals[0] || "."); }
  else if (cmd === "rules") { out = rulesCmd(positionals[0] || ".", asArray(flags.add)); }
  else if (cmd === "report") { out = writeReport(positionals[0] || ".", flags.out); }
  else if (cmd === "obligations") { out = obligationsList(positionals[0] || "."); }
  else if (cmd === "doctor") { out = runDoctor(positionals[0] || "."); }
  else if (cmd === "selftest") { out = runSelfTest(); }
  else if (cmd === "result") { out = readStoredResult(positionals[0], { pointer: flags.pointer, offset: flags.offset, limit: flags.limit }); }
  else throw new Error(`Unknown command: ${cmd}`);

  console.log(JSON.stringify(out, null, 2));
  if (out?.verdict === "fail" || out?.passed === false) process.exitCode = 1;
}

try {
  main();
} catch (err) {
  console.error(JSON.stringify({ error: err?.message || String(err) }));
  process.exit(1);
}
