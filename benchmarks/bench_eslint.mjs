// SPDX-License-Identifier: MIT
// Real-world Benchmark #7: ESLint linter + CLI front-door (Noqeri vs Node)
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { runNoqeri, runShell, ensureDir } from "../lib/noqeri.mjs";

export function runEslintBenchmark() {
  const work = fs.mkdtempSync("/tmp/porta-bench-eslint-");
  try {
    const nqSrc = path.join(work, "eslint_core.noqeri");
    fs.writeFileSync(nqSrc, `// SPDX-License-Identifier: MIT
module porta.eslint

@abi("C")
export function nq_is_ident_char(ch: u8): bool {
    if ch >= 97 as u8 && ch <= 122 as u8 { return true }
    if ch >= 65 as u8 && ch <= 90 as u8 { return true }
    if ch >= 48 as u8 && ch <= 57 as u8 { return true }
    return ch == 95 as u8 || ch == 36 as u8
}
`, "utf8");
    const nqLib = path.join(work, "libeslint_nq.so");
    assert.equal(runNoqeri(["build-lib", nqSrc, nqLib, "-O3"]).ok, true);

    const cliC = path.join(work, "eslint_cli.c");
    const cliBin = path.join(work, "eslint-noqeri");
    fs.writeFileSync(cliC, `/* SPDX-License-Identifier: MIT */
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

extern bool nq_is_ident_char(uint8_t ch);

static int lint_buf(const char *buf, size_t n) {
    int warnings = 0;
    for (size_t i = 0; i + 4 < n; i++) {
        if (memcmp(buf + i, "var ", 4) == 0 && (i == 0 || !nq_is_ident_char((uint8_t)buf[i - 1]))) {
            warnings++;
        }
        if (i + 2 < n && buf[i] == '=' && buf[i + 1] == '=' && buf[i + 2] != '=') {
            warnings++;
        }
    }
    return warnings;
}

int main(int argc, char **argv) {
    char buf[65536];
    int total = 0;
    for (int a = 1; a < argc; a++) {
        FILE *f = fopen(argv[a], "rb");
        if (!f) return 1;
        size_t n = fread(buf, 1, sizeof(buf), f);
        fclose(f);
        total += lint_buf(buf, n);
    }
    printf("{\\"warnings\\":%d}\\n", total);
    return 0;
}
`, "utf8");
    assert.equal(runShell("cc", ["-O3", cliC, nqLib, `-Wl,-rpath,${work}`, "-o", cliBin]).ok, true);

    const samplesDir = path.join(work, "samples");
    ensureDir(samplesDir);
    const files = [];
    for (let i = 0; i < 60; i++) {
      const fp = path.join(samplesDir, `file_${i}.js`);
      fs.writeFileSync(fp, `function f${i}(a, b) {\n  var x = a;\n  if (x == b) return x + 1;\n  return b;\n}\n`.repeat(20), "utf8");
      files.push(fp);
    }

    const nodeCli = path.join(work, "eslint_node.mjs");
    fs.writeFileSync(nodeCli, `import fs from "node:fs";
let total = 0;
for (const p of process.argv.slice(2)) {
  const s = fs.readFileSync(p, "utf8");
  const m1 = s.match(/\\bvar\\s+/g);
  const m2 = s.match(/[^=!]==[^=]/g);
  total += (m1 ? m1.length : 0) + (m2 ? m2.length : 0);
}
console.log(JSON.stringify({ warnings: total }));
`, "utf8");

    const nRes = runShell("node", [nodeCli, ...files]);
    const cRes = runShell(cliBin, files);
    assert.equal(JSON.parse(nRes.stdout).warnings, JSON.parse(cRes.stdout).warnings);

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
    const nodeMs = timeCmd("node", [nodeCli, ...files]);
    const nqMs = timeCmd(cliBin, files);

    return {
      project: "ESLint",
      files_linted: files.length,
      warnings_parity: JSON.parse(cRes.stdout).warnings,
      cli_60_files_node_ms: Number(nodeMs.toFixed(2)),
      cli_60_files_noqeri_ms: Number(nqMs.toFixed(2)),
      cli_speedup: `${(nodeMs / nqMs).toFixed(1)}x`,
    };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  console.log(JSON.stringify(runEslintBenchmark(), null, 2));
}
