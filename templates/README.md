# Porta Bridge Templates

`noqeri/porta` bridges source programs into native `.so`/`.dylib`/`.dll`/`.a` artifacts built with `noqeri build-lib` and exposes idiomatic wrappers across host runtimes:

- **TypeScript / JavaScript / Node.js**: zero-dep N-API native `.node` addon (`node_api.h`) + `napi-rs` crate + `wasm-bindgen` (`wasm32`) + `koffi` fallback + multi-core `Batch` classes.
- **Python**: CPython C-API native `.so` extension (`Python.h`) + `PyO3` (`abi3`) crate + `ctypes` fallback + multi-core `Batch` classes.
- **Go**: `cgo` wrapper + batch runner.
- **Ruby**: Ruby C-API extension (`ruby.h`) + `magnus` crate + `Fiddle` fallback + multi-core `Batch` classes.
- **Java / Kotlin**: `JNI` native shared library (`jni.h`) + `<Unit>Native.java` / `.kt` wrappers + multi-core `Batch` classes.
- **C**: `extern "C"` header + drop-in `.so`/`.a` library.
- **C#**: P/Invoke wrapper (`<Unit>.cs`) + `.csproj`.
- **PHP**: `ext-ffi` wrapper (`php/<unit>.php`).
- **PowerShell**: P/Invoke `Add-Type` wrapper (`ps/<unit>.ps1`).
- **Swift / Zig / Rust**: Direct `extern "C"` RAII wrappers (`PortaBridge.swift`, `porta_bridge.zig`, `porta_bridge.rs`).
- **Web UI contracts**: React, Next.js, SvelteKit, Vue, HTML, CSS.
