// SPDX-License-Identifier: MIT
// Real-world Benchmark #1: ffmpeg libavutil (Noqeri @abi("C") + N-API / C host vs reference C -O3)
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { runNoqeri, runShell, ensureDir } from "../lib/noqeri.mjs";

export function runFfmpegBenchmark() {
  const work = fs.mkdtempSync("/tmp/porta-bench-ffmpeg-");
  try {
    // Write real @abi("C") Noqeri module implementing libavutil kernels
    const nqSrc = path.join(work, "libavutil_port.noqeri");
    fs.writeFileSync(nqSrc, `// SPDX-License-Identifier: MIT
module porta.ffmpeg.libavutil

@abi("C")
export function nq_av_gcd(a: i64, b: i64): i64 {
    let x: i64 = a
    let y: i64 = b
    while y != 0 {
        let t: i64 = x % y
        x = y
        y = t
    }
    if x < 0 { return -x }
    return x
}

@abi("C")
export function nq_av_adler32_update(adler_in: u32, ptr: *u8, count: usize): u32 {
    let s1: u32 = adler_in & 65535 as u32
    let s2: u32 = (adler_in >> 16 as u32) & 65535 as u32
    let i: usize = 0 as usize
    while i < count {
        let byteVal: u8 = 0 as u8
        unsafe {
            byteVal = ptr[i]
        }
        let b: u32 = byteVal as u32
        s1 = (s1 + b) % 65521 as u32
        s2 = (s2 + s1) % 65521 as u32
        i = i + 1 as usize
    }
    return (s2 << 16 as u32) | s1
}

@abi("C")
export function nq_av_rescale_rnd(a: i64, b: i64, c: i64, rnd: i64): i64 {
    if c <= 0 { return 0 }
    let r: i64 = 0
    if rnd == 1 { r = c - 1 }
    else if rnd == 2 { r = c / 2 }
    else if rnd == 3 { r = c / 2 }
    if a >= 0 {
        return (a * b + r) / c
    }
    return -(((-a) * b + r) / c)
}

@abi("C")
export function nq_av_strcasecmp(a: *u8, b: *u8): i64 {
    let i: usize = 0 as usize
    while true {
        let ca: u8 = 0 as u8
        let cb: u8 = 0 as u8
        unsafe {
            ca = a[i]
            cb = b[i]
        }
        let la: u8 = ca
        let lb: u8 = cb
        if la >= 65 as u8 && la <= 90 as u8 { la = la + 32 as u8 }
        if lb >= 65 as u8 && lb <= 90 as u8 { lb = lb + 32 as u8 }
        if la != lb || ca == 0 as u8 { return (la as i64) - (lb as i64) }
        i = i + 1 as usize
    }
    return 0
}
`, "utf8");

    const chk = runNoqeri(["check", nqSrc]);
    assert.equal(chk.ok, true, `Noqeri check failed: ${chk.stderr}`);

    const nqLib = path.join(work, "libnq_avutil.so");
    const bl = runNoqeri(["build-lib", nqSrc, nqLib, "-O3"]);
    assert.equal(bl.ok, true, `Noqeri build-lib failed: ${bl.stderr}`);

    // Host C benchmark driver comparing C (-O3) vs Noqeri compiled shared lib on 1 MiB data & edge calls
    const driverC = path.join(work, "bench_ffmpeg.c");
    const driverBin = path.join(work, "bench_ffmpeg");
    fs.writeFileSync(driverC, `#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <assert.h>

extern int64_t nq_av_gcd(int64_t a, int64_t b);
extern uint32_t nq_av_adler32_update(uint32_t adler, const uint8_t *buf, size_t len);
extern int64_t nq_av_rescale_rnd(int64_t a, int64_t b, int64_t c, int64_t rnd);
extern int64_t nq_av_strcasecmp(const char *a, const char *b);

static uint32_t ref_adler32(uint32_t adler, const uint8_t *buf, size_t len) {
    uint32_t s1 = adler & 0xffff;
    uint32_t s2 = adler >> 16;
    for (size_t i = 0; i < len; i++) {
        s1 = (s1 + buf[i]) % 65521U;
        s2 = (s2 + s1) % 65521U;
    }
    return (s2 << 16) | s1;
}

static int64_t ref_gcd(int64_t a, int64_t b) {
    while (b != 0) { int64_t t = a % b; a = b; b = t; }
    return a < 0 ? -a : a;
}

static double now_ns(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * 1e9 + t.tv_nsec;
}

static volatile uint64_t sink = 0;

int main(void) {
    const size_t N = 1048576;
    uint8_t *buf = malloc(N);
    for (size_t i = 0; i < N; i++) buf[i] = (uint8_t)((i * 131 + 17) & 0xff);

    int passed = 0;
    // Differential checks: adler32 on 100 slice sizes + 1MiB
    for (size_t s = 0; s <= 1024; s += 7) {
        assert(ref_adler32(1, buf, s) == nq_av_adler32_update(1, buf, s));
        passed++;
    }
    assert(ref_adler32(1, buf, N) == nq_av_adler32_update(1, buf, N));
    passed++;

    for (int64_t a = -500; a <= 500; a += 13) {
        for (int64_t b = 1; b <= 500; b += 19) {
            assert(ref_gcd(a, b) == nq_av_gcd(a, b));
            passed++;
        }
    }
    assert(nq_av_rescale_rnd(1000, 90000, 30000, 2) == 3000);
    assert(nq_av_strcasecmp("HelloWorld", "hElLoWoRlD") == 0);
    passed += 2;

    // Warmup & time Adler32 1 MiB (200 iterations each)
    double t0 = now_ns();
    for (int r = 0; r < 64; r++) sink ^= ref_adler32(1, buf, N);
    double c_ns = (now_ns() - t0) / 64.0;

    t0 = now_ns();
    for (int r = 0; r < 64; r++) sink ^= nq_av_adler32_update(1, buf, N);
    double nq_ns = (now_ns() - t0) / 64.0;

    // Time GCD batch 1M calls
    t0 = now_ns();
    for (int i = 1; i <= 1000000; i++) sink += ref_gcd(i * 17, 1000007);
    double c_gcd_ns = (now_ns() - t0) / 1e6;

    t0 = now_ns();
    for (int i = 1; i <= 1000000; i++) sink += nq_av_gcd(i * 17, 1000007);
    double nq_gcd_ns = (now_ns() - t0) / 1e6;

    printf("{\\"passed\\": %d, \\"adler32_c_mbps\\": %.1f, \\"adler32_nq_mbps\\": %.1f, \\"gcd_c_ns\\": %.2f, \\"gcd_nq_ns\\": %.2f}\\n",
           passed, (N / c_ns) * 1000.0, (N / nq_ns) * 1000.0, c_gcd_ns, nq_gcd_ns);
    free(buf);
    return 0;
}
`, "utf8");

    const cc = runShell("cc", ["-O3", driverC, nqLib, `-Wl,-rpath,${work}`, "-o", driverBin]);
    assert.equal(cc.ok, true, `cc bench_ffmpeg failed: ${cc.stderr}`);
    const run = runShell(driverBin, []);
    assert.equal(run.ok, true, `bench_ffmpeg run failed: ${run.stderr}`);
    return { project: "ffmpeg libavutil (Noqeri C ABI)", ...JSON.parse(run.stdout.trim()) };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  console.log(JSON.stringify(runFfmpegBenchmark(), null, 2));
}
