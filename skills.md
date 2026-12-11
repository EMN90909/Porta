# Porta Skills for AI Agents (Noqeri — MIT License)

Use this guide when converting **any** codebase (`TypeScript`, `JavaScript`, `React`, `Express`, `Python`, `C`, `Go`, `Ruby`, `Java`, `Kotlin`, `C#`, `PHP`, `PowerShell`, `Swift`, `Rust`, `Zig`) into native **Noqeri** libraries, binaries, and polyglot bindings via `porta`.

Preserve exact observable behavior first (`record` -> `diff` -> `gate`), then benchmark (`bench`) and cut over (`enable` / `app front-door` / `app lift`).

## Quick Agent Loop (`porta` CLI or `porta mcp`)

1. **Inventory repository**:
   ```sh
   node bin/porta.mjs analyze <repo-root> [--whole-app] [--detail complete]
   ```
   Discovers source language, units (ESM + CommonJS + typed/untyped functions + classes), risks, and recommended migration order.

2. **Profile workload & hot functions**:
   ```sh
   node bin/porta.mjs profile <repo-root> -- node <workload.js>
   ```

3. **Scaffold Noqeri port unit & host bindings**:
   ```sh
   node bin/porta.mjs bridge <repo-root> --unit <file-or-unit-id> [--kind napi|wasm|c-abi] [--batch fn:param] [--out <dir>]
   ```
   Generates `project.nqon` (MIT), `noqeri.lock`, `src/port.noqeri` (`@abi("C")`), `TASK.md`, and native host bindings (`N-API .node`, `napi-rs`, `wasm-bindgen`, `CPython .so` + `PyO3`, `Go cgo`, `Ruby C-ext` + `Fiddle` + `magnus`, `Java JNI`, `C` header, `C# P/Invoke`, `PHP FFI`, `Rust extern "C"`).

4. **Record edge-case + test inputs**:
   ```sh
   node bin/porta.mjs record <unit-dir> --count 200 [--inputs inputs.jsonl] [--pin-clock]
   ```
   Writes `cases.jsonl` and SHA-256 `recorded-from.json` provenance fingerprint.

5. **Implement `src/port.noqeri`, compile with `noqeri build-lib`, and verify**:
   ```sh
   node bin/porta.mjs build <unit-dir>
   node bin/porta.mjs diff <unit-dir>
   node bin/porta.mjs gate <unit-dir>
   node bin/porta.mjs bench <unit-dir>
   ```
   Never bypass `gate`: it enforces `noqeri format --check`, `noqeri check`, zero `TODO`/unguarded `unsafe` stubs, 100% differential parity, untampered provenance, and held-out perturbation tests.

6. **Cut over cleanly with kill switch or Scurry native Express front door**:
   ```sh
   node bin/porta.mjs enable <unit-dir>    # switch on (PORTA_MODE=old rolls back instantly)
   node bin/porta.mjs disable <unit-dir>   # restores original source byte-for-byte
   node bin/porta.mjs app front-door <express-repo> --target scurry --port 18088
   ```


## MCP Server Integration (`porta mcp`)

Configure any AI coding agent to invoke `node /path/to/Porta/bin/porta.mjs mcp` (JSON-RPC 2.0 stdio). Exposes `analyze`, `profile`, `bridge`, `refresh`, `record`, `build`, `diff`, `gate`, `bench`, `enable`, `disable`, and `selftest`.
