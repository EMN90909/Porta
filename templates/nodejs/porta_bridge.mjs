// SPDX-License-Identifier: MIT
// Node.js uses the same koffi ABI policy as TypeScript, but remains a server
// boundary: do not call this from a browser bundle.
import koffi from "koffi";

const lib = koffi.load(process.env.PORTA_ARTIFACT ?? "./port.so");
const NqonSlice = koffi.struct("NqonSlice", { ptr: "void *", len: "size_t" });
const callNqon = lib.func("NqonSlice NqonSlice(const uint8_t *, size_t)");
const noqeriFree = lib.func("void noqeri_free(const uint8_t *, size_t)");

export function callPorta(input) {
  const result = callNqon(input, input.byteLength);
  if (result.len !== 0 && !result.ptr) throw new Error("invalid Noqeri NQON slice");
  try {
    return result.len === 0 ? new Uint8Array() : new Uint8Array(Buffer.from(result.ptr).subarray(0, result.len));
  } finally {
    noqeriFree(result.ptr, result.len);
  }
}
