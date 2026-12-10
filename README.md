# Porta`

Noqerithing is Noqeri's version of a whole-project migration tool: a checked,
incremental path from Python, TypeScript/JavaScript, React, Rust, Go, or Zig to
native Noqeri. It uses a strangler front-door so a production unit can remain
on the legacy implementation while the Noqeri implementation is recorded,
compared, shadowed, and finally promoted.

This first implementation is deliberately small and native. The runtime core
in `src/` has no subprocess, filesystem, network, allocator, or host-language
authority. It accepts caller-owned buffers, which makes the boundary suitable
for the Noqeri checked IR and for deterministic agent-generated tooling.

## Repository layout

```text
src/porta.noqeri              public package entry point
src/porta_types.noqeri        bounded manifest, fixture, bridge, gate records
src/porta_analyze.noqeri      deterministic source inventory and policy scan
src/porta_language.noqeri     normalized frontend/backend language profiles
src/porta_convert.noqeri      fail-closed conversion preparation gate
src/porta_nqon.noqeri         canonical NQON v1 codec
src/porta_record.noqeri       deterministic observation/fixture recorder
src/porta_diff.noqeri         field-by-field differential fixture comparison
src/porta_bridge.noqeri       supported host ABI and driver policy
src/porta_front_door.noqeri  shadow/live/fallback/lift state machine
src/porta_gate.noqeri         parity + Mini-Miri + static verification gate
src/porta_lift.noqeri         safe legacy-runtime removal gate
src/porta_mcp.noqeri          shared MCP/CLI dispatch policy
scripts/porta-agent.mjs       project inventory and migration-plan generator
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

The conversion planner is deliberately fail-closed: inventory and analysis do
not equal conversion. An agent must implement each Noqeri target, record its
fixtures, and pass the gate before `requires_agent_port` can be cleared.

The C ABI expected by the templates is:

```c
typedef struct { const unsigned char *ptr; size_t len; } NqonSlice;
NqonSlice NqonSlice(const unsigned char *input, size_t input_len);
void noqeri_free(const unsigned char *ptr, size_t len);
```

The generated adapter must treat returned bytes as untrusted until the NQON
decoder accepts them. Artifact paths, symbols, input sizes, and output sizes
are bounded by `PortaBridgeSpec`.

## License

Copyright (c) 2026 Noqeri contributors.

Licensed under the MIT License (`LICENSE-MIT`).
