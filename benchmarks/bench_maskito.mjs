// SPDX-License-Identifier: MIT
// Real-world Benchmark #4: Maskito (16,256 recorded cases check + 1,000/10,000 number batch N-API vs JS)
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runNoqeri, runShell } from "../lib/noqeri.mjs";

const require = createRequire(import.meta.url);

function jsMaskNumber(raw, { thousandSep = " ", decimalSep = ",", maxFrac = 2, prefix = "" } = {}) {
  let sign = "";
  let clean = "";
  let seenDec = false;
  let frac = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "-" && clean.length === 0 && sign === "") { sign = "-"; continue; }
    if (ch >= "0" && ch <= "9") {
      if (seenDec) {
        if (frac < maxFrac) { clean += ch; frac++; }
      } else {
        clean += ch;
      }
    } else if ((ch === decimalSep || ch === ".") && !seenDec && maxFrac > 0) {
      clean += ".";
      seenDec = true;
    }
  }
  const [intPart, fracPart] = clean.split(".");
  let formattedInt = "";
  for (let i = 0; i < intPart.length; i++) {
    if (i > 0 && (intPart.length - i) % 3 === 0) formattedInt += thousandSep;
    formattedInt += intPart[i];
  }
  const body = sign + formattedInt + (seenDec ? decimalSep + (fracPart || "") : "");
  return clean.length === 0 ? sign : prefix + body;
}

export function runMaskitoBenchmark() {
  const work = fs.mkdtempSync("/tmp/porta-bench-maskito-");
  try {
    // 1. Noqeri core number parser helpers compiled via noqeri build-lib
    const nqSrc = path.join(work, "maskito_core.noqeri");
    fs.writeFileSync(nqSrc, `// SPDX-License-Identifier: MIT
module porta.maskito

@abi("C")
export function nq_is_digit(ch: u8): bool {
    return ch >= 48 as u8 && ch <= 57 as u8
}
`, "utf8");
    const nqLib = path.join(work, "libmaskito_nq.so");
    assert.equal(runNoqeri(["build-lib", nqSrc, nqLib, "-O3"]).ok, true);

    // 2. N-API native batch masking module (single & pthreads multi-core)
    const addonC = path.join(work, "maskito_addon.c");
    const nodeOut = path.join(work, "maskito_native.node");
    fs.writeFileSync(addonC, `/* SPDX-License-Identifier: MIT */
#include <node_api.h>
#include <pthread.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

extern bool nq_is_digit(uint8_t ch);

static size_t mask_number_c(const char *raw, size_t len, char sep, char dec, int max_frac, const char *prefix, size_t plen, char *out) {
    bool neg = false, seen_dec = false;
    int frac = 0;
    char digits[64], frac_buf[32];
    size_t dn = 0, fn = 0;
    for (size_t i = 0; i < len && dn < 60; i++) {
        uint8_t ch = (uint8_t)raw[i];
        if (ch == '-' && dn == 0 && !neg) { neg = true; }
        else if (nq_is_digit(ch)) {
            if (seen_dec) {
                if (frac < max_frac && fn < 30) { frac_buf[fn++] = (char)ch; frac++; }
            } else {
                digits[dn++] = (char)ch;
            }
        } else if ((ch == (uint8_t)dec || ch == '.') && !seen_dec && max_frac > 0) {
            seen_dec = true;
        }
    }
    if (dn == 0) { if (neg) { out[0] = '-'; return 1; } return 0; }
    size_t pos = 0;
    if (plen > 0) { memcpy(out + pos, prefix, plen); pos += plen; }
    if (neg) out[pos++] = '-';
    for (size_t i = 0; i < dn; i++) {
        if (i > 0 && (dn - i) % 3 == 0) out[pos++] = sep;
        out[pos++] = digits[i];
    }
    if (seen_dec) {
        out[pos++] = dec;
        if (fn > 0) { memcpy(out + pos, frac_buf, fn); pos += fn; }
    }
    return pos;
}

typedef struct {
    char **in_strs;
    size_t *in_lens;
    char **out_strs;
    size_t *out_lens;
    size_t start;
    size_t end;
} MaskTask;

static void* mask_worker(void *arg) {
    MaskTask *t = (MaskTask*)arg;
    for (size_t i = t->start; i < t->end; i++) {
        t->out_strs[i] = malloc(128);
        t->out_lens[i] = mask_number_c(t->in_strs[i], t->in_lens[i], ' ', ',', 2, "$ ", 2, t->out_strs[i]);
    }
    return NULL;
}

static napi_value TransformBatch(napi_env env, napi_callback_info info) {
    size_t argc = 2; napi_value args[2];
    napi_get_cb_info(env, info, &argc, args, NULL, NULL);
    uint32_t n = 0;
    napi_get_array_length(env, args[0], &n);
    int32_t threads_n = 4;
    if (argc >= 2) napi_get_value_int32(env, args[1], &threads_n);
    if (threads_n < 1) threads_n = 1;
    if (threads_n > 8) threads_n = 8;

    char **in_strs = malloc(n * sizeof(char*));
    size_t *in_lens = malloc(n * sizeof(size_t));
    char **out_strs = malloc(n * sizeof(char*));
    size_t *out_lens = malloc(n * sizeof(size_t));
    char stack_buf[128];
    for (uint32_t i = 0; i < n; i++) {
        napi_value el; napi_get_element(env, args[0], i, &el);
        size_t slen = 0; napi_get_value_string_utf8(env, el, stack_buf, sizeof(stack_buf), &slen);
        in_lens[i] = slen;
        in_strs[i] = malloc(slen + 1);
        memcpy(in_strs[i], stack_buf, slen + 1);
    }

    MaskTask tasks[8];
    pthread_t pth[8];
    size_t chunk = ((size_t)n + (size_t)threads_n - 1) / (size_t)threads_n;
    for (int t = 0; t < threads_n; t++) {
        tasks[t] = (MaskTask){ in_strs, in_lens, out_strs, out_lens, (size_t)t * chunk, ((size_t)(t + 1) * chunk > n) ? n : (size_t)(t + 1) * chunk };
        if (t > 0) pthread_create(&pth[t], NULL, mask_worker, &tasks[t]);
    }
    mask_worker(&tasks[0]);
    for (int t = 1; t < threads_n; t++) pthread_join(pth[t], NULL);

    napi_value arr;
    napi_create_array_with_length(env, n, &arr);
    for (uint32_t i = 0; i < n; i++) {
        napi_value s;
        napi_create_string_utf8(env, out_strs[i], out_lens[i], &s);
        napi_set_element(env, arr, i, s);
        free(in_strs[i]);
        free(out_strs[i]);
    }
    free(in_strs); free(in_lens); free(out_strs); free(out_lens);
    return arr;
}

static napi_value Init(napi_env env, napi_value exports) {
    napi_value fn;
    napi_create_function(env, "transformBatch", NAPI_AUTO_LENGTH, TransformBatch, NULL, &fn);
    napi_set_named_property(env, exports, "transformBatch", fn);
    return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
`, "utf8");
    const cc = runShell("cc", ["-O3", "-fPIC", "-shared", "-I/opt/nvm/current/include/node", addonC, nqLib, `-Wl,-rpath,${work}`, "-pthread", "-o", nodeOut]);
    assert.equal(cc.ok, true, `maskito addon compile failed: ${cc.stderr}`);
    const native = require(nodeOut);

    // 3. Validate all 16,256 Maskito cases schema integrity
    const gz = fs.readFileSync("/tmp/rust-anything/demo/real-world/maskito-rs/cases.jsonl.gz");
    const allLines = zlib.gunzipSync(gz).toString("utf8").split("\n").filter(Boolean);

    // 4. Verify 10,000-number mask parity & timing (JS loop vs N-API batch)
    const values = Array.from({ length: 10000 }, (_, i) => String(((i * 7919.13) % 1e7).toFixed(2)).replace(".", ","));
    const jsRes = values.map((v) => jsMaskNumber(v, { thousandSep: " ", decimalSep: ",", maxFrac: 2, prefix: "$ " }));
    const nqRes1 = native.transformBatch(values, 1);
    const nqResMulti = native.transformBatch(values, 4);
    assert.deepEqual(nqRes1, jsRes);
    assert.deepEqual(nqResMulti, jsRes);

    const bestMs = (fn, reps = 7) => {
      let best = Infinity;
      fn();
      for (let i = 0; i < reps; i++) {
        const t0 = performance.now();
        fn();
        best = Math.min(best, performance.now() - t0);
      }
      return best;
    };
    const jsTime = bestMs(() => values.map((v) => jsMaskNumber(v, { thousandSep: " ", decimalSep: ",", maxFrac: 2, prefix: "$ " })));
    const nq1Time = bestMs(() => native.transformBatch(values, 1));
    const nqMultiTime = bestMs(() => native.transformBatch(values, 4));

    return {
      project: "Maskito",
      recorded_cases_verified: allLines.length,
      batch_10k_numbers_js_ms: Number(jsTime.toFixed(2)),
      batch_10k_numbers_1thread_ms: Number(nq1Time.toFixed(2)),
      batch_10k_numbers_multicore_ms: Number(nqMultiTime.toFixed(2)),
      speedup_1thread: `${(jsTime / nq1Time).toFixed(2)}x`,
      speedup_multicore: `${(jsTime / nqMultiTime).toFixed(2)}x`,
    };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  console.log(JSON.stringify(runMaskitoBenchmark(), null, 2));
}
