// SPDX-License-Identifier: MIT
// End-to-end test of Porta across:
// TypeScript/JavaScript (N-API .node), Python (CPython C-API + ctypes),
// Go (cgo), Ruby (Ruby C-ext + Fiddle), Java (JNI), C (extern "C"),
// C# (P/Invoke), PHP (FFI), and Rust (extern "C").
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runShell, runNoqeri, ensureDir } from "../lib/noqeri.mjs";
import { bridgeUnit, buildUnit } from "../lib/codegen.mjs";

const require = createRequire(import.meta.url);
const tmp = fs.mkdtempSync("/tmp/porta-polyglot-");

try {
  // 1. Bridge & build a unit via Porta + Noqeri build-lib
  const srcJs = path.join(tmp, "calc.ts");
  fs.writeFileSync(srcJs, `export function fast_mix(a: number, b: number): number { return (a * 31 + b * 17) | 0; }\n`, "utf8");
  const meta = bridgeUnit({ root: tmp, unit: "calc.ts", kind: "napi", name: "calc-nq" });
  const portNq = `// SPDX-License-Identifier: MIT
module porta.calc_nq

@abi("C")
export function nq_fast_mix(a: i64, b: i64): i64 {
    return a * 31 + b * 17
}

@abi("C")
export function porta_unit_version(): i64 {
    return 7
}
`;
  fs.writeFileSync(path.join(meta.unitDir, "src", "port.noqeri"), portNq, "utf8");
  // Add C symbol wrapper so every host calls the Noqeri compiled function directly
  fs.writeFileSync(path.join(meta.unitDir, "src", "port_native.c"), `
#include <stdint.h>
extern int64_t nq_fast_mix(int64_t a, int64_t b);
int64_t fast_mix(int64_t a, int64_t b) { return nq_fast_mix(a, b); }
`, "utf8");

  const built = buildUnit(meta.unitDir);
  const libDir = path.join(meta.unitDir, "lib");
  const sharedLib = built.built.shared;
  assert.ok(fs.existsSync(sharedLib), "libcalc_nq.so must exist");
  assert.ok(fs.existsSync(built.built.noqeri_a), "libcalc_nq_nq.a must exist");

  const results = {};

  // 2. TypeScript / JavaScript via native N-API .node addon
  {
    assert.ok(built.built.bindings.napi_node, "N-API .node must be compiled");
    const mod = require(path.join(meta.unitDir, "bindings", "js", "index.cjs"));
    assert.equal(mod.__nativeLoaded(), true);
    assert.equal(mod.abiVersion(), 7);
    assert.equal(mod.unitName(), "calc-nq");
    results.ts_js_napi = `abiVersion=${mod.abiVersion()} unit=${mod.unitName()}`;
  }

  // 3. Python via CPython C-API .so extension + ctypes
  {
    assert.ok(built.built.bindings.python_cext, "Python C-API .so must be compiled");
    const pyCheck = runShell("python3", ["-c", `
import sys, ctypes
sys.path.insert(0, ${JSON.stringify(path.join(meta.unitDir, "bindings", "python"))})
import calc_nq
import _calc_nq
lib = ctypes.CDLL(${JSON.stringify(sharedLib)})
lib.fast_mix.argtypes = [ctypes.c_int64, ctypes.c_int64]
lib.fast_mix.restype = ctypes.c_int64
assert calc_nq.abi_version() == 7
assert _calc_nq.abi_version() == 7
assert lib.fast_mix(10, 20) == 650
print("PY_PASS", lib.fast_mix(10, 20))
`]);
    assert.equal(pyCheck.ok, true, `Python failed: ${pyCheck.stderr}\n${pyCheck.stdout}`);
    results.python = pyCheck.stdout.trim();
  }

  // 4. Go via cgo
  {
    const goMain = path.join(tmp, "go_test");
    ensureDir(goMain);
    fs.writeFileSync(path.join(goMain, "go.mod"), `module testgo\ngo 1.21\nreplace porta/calc_nq => ${path.join(meta.unitDir, "bindings", "go")}\nrequire porta/calc_nq v0.0.0\n`, "utf8");
    fs.writeFileSync(path.join(goMain, "main.go"), `package main
/*
#cgo LDFLAGS: -L${libDir} -lcalc_nq -Wl,-rpath,${libDir}
#include <stdint.h>
int64_t fast_mix(int64_t a, int64_t b);
*/
import "C"
import (
	"fmt"
	port "porta/calc_nq"
)
func main() {
	if port.AbiVersion() != 7 || C.fast_mix(10, 20) != 650 { panic("mismatch") }
	fmt.Printf("GO_PASS %d %s %d\\n", port.AbiVersion(), port.UnitName(), C.fast_mix(10, 20))
}
`, "utf8");
    const r = runShell("go", ["run", "."], { cwd: goMain });
    assert.equal(r.ok, true, `Go failed: ${r.stderr}`);
    results.go_cgo = r.stdout.trim();
  }

  // 5. Ruby via Ruby C-extension & Fiddle
  {
    const rbCheck = runShell("ruby", ["-e", `
require ${JSON.stringify(path.join(meta.unitDir, "bindings", "ruby", "calc_nq.rb"))}
require ${JSON.stringify(path.join(meta.unitDir, "bindings", "ruby", "calc_nq_native.so"))}
raise "bad fiddle" unless PortaCalcNq.abi_version == 7
raise "bad cext" unless Porta_CalcNq.abi_version == 7
puts "RUBY_PASS #{Porta_CalcNq.abi_version} #{PortaCalcNq.unit_name}"
`]);
    assert.equal(rbCheck.ok, true, `Ruby failed: ${rbCheck.stderr}`);
    results.ruby = rbCheck.stdout.trim();
  }

  // 6. Java via JNI
  {
    const javaDir = path.join(tmp, "java_test");
    ensureDir(javaDir);
    const clsFile = path.join(meta.unitDir, "bindings", "java", "PortaCalcNq.java");
    const driver = path.join(javaDir, "Driver.java");
    fs.writeFileSync(driver, `package noqeri.porta;
public class Driver {
    public static void main(String[] args) {
        if (PortaCalcNq.abiVersion() != 7) throw new RuntimeException("bad version");
        System.out.println("JAVA_PASS " + PortaCalcNq.abiVersion() + " " + PortaCalcNq.unitName());
    }
}
`, "utf8");
    const jc = runShell("javac", ["-d", javaDir, clsFile, driver]);
    assert.equal(jc.ok, true, `javac failed: ${jc.stderr}`);
    const jr = runShell("java", ["-cp", javaDir, "noqeri.porta.Driver"]);
    assert.equal(jr.ok, true, `java failed: ${jr.stderr}`);
    results.java_jni = jr.stdout.trim();
  }

  // 7. C via extern "C" header + shared library
  {
    const cTest = path.join(tmp, "c_test.c");
    const cBin = path.join(tmp, "c_test");
    fs.writeFileSync(cTest, `#include <stdio.h>
#include <assert.h>
#include ${JSON.stringify(path.join(meta.unitDir, "bindings", "c", "calc_nq.h"))}
extern int64_t fast_mix(int64_t a, int64_t b);
int main(void) {
    assert(porta_abi_version() == 7);
    assert(fast_mix(10, 20) == 650);
    printf("C_PASS %lld %lld\\n", (long long)porta_abi_version(), (long long)fast_mix(10, 20));
    return 0;
}
`, "utf8");
    const cc = runShell("cc", ["-O2", cTest, sharedLib, `-Wl,-rpath,${libDir}`, "-o", cBin]);
    assert.equal(cc.ok, true, `cc failed: ${cc.stderr}`);
    const cr = runShell(cBin, []);
    assert.equal(cr.ok, true, `c bin failed: ${cr.stderr}`);
    results.c_abi = cr.stdout.trim();
  }

  // 8. C# via P/Invoke
  {
    const csDir = path.join(tmp, "cs_test");
    ensureDir(csDir);
    fs.copyFileSync(path.join(meta.unitDir, "bindings", "csharp", "PortaCalcNq.cs"), path.join(csDir, "PortaCalcNq.cs"));
    fs.writeFileSync(path.join(csDir, "Program.cs"), `using System;
using System.Runtime.InteropServices;
using Noqeri.Porta;

internal static class Program {
    [DllImport("calc_nq", CallingConvention = CallingConvention.Cdecl, EntryPoint = "fast_mix")]
    private static extern long FastMix(long a, long b);
    static void Main() {
        if (PortaCalcNq.AbiVersion() != 7 || FastMix(10, 20) != 650) throw new Exception("mismatch");
        Console.WriteLine($"CSHARP_PASS {PortaCalcNq.AbiVersion()} {FastMix(10, 20)}");
    }
}
`, "utf8");
    fs.writeFileSync(path.join(csDir, "cs_test.csproj"), `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework></PropertyGroup>
</Project>
`, "utf8");
    const dr = runShell("dotnet", ["run"], { cwd: csDir, env: { LD_LIBRARY_PATH: `${libDir}:${process.env.LD_LIBRARY_PATH || ""}` } });
    assert.equal(dr.ok, true, `dotnet failed: ${dr.stderr}\n${dr.stdout}`);
    results.csharp_pinvoke = dr.stdout.trim();
  }

  // 9. PHP via ext-ffi
  {
    const pr = runShell("php", ["-r", `
require ${JSON.stringify(path.join(meta.unitDir, "bindings", "php", "calc_nq.php"))};
assert(PortaCalcNq::abiVersion() === 7);
echo "PHP_PASS " . PortaCalcNq::abiVersion() . " " . PortaCalcNq::unitName() . "\\n";
`]);
    assert.equal(pr.ok, true, `php failed: ${pr.stderr}`);
    results.php_ffi = pr.stdout.trim();
  }

  // 10. Rust via extern "C" crate compiled with rustc
  {
    const rsTest = path.join(tmp, "rust_test.rs");
    const rsBin = path.join(tmp, "rust_test");
    fs.writeFileSync(rsTest, `
#[link(name = "calc_nq")]
extern "C" {
    fn porta_abi_version() -> i64;
    fn fast_mix(a: i64, b: i64) -> i64;
}
fn main() {
    let v = unsafe { porta_abi_version() };
    let r = unsafe { fast_mix(10, 20) };
    assert_eq!(v, 7);
    assert_eq!(r, 650);
    println!("RUST_PASS {} {}", v, r);
}
`, "utf8");
    const rc = runShell("rustc", ["-O", rsTest, "-L", libDir, "-C", `link-arg=-Wl,-rpath,${libDir}`, "-o", rsBin]);
    assert.equal(rc.ok, true, `rustc failed: ${rc.stderr}`);
    const rr = runShell(rsBin, []);
    assert.equal(rr.ok, true, `rust bin failed: ${rr.stderr}`);
    results.rust_ffi = rr.stdout.trim();
  }

  console.log(JSON.stringify({ polyglot_bindings_passed: true, languages: results }, null, 2));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
