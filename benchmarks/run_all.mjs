// SPDX-License-Identifier: MIT
import { runFfmpegBenchmark } from "./bench_ffmpeg.mjs";
import { runVercelMsBenchmark } from "./bench_vercel_ms.mjs";
import { runFuseBenchmark } from "./bench_fuse.mjs";
import { runMaskitoBenchmark } from "./bench_maskito.mjs";
import { runJsonServerBenchmark } from "./bench_json_server.mjs";
import { runPrettierBenchmark } from "./bench_prettier.mjs";
import { runEslintBenchmark } from "./bench_eslint.mjs";

const results = {
  prettier: runPrettierBenchmark(),
  eslint: runEslintBenchmark(),
  ffmpeg: runFfmpegBenchmark(),
  json_server: await runJsonServerBenchmark(),
  fuse: runFuseBenchmark(),
  vercel_ms: runVercelMsBenchmark(),
  maskito: runMaskitoBenchmark(),
};

console.log(JSON.stringify(results, null, 2));
