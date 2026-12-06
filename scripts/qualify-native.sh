#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
compiler="${NOQERI_COMPILER:?set NOQERI_COMPILER to an absolute path to the Noqeri compiler}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for name in smoke engine complete conversion translate; do
  file="tests/porta_$name.noqeri"
  "$compiler" check "$file"
  "$compiler" run "$file" > "$tmp/result"
  cat "$tmp/result"
  grep -Fx "PORTA_${name^^}_PASS" "$tmp/result"
  if grep -q '_FAIL' "$tmp/result"; then exit 1; fi
done
"$compiler" check src/porta_main.noqeri
"$compiler" build-exe src/porta_main.noqeri "$tmp/porta"
printf '%s\n' 'fn sub(x: i64, y: i64) -> i64 { y - x }' | "$tmp/porta" > "$tmp/ported.noqeri"
grep -Fx 'export function ported_sub(a: i64, b: i64): i64 { return b - a }' "$tmp/ported.noqeri"
printf '\nif ported_sub(7 as i64, 19 as i64) == 12 as i64 { print("PARITY_PASS") } else { print("PARITY_FAIL") }\n' >> "$tmp/ported.noqeri"
"$compiler" check "$tmp/ported.noqeri"
"$compiler" run "$tmp/ported.noqeri" | grep -Fx PARITY_PASS
if printf '%s' 'fn bad(x: i64, y: i64) -> i64 { x / y }' | "$tmp/porta" > "$tmp/rejected"; then
  echo "unsupported source succeeded" >&2; exit 1
fi
test ! -s "$tmp/rejected"
echo PORTA_NATIVE_QUALIFICATION_PASS
