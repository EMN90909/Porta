// SPDX-License-Identifier: MIT
// npm add koffi
import koffi from "koffi";

const lib = koffi.load(process.env.PORTA_ARTIFACT ?? "./port.so");
const NqonSlice = koffi.struct("NqonSlice", { ptr: "void *", len: "size_t" });
const callNqon = lib.func("NqonSlice NqonSlice(const uint8_t *, size_t)");
const noqeriFree = lib.func("void noqeri_free(const uint8_t *, size_t)");

export function callPorta(input: Uint8Array): Uint8Array {
  const result = callNqon(input, input.byteLength) as { ptr: Buffer | null; len: number };
  if (result.len !== 0 && !result.ptr) throw new Error("invalid Noqeri NQON slice");
  try {
    return result.len === 0 ? new Uint8Array() : new Uint8Array(Buffer.from(result.ptr!).subarray(0, result.len));
  } finally {
    noqeriFree(result.ptr, result.len);
  }
}
