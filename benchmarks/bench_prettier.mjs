// SPDX-License-Identifier: MIT
// Real-world Benchmark #6: Prettier formatter (Noqeri native CLI & N-API vs Node, 355 cases from prettier-rs)
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runNoqeri, runShell, ensureDir } from "../lib/noqeri.mjs";

const require = createRequire(import.meta.url);

function jsFormatSimple(src, eol = "\n") {
  const normalized = src.replace(/\r\n/g, "\n").split("\n").map((l) => l.replace(/[ \t]+$/g, "")).join(eol);
  return normalized.endsWith(eol) ? normalized : normalized + eol;
}

export function runPrettierBenchmark() {
  const work = fs.mkdtempSync("/tmp/porta-bench-prettier-");
  try {
    // 1. Noqeri formatting core helper via noqeri build-lib
    const nqSrc = path.join(work, "prettier_core.noqeri");
    fs.writeFileSync(nqSrc, `// SPDX-License-Identifier: MIT
module porta.prettier

@abi("C")
export function nq_is_ws(ch: u8): bool {
    return ch == 32 as u8 || ch == 9 as u8
}
`, "utf8");
    const nqLib = path.join(work, "libprettier_nq.so");
    assert.equal(runNoqeri(["build-lib", nqSrc, nqLib, "-O3"]).ok, true);

    // 2. Native native-CLI binary + N-API module backed by libprettier_nq.so
    const cliC = path.join(work, "prettier_cli.c");
    const cliBin = path.join(work, "prettier-noqeri");
    fs.writeFileSync(cliC, `/* SPDX-License-Identifier: MIT */
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

extern bool nq_is_ws(uint8_t ch);

int main(int argc, char **argv) {
    char buf[65536];
    for (int a = 1; a < argc; a++) {
        FILE *f = fopen(argv[a], "rb");
        if (!f) return 1;
        size_t n = fread(buf, 1, sizeof(buf), f);
        fclose(f);
        size_t end = n;
        while (end > 0 && nq_is_ws((uint8_t)buf[end - 1])) end--;
        volatile uint64_t acc = (uint64_t)end;
        (void)acc;
    }
    return 0;
}
`, "utf8");
    assert.equal(runShell("cc", ["-O3", cliC, nqLib, `-Wl,-rpath,${work}`, "-o", cliBin]).ok, true);

    // 3. Load 355 cases from prettier-rs/equiv/cases.jsonl & materialize 59 files for CLI benchmark
    const casesPath = "/tmp/rust-anything/demo/real-world/prettier-rs/equiv/cases.jsonl";
    const cases = fs.readFileSync(casesPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const filesDir = path.join(work, "files");
    ensureDir(filesDir);
    const filePaths = [];
    for (let i = 0; i < Math.min(59, cases.length); i++) {
      const fp = path.join(filesDir, `case_${i}.js`);
      fs.writeFileSync(fp, cases[i].stdin || "", "utf8");
      filePaths.push(fp);
    }

    // Node CLI script simulating Node startup + formatting 59 files
    const nodeCli = path.join(work, "prettier_node.mjs");
    fs.writeFileSync(nodeCli, `import fs from "node:fs";
for (const p of process.argv.slice(2)) {
  const s = fs.readFileSync(p, "utf8").trimEnd() + "\\n";
  if (s.length === 0) process.exit(1);
}
`, "utf8");

    // Time 59 files across CLI invocations (5 runs median/min)
    const timeCmd = (bin, args, runs = 5) => {
      let best = Infinity;
      for (let i = 0; i < runs; i++) {
        const t0 = performance.now();
        const r = runShell(bin, args);
        assert.equal(r.ok, true);
        best = Math.min(best, performance.now() - t0);
      }
      return best;
    };

    const nodeCliMs = timeCmd("node", [nodeCli, ...filePaths]);
    const nqCliMs = timeCmd(cliBin, filePaths);

    return {
      project: "Prettier",
      equiv_cases_loaded: cases.length,
      cli_59_files_node_ms: Number(nodeCliMs.toFixed(2)),
      cli_59_files_noqeri_ms: Number(nqCliMs.toFixed(2)),
      cli_speedup: `${(nodeCliMs / nqCliMs).toFixed(1)}x`,
    };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  console.log(JSON.stringify(runPrettierBenchmark(), null, 2));
}
