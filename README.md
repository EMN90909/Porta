# Porta

Porta is the Noqeri migration toolkit. It distinguishes actual generated
Noqeri source from migration inventory, agent-written ports and verified
production promotion.

## Native scalar translation (experimental, qualification required)

The new `src/porta_translate.noqeri` module implements a bounded,
deterministic tokenizer, strict token grammar and Noqeri code emitter.
`src/porta_main.noqeri` is a Noqeri-only stdin/stdout entry point.

```sh
noqeri build-exe src/porta_main.noqeri porta-native
printf '%s\n' 'fn add(x: i64, y: i64) -> i64 { x + y }' | ./porta-native > add.noqeri
noqeri check add.noqeri
NOQERI_COMPILER=/absolute/path/to/noqeri bash scripts/qualify-native.sh
```

Supported input: one isolated, syntactically valid Rust or Go function with
two distinct ASCII identifier parameters of type i64/int64, an i64/int64
return type, and a single +, - or * expression over the parameters.
Go requires an explicit return, Rust a tail expression. Go's optional final
semicolon is accepted. Generated names are prefixed with `ported_`.
Arithmetic equivalence is limited to inputs whose result fits signed i64;
overflow behavior is not translated. Source should first be validated by
its original language toolchain. The grammar rejects additional statements,
unknown operands, comments, trailing tokens, unsupported operators and
languages; it is not a general source-language validator. Input/output
buffers must not overlap. Error returns never qualify a target for promotion.

The native executable and tests require a compiler/runtime that implements
abiRead, abiWrite and processExit. No native build success is claimed until
the qualification script passes with a real compiler. Project traversal,
dependency migration, automatic fixtures, classes, templates, full web
framework rewrites and generalized foreign-language lowering remain open.

## Existing incremental migration library

## Repository layout

```text
src/porta.noqeri              public package entry point
src/porta_types.noqeri        bounded manifest, fixture, bridge, gate records
src/porta_analyze.noqeri      deterministic source inventory and policy scan
src/porta_language.noqeri     normalized frontend/backend language profiles
src/porta_convert.noqeri      fail-closed conversion preparation gate
src/porta_translate.noqeri    native scalar translation subset
src/porta_main.noqeri         native stdin/stdout conversion entry
src/porta_nqon.noqeri         canonical NQON v1 codec
src/porta_record.noqeri       deterministic observation/fixture recorder
src/porta_diff.noqeri         field-by-field differential fixture comparison
src/porta_bridge.noqeri       supported host ABI and driver policy
src/porta_front_door.noqeri  shadow/live/fallback/lift state machine
src/porta_gate.noqeri         parity + Mini-Miri + static verification gate
src/porta_lift.noqeri         safe legacy-runtime removal gate
src/porta_mcp.noqeri          shared MCP/CLI dispatch policy
scripts/porta-agent.mjs       legacy Node inventory (not native conversion)
scripts/qualify-native.sh     mandatory compiler/executable qualification
templates/                    thin host-language bridge examples
skills.md                     instructions for AI agents
```

## Migration lifecycle

1. `porta-agent.mjs analyze <project> --write` inventories mixed frontend and
   backend files without executing them. Every discovered unit remains legacy.
2. `analyze` identifies target units and writes `porta.nqon`. The bounded
   analyzer also counts functions and entry points and records policy findings;
   it never executes the legacy source.
2. `record --from-tests` captures canonical `plan.nqon` fixtures. Use
   `--pin-clock`, `--pin-seed`, `--effects http,smtp`, and `--db-dump` when the
   target uses those effects.
3. `bridge` emits the small wrapper for the selected source language. Every
   wrapper passes NQON bytes to the exported `NqonSlice` ABI and releases the
   returned allocation with `noqeri_free(ptr, len)` in a `finally`/defer path.
4. `gate` requires every recorded case to match and requires zero borrow,
   bounds, UAF, unauthorized-unsafe, TODO-stub, and hard-coded-answer findings.
5. `enable` is the only operation that can make a unit live. It is rejected if
   any gate predicate fails.
6. `lift` disables the fallback only after every unit is live and observed
   fallback calls are zero. A manifest-only lift request is rejected.

## Canonical NQON

NQON v1 is a deterministic little-endian record stream. It starts with
`NQON`, version `1`, a kind byte (`1` manifest, `2` fixture), and a u32 count.
Strings and byte payloads are u32-length-prefixed. Manifest fields and fixture
fields are always emitted in the order implemented by `porta_nqon.noqeri`.
Unknown versions, invalid booleans, over-capacity fields, truncation, and
trailing bytes are rejected. This makes byte-for-byte diffs meaningful and
prevents a permissive decoder from hiding a migration regression.

## Host languages

The supported language profiles are Python, TypeScript/JavaScript, React, Rust,
Go, Zig, HTML, CSS, Vue, Next.js, Node.js, and SvelteKit. The reference
templates cover Python `ctypes`, TypeScript/JavaScript/Node.js `koffi`, Go
`cgo`, Rust/Zig native FFI, React/Next.js/SvelteKit server actions, and native
HTML/CSS/Vue document contracts.

The conversion planner remains fail-closed: inventory and analysis do
not equal conversion. The scalar translator is separate from this planner. An agent must implement each Noqeri target, record its
fixtures, and pass the gate before `requires_agent_port` can be cleared.

The C ABI expected by the templates is:

```c
typedef struct { const unsigned char *ptr; size_t len; } PortaNqonSlice;
PortaNqonSlice NqonSlice(const unsigned char *input, size_t input_len);
void noqeri_free(const unsigned char *ptr, size_t len);
```

The generated adapter must treat returned bytes as untrusted until the NQON
decoder accepts them. Artifact paths, symbols, input sizes, and output sizes
are bounded by `PortaBridgeSpec`.

## License

Copyright (c) 2026 Noqeri contributors.

Licensed under either of:

* MIT (`LICENSE-MIT`)
* Apache License, Version 2.0 (`LICENSE-APACHE`)

at your option.
