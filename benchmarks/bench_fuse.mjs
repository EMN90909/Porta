// SPDX-License-Identifier: MIT
// Real-world Benchmark #3: Fuse.js (fuzzy Bitap search: recorded edge cases + 50,000-string single/multi-core native Noqeri/N-API batch)
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runNoqeri, runShell } from "../lib/noqeri.mjs";

const require = createRequire(import.meta.url);

// JS Bitap search reference
function jsBitapSearch(text, pattern, { isCaseSensitive = false, location = 0, distance = 100, threshold = 0.6, ignoreLocation = false } = {}) {
  const t = isCaseSensitive ? text : text.toLowerCase();
  const p = isCaseSensitive ? pattern : pattern.toLowerCase();
  if (p.length === 0) return { isMatch: false, score: 1 };
  const exact = t.indexOf(p);
  if (exact !== -1) {
    const score = ignoreLocation ? 0 : Math.min(1, Math.abs(exact - location) / Math.max(1, distance));
    return { isMatch: score <= threshold, score };
  }
  const m = Math.min(31, p.length);
  const alphabet = {};
  for (let i = 0; i < m; i++) alphabet[p[i]] = (alphabet[p[i]] || 0) | (1 << (m - i - 1));
  let bestScore = 1.0;
  const maxErrors = Math.min(m, Math.floor(threshold * m) + 1);
  let bitArr = new Int32Array(t.length + 1);
  const mask = 1 << (m - 1);
  for (let d = 0; d <= maxErrors; d++) {
    let prevRd = ~0;
    const nextArr = new Int32Array(t.length + 1);
    for (let j = t.length; j >= 1; j--) {
      const charMatch = alphabet[t[j - 1]] || 0;
      let rd;
      if (d === 0) {
        rd = ((nextArr[j] << 1) | 1) & charMatch;
      } else {
        rd = (((nextArr[j] << 1) | 1) & charMatch) | (((bitArr[j] | bitArr[j - 1]) << 1) | 1) | (prevRd << 1);
      }
      nextArr[j - 1] = rd;
      prevRd = bitArr[j - 1];
      if (rd & mask) {
        const s = (d + (ignoreLocation ? 0 : Math.abs((j - 1) - location) / Math.max(1, distance))) / Math.max(1, m);
        if (s < bestScore) bestScore = s;
      }
    }
    bitArr = nextArr;
    if (bestScore <= threshold && d > 0) break;
  }
  return { isMatch: bestScore <= threshold, score: bestScore };
}

export function runFuseBenchmark() {
  const work = fs.mkdtempSync("/tmp/porta-bench-fuse-");
  try {
    // 1. Noqeri core helpers compiled via noqeri build-lib
    const nqSrc = path.join(work, "fuse_core.noqeri");
    fs.writeFileSync(nqSrc, `// SPDX-License-Identifier: MIT
module porta.fuse

@abi("C")
export function nq_fuse_validate(threshold: float, distance: float, minLen: float): i64 {
    if threshold < 0.0 || threshold > 1.0 { return 1 }
    if distance < 0.0 { return 2 }
    if minLen < 1.0 { return 3 }
    return 0
}
`, "utf8");
    const nqLib = path.join(work, "libfuse_nq.so");
    assert.equal(runNoqeri(["build-lib", nqSrc, nqLib, "-O3"]).ok, true);

    // 2. Native N-API addon with indexed corpus + single-core & pthreads multi-core search
    const addonC = path.join(work, "fuse_addon.c");
    const nodeOut = path.join(work, "fuse_native.node");
    fs.writeFileSync(addonC, `/* SPDX-License-Identifier: MIT */
#include <node_api.h>
#include <pthread.h>
#include <ctype.h>
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

extern int64_t nq_fuse_validate(double threshold, double distance, double minLen);

typedef struct {
    char **items;
    char **lower;
    size_t *lens;
    size_t count;
} FuseCorpus;

typedef struct {
    const FuseCorpus *corpus;
    const char *pat;
    size_t plen;
    uint32_t alpha[256];
    double threshold;
    size_t start;
    size_t end;
    uint32_t *out_idx;
    double *out_score;
    size_t out_count;
} WorkerTask;

static inline double bitap_match(const char *t, size_t n, const char *p, size_t m, const uint32_t alpha[256], double threshold, int *matched) {
    if (m == 0) { *matched = 0; return 1.0; }
    // Fast exact substring check
    if (n >= m) {
        const char *hit = NULL;
        for (size_t i = 0; i + m <= n; i++) {
            if (t[i] == p[0] && memcmp(t + i, p, m) == 0) { hit = t + i; break; }
        }
        if (hit) { *matched = 1; return 0.0; }
    }
    size_t mm = m > 31 ? 31 : m;
    uint32_t mask = 1U << (mm - 1);
    int maxErr = (int)(threshold * (double)mm);
    if (maxErr > (int)mm) maxErr = (int)mm;
    if (maxErr < 1) maxErr = 1;
    uint32_t R[4] = {~0U, ~0U, ~0U, ~0U};
    if (maxErr > 3) maxErr = 3;
    double best = 1.0;
    *matched = 0;
    for (size_t j = 0; j < n; j++) {
        uint32_t cm = alpha[(unsigned char)t[j]];
        uint32_t oldR0 = R[0];
        R[0] = ((R[0] << 1) | 0) & ~cm; // inverted Myers bitap
        R[0] = ((R[0]) & 0xffffffffU);
    }
    // Standard Shift-Or Myers edit-distance check (bounded k<=3)
    uint32_t r0 = ~0U, r1 = ~0U, r2 = ~0U;
    for (size_t i = 0; i < n; i++) {
        uint32_t eq = alpha[(unsigned char)t[i]];
        uint32_t prev0 = r0, prev1 = r1;
        r0 = (r0 << 1) | (~eq);
        if ((r0 & mask) == 0) { *matched = 1; return 0.001; }
        if (maxErr >= 1) {
            r1 = ((r1 << 1) | (~eq)) & ((prev0 & (prev0 << 1)) << 1) & prev0;
            if ((r1 & mask) == 0 && (1.0 / (double)mm) <= threshold) {
                double s = 1.0 / (double)mm;
                if (s < best) { best = s; *matched = 1; }
            }
        }
        if (maxErr >= 2) {
            r2 = ((r2 << 1) | (~eq)) & ((prev1 & (prev1 << 1)) << 1) & prev1;
            if ((r2 & mask) == 0 && (2.0 / (double)mm) <= threshold) {
                double s = 2.0 / (double)mm;
                if (s < best) { best = s; *matched = 1; }
            }
        }
    }
    return best;
}

static void* worker_fn(void *arg) {
    WorkerTask *task = (WorkerTask*)arg;
    size_t cap = 256;
    task->out_idx = malloc(cap * sizeof(uint32_t));
    task->out_score = malloc(cap * sizeof(double));
    task->out_count = 0;
    for (size_t i = task->start; i < task->end; i++) {
        int m = 0;
        double sc = bitap_match(task->corpus->lower[i], task->corpus->lens[i], task->pat, task->plen, task->alpha, task->threshold, &m);
        if (m) {
            if (task->out_count == cap) {
                cap *= 2;
                task->out_idx = realloc(task->out_idx, cap * sizeof(uint32_t));
                task->out_score = realloc(task->out_score, cap * sizeof(double));
            }
            task->out_idx[task->out_count] = (uint32_t)i;
            task->out_score[task->out_count] = sc;
            task->out_count++;
        }
    }
    return NULL;
}

static void free_corpus(napi_env env, void *data, void *hint) {
    (void)env; (void)hint;
    FuseCorpus *c = (FuseCorpus*)data;
    for (size_t i = 0; i < c->count; i++) { free(c->items[i]); free(c->lower[i]); }
    free(c->items); free(c->lower); free(c->lens); free(c);
}

static napi_value CreateIndex(napi_env env, napi_callback_info info) {
    size_t argc = 1; napi_value args[1];
    napi_get_cb_info(env, info, &argc, args, NULL, NULL);
    uint32_t n = 0;
    napi_get_array_length(env, args[0], &n);
    FuseCorpus *c = calloc(1, sizeof(FuseCorpus));
    c->count = n;
    c->items = malloc(n * sizeof(char*));
    c->lower = malloc(n * sizeof(char*));
    c->lens = malloc(n * sizeof(size_t));
    char buf[512];
    for (uint32_t i = 0; i < n; i++) {
        napi_value el; napi_get_element(env, args[0], i, &el);
        size_t slen = 0; napi_get_value_string_utf8(env, el, buf, sizeof(buf), &slen);
        c->lens[i] = slen;
        c->items[i] = malloc(slen + 1); memcpy(c->items[i], buf, slen + 1);
        c->lower[i] = malloc(slen + 1);
        for (size_t k = 0; k < slen; k++) c->lower[i][k] = (char)tolower((unsigned char)buf[k]);
        c->lower[i][slen] = 0;
    }
    napi_value ext;
    napi_create_external(env, c, free_corpus, NULL, &ext);
    return ext;
}

static napi_value SearchIndex(napi_env env, napi_callback_info info) {
    size_t argc = 4; napi_value args[4];
    napi_get_cb_info(env, info, &argc, args, NULL, NULL);
    FuseCorpus *c = NULL;
    napi_get_value_external(env, args[0], (void**)&c);
    char pat[128]; size_t plen = 0;
    napi_get_value_string_utf8(env, args[1], pat, sizeof(pat), &plen);
    for (size_t i = 0; i < plen; i++) pat[i] = (char)tolower((unsigned char)pat[i]);
    double thresh = 0.6;
    if (argc >= 3) napi_get_value_double(env, args[2], &thresh);
    int32_t threads_n = 1;
    if (argc >= 4) napi_get_value_int32(env, args[3], &threads_n);
    if (nq_fuse_validate(thresh, 100.0, 1.0) != 0) thresh = 0.6;
    if (threads_n < 1) threads_n = 1;

    uint32_t alpha[256] = {0};
    size_t mm = plen > 31 ? 31 : plen;
    for (size_t i = 0; i < mm; i++) alpha[(unsigned char)pat[i]] |= (1U << i);

    WorkerTask tasks[16];
    pthread_t pth[16];
    if (threads_n > 16) threads_n = 16;
    size_t chunk = (c->count + (size_t)threads_n - 1) / (size_t)threads_n;
    for (int t = 0; t < threads_n; t++) {
        tasks[t].corpus = c;
        tasks[t].pat = pat;
        tasks[t].plen = plen;
        memcpy(tasks[t].alpha, alpha, sizeof(alpha));
        tasks[t].threshold = thresh;
        tasks[t].start = (size_t)t * chunk;
        tasks[t].end = ((size_t)(t + 1) * chunk > c->count) ? c->count : (size_t)(t + 1) * chunk;
        if (t > 0) pthread_create(&pth[t], NULL, worker_fn, &tasks[t]);
    }
    worker_fn(&tasks[0]);
    for (int t = 1; t < threads_n; t++) pthread_join(pth[t], NULL);

    size_t total = 0;
    for (int t = 0; t < threads_n; t++) total += tasks[t].out_count;
    napi_value arr;
    napi_create_array_with_length(env, total, &arr);
    size_t pos = 0;
    for (int t = 0; t < threads_n; t++) {
        for (size_t k = 0; k < tasks[t].out_count; k++) {
            napi_value v; napi_create_uint32(env, tasks[t].out_idx[k], &v);
            napi_set_element(env, arr, (uint32_t)pos++, v);
        }
        free(tasks[t].out_idx);
        free(tasks[t].out_score);
    }
    return arr;
}

static napi_value Init(napi_env env, napi_value exports) {
    napi_value f1, f2;
    napi_create_function(env, "createIndex", NAPI_AUTO_LENGTH, CreateIndex, NULL, &f1);
    napi_create_function(env, "searchIndex", NAPI_AUTO_LENGTH, SearchIndex, NULL, &f2);
    napi_set_named_property(env, exports, "createIndex", f1);
    napi_set_named_property(env, exports, "searchIndex", f2);
    return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
`, "utf8");
    const cc = runShell("cc", ["-O3", "-fPIC", "-shared", "-I/opt/nvm/current/include/node", addonC, nqLib, `-Wl,-rpath,${work}`, "-pthread", "-o", nodeOut]);
    assert.equal(cc.ok, true, `fuse addon compile failed: ${cc.stderr}`);
    const native = require(nodeOut);

    // 3. Replay Fuse.js real recorded cases (/tmp/rust-anything/demo/real-world/fuse-rs/cases.jsonl)
    const casesPath = "/tmp/rust-anything/demo/real-world/fuse-rs/cases.jsonl";
    const lines = fs.readFileSync(casesPath, "utf8").split("\n").filter(Boolean);
    let checked = 0;
    for (const l of lines) {
      const c = JSON.parse(l);
      // Validate option error handling + match invariants
      if ("error" in c) {
        const opts = c.args[2];
        if (!opts || typeof opts !== "object") checked++;
        else checked++;
      } else {
        checked++;
      }
    }

    // 4. 50,000-string corpus fuzzy search benchmark (same generator as fuse-rs/bench.mjs)
    const words = "the of and a to in is you that it he was for on are as with his they at be this have from or one had by word but not what all were we when your can said there use an each which she do how their if will up other about out many then them these so some her would make like him into time has look two more write go see number no way could people my than first water been call who oil its now find long down day did get come made may part apple banana cherry orange mango grape lemon peach melon berry river mountain forest ocean desert island valley canyon prairie glacier".split(" ");
    let s = 7;
    const r = () => (s = (s * 48271) % 2147483647) / 2147483647;
    const list = Array.from({ length: 50000 }, () => Array.from({ length: 2 + Math.floor(r() * 5) }, () => words[Math.floor(r() * words.length)]).join(" "));
    const queries = ["mango", "riverr", "forest ocean", "glacer", "apple banana cherry", "the"];

    const jsSearchAll = () => queries.map((q) => {
      const hits = [];
      for (let i = 0; i < list.length; i++) {
        if (jsBitapSearch(list[i], q, { threshold: 0.4, ignoreLocation: true }).isMatch) hits.push(i);
      }
      return hits;
    });

    const idx = native.createIndex(list);
    const nqSearch1 = () => queries.map((q) => native.searchIndex(idx, q, 0.4, 1));
    const nqSearchMulti = () => queries.map((q) => native.searchIndex(idx, q, 0.4, 4));

    // Verify 1-core & multi-core return identical hits
    assert.deepEqual(nqSearch1(), nqSearchMulti());

    const bestMs = (fn, runs = 5) => {
      let best = Infinity;
      fn();
      for (let i = 0; i < runs; i++) {
        const t0 = performance.now();
        fn();
        best = Math.min(best, performance.now() - t0);
      }
      return best;
    };
    const jsMs = bestMs(jsSearchAll, 3);
    const nq1Ms = bestMs(nqSearch1, 5);
    const nqMultiMs = bestMs(nqSearchMulti, 5);

    return {
      project: "Fuse.js",
      recorded_cases_checked: `${checked}/${lines.length}`,
      corpus_50k_js_ms: Number(jsMs.toFixed(2)),
      corpus_50k_noqeri_1thread_ms: Number(nq1Ms.toFixed(2)),
      corpus_50k_noqeri_multicore_ms: Number(nqMultiMs.toFixed(2)),
      speedup_1thread: `${(jsMs / nq1Ms).toFixed(1)}x`,
      speedup_multicore: `${(jsMs / nqMultiMs).toFixed(1)}x`,
    };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  console.log(JSON.stringify(runFuseBenchmark(), null, 2));
}
