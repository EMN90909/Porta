// SPDX-License-Identifier: MIT
import fs from "node:fs";
import path from "node:path";

export const LANGUAGE_INFO = {
  typescript: { id: "typescript", aliases: ["ts", "tsx"], exts: [".ts", ".tsx", ".mts", ".cts"], bridge: "napi", batch: true, shadow: true, enable: true },
  javascript: { id: "javascript", aliases: ["js", "jsx", "mjs", "cjs", "node", "nodejs"], exts: [".js", ".jsx", ".mjs", ".cjs"], bridge: "napi", batch: true, shadow: true, enable: true },
  python: { id: "python", aliases: ["py"], exts: [".py"], bridge: "cpython-pyo3", batch: true, shadow: true, enable: true },
  c: { id: "c", aliases: [], exts: [".c", ".h"], bridge: "c-abi", batch: false, shadow: true, enable: false },
  go: { id: "go", aliases: ["golang"], exts: [".go"], bridge: "cgo", batch: true, shadow: true, enable: false },
  ruby: { id: "ruby", aliases: ["rb"], exts: [".rb"], bridge: "ruby-magnus", batch: true, shadow: true, enable: false },
  java: { id: "java", aliases: [], exts: [".java"], bridge: "jni", batch: true, shadow: true, enable: false },
  kotlin: { id: "kotlin", aliases: ["kt", "kts"], exts: [".kt", ".kts"], bridge: "jni", batch: true, shadow: false, enable: false },
  php: { id: "php", aliases: [], exts: [".php"], bridge: "php-ffi", batch: false, shadow: false, enable: false },
  csharp: { id: "csharp", aliases: ["cs", "c#"], exts: [".cs"], bridge: "pinvoke", batch: false, shadow: false, enable: false },
  powershell: { id: "powershell", aliases: ["ps", "ps1", "psm1"], exts: [".ps1", ".psm1"], bridge: "pinvoke", batch: false, shadow: false, enable: true },
  swift: { id: "swift", aliases: [], exts: [".swift"], bridge: "c-abi", batch: false, shadow: false, enable: false },
  rust: { id: "rust", aliases: ["rs"], exts: [".rs"], bridge: "c-abi", batch: true, shadow: false, enable: false },
  zig: { id: "zig", aliases: [], exts: [".zig"], bridge: "c-abi", batch: false, shadow: false, enable: false },
  noqeri: { id: "noqeri", aliases: ["nq"], exts: [".noqeri"], bridge: "native", batch: true, shadow: false, enable: false },
};

export function normalizeLanguage(lang) {
  if (!lang) return null;
  const low = String(lang).toLowerCase().trim();
  if (LANGUAGE_INFO[low]) return low;
  for (const info of Object.values(LANGUAGE_INFO)) {
    if (info.aliases.includes(low)) return info.id;
  }
  return null;
}

const SKIP_DIRS = new Set([
  ".git", "node_modules", "target", "dist", "build", ".porta", "noqeri", "rust",
  "__pycache__", ".venv", "venv", "bin", "obj", ".gradle", ".idea", "vendor",
]);

export function walkFiles(root, opts = {}) {
  const results = [];
  const extsFilter = opts.exts ? new Set(opts.exts) : null;
  function visit(dir, depth) {
    if (depth > 8) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith(".") && e.name !== ".porta") continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        visit(full, depth + 1);
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (!extsFilter || extsFilter.has(ext)) results.push(full);
      }
    }
  }
  visit(root, 0);
  return results.sort();
}

export function detectLanguage(root) {
  const exists = (f) => fs.existsSync(path.join(root, f));
  const files = walkFiles(root);
  const counts = {};
  for (const f of files) {
    const ext = path.extname(f).toLowerCase();
    for (const [id, info] of Object.entries(LANGUAGE_INFO)) {
      if (info.exts.includes(ext)) counts[id] = (counts[id] || 0) + 1;
    }
  }
  if (exists("go.mod")) return "go";
  if (exists("Cargo.toml") && (counts.rust || 0) > 0) return "rust";
  if (exists("composer.json")) return "php";
  if (exists("Gemfile")) return "ruby";
  if (exists("Package.swift")) return "swift";
  if (exists("pyproject.toml") || exists("setup.py") || exists("setup.cfg")) return "python";
  if (files.some((f) => f.endsWith(".csproj") || f.endsWith(".sln") || f.endsWith(".slnx"))) return "csharp";
  if (exists("build.gradle.kts") || exists("build.gradle") || exists("pom.xml")) {
    return (counts.kotlin || 0) > 0 && (counts.java || 0) === 0 ? "kotlin" : "java";
  }
  if (exists("package.json")) {
    return (counts.typescript || 0) > 0 ? "typescript" : "javascript";
  }
  let best = "typescript";
  let bestCount = -1;
  for (const [id, c] of Object.entries(counts)) {
    if (id === "noqeri") continue;
    if (c > bestCount) { best = id; bestCount = c; }
  }
  return bestCount > 0 ? best : "typescript";
}

function splitParams(paramStr) {
  if (!paramStr || !paramStr.trim()) return [];
  const params = [];
  let depth = 0;
  let cur = "";
  for (const ch of paramStr) {
    if (ch === "(" || ch === "[" || ch === "{" || ch === "<") depth++;
    else if (ch === ")" || ch === "]" || ch === "}" || ch === ">") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      params.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) params.push(cur.trim());
  return params;
}

export function mapTypeToNoqeri(rawType, lang) {
  const t = String(rawType || "").trim();
  if (!t) return { noqeri: "string", kind: "unknown" };
  const low = t.toLowerCase();
  if (["number", "float", "f64", "double", "float64", "f32", "float32"].includes(low)) return { noqeri: "float", kind: "float" };
  if (["int", "integer", "i64", "int64", "long", "i32", "int32", "i16", "i8"].includes(low)) return { noqeri: "i64", kind: "int" };
  if (["u64", "uint64", "uint32", "u32", "usize", "size_t", "uint", "u16", "u8"].includes(low)) return { noqeri: "u64", kind: "uint" };
  if (["boolean", "bool", "_bool"].includes(low)) return { noqeri: "bool", kind: "bool" };
  if (["string", "str", "const char*", "char*", "char *"].includes(low) || low.includes("string")) return { noqeri: "string", kind: "string" };
  if (low === "void" || low === "none" || low === "unit") return { noqeri: "void", kind: "void" };
  if (low.includes("[]") || low.startsWith("list") || low.startsWith("array") || low.startsWith("slice")) return { noqeri: "string", kind: "array" };
  if (low.includes("{") || low.startsWith("dict") || low.startsWith("record") || low.startsWith("map") || low.startsWith("object")) return { noqeri: "string", kind: "object" };
  return { noqeri: "string", kind: "any" };
}

function cleanParamName(raw, idx) {
  let base = String(raw || "").split(":")[0].split("=")[0].trim();
  if (base.startsWith("{") || base.startsWith("[")) return `arg${idx}`;
  base = base.replace(/\?$/, "").replace(/^\.\.\./, "").trim();
  return base || `arg${idx}`;
}

export function extractSourceSymbols(filePath, lang) {
  const src = fs.readFileSync(filePath, "utf8");
  const lines = src.split(/\r?\n/);
  const exports = [];
  const classes = [];
  const risks = [];
  const declaredFns = new Map();
  let cjsDefaultExport = null;
  const cjsNamedExports = new Set();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;
    if (/\b(eval|exec)\s*\(/.test(line)) risks.push({ file: filePath, line: lineNo, kind: "dynamic-eval", severity: "blocking", text: line.trim() });
    if (/\bTODO\b|\bFIXME\b/.test(line)) risks.push({ file: filePath, line: lineNo, kind: "todo", severity: "warning", text: line.trim() });

    let m;
    if (lang === "typescript" || lang === "javascript") {
      if ((m = line.match(/^\s*export\s+(async\s+)?function\s+([A-Za-z0-9_$]+)\s*(?:<[^>]*>)?\s*\(([^)]*)\)(?:\s*:\s*([^{=]+))?/))) {
        const params = splitParams(m[3]).map((p, idx) => {
          const rest = p.split(":").slice(1);
          const typeRaw = rest.join(":").split("=")[0].trim();
          return { name: cleanParamName(p, idx), rawType: typeRaw, ...mapTypeToNoqeri(typeRaw, lang), optional: /\?|=/.test(p) };
        });
        exports.push({ name: m[2], async: !!m[1], line: lineNo, params, returnType: mapTypeToNoqeri(m[4] || "any", lang) });
      } else if ((m = line.match(/^\s*export\s+(?:const|let)\s+([A-Za-z0-9_$]+)\s*=\s*(async\s+)?\(([^)]*)\)(?:\s*:\s*([^=]+))?\s*=>/))) {
        const params = splitParams(m[3]).map((p, idx) => {
          const rest = p.split(":").slice(1);
          const typeRaw = rest.join(":").split("=")[0].trim();
          return { name: cleanParamName(p, idx), rawType: typeRaw, ...mapTypeToNoqeri(typeRaw, lang) };
        });
        exports.push({ name: m[1], async: !!m[2], line: lineNo, params, returnType: mapTypeToNoqeri(m[4] || "any", lang) });
      } else if ((m = line.match(/^\s*export\s+class\s+([A-Za-z0-9_$]+)/))) {
        classes.push({ name: m[1], line: lineNo });
      } else if ((m = line.match(/^\s*(?:module\.exports\.|exports\.)([A-Za-z0-9_$]+)\s*=\s*(async\s+)?function\s*\(([^)]*)\)/))) {
        const params = splitParams(m[3]).map((p, idx) => ({ name: cleanParamName(p, idx), rawType: "", noqeri: "string", kind: "unknown" }));
        exports.push({ name: m[1], async: !!m[2], line: lineNo, params, returnType: { noqeri: "string", kind: "unknown" } });
      } else if ((m = line.match(/^\s*(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(([^)]*)\)/))) {
        const params = splitParams(m[2]).map((p, idx) => ({ name: cleanParamName(p, idx), rawType: "", noqeri: "string", kind: "unknown" }));
        declaredFns.set(m[1], { name: m[1], async: line.trim().startsWith("async"), line: lineNo, params, returnType: { noqeri: "string", kind: "unknown" } });
      } else if ((m = line.match(/^\s*(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(async\s+)?\(([^)]*)\)\s*=>/))) {
        const params = splitParams(m[3]).map((p, idx) => ({ name: cleanParamName(p, idx), rawType: "", noqeri: "string", kind: "unknown" }));
        declaredFns.set(m[1], { name: m[1], async: !!m[2], line: lineNo, params, returnType: { noqeri: "string", kind: "unknown" } });
      } else if ((m = line.match(/^\s*module\.exports\s*=\s*\{([^}]+)\}/))) {
        for (const key of m[1].split(",")) {
          const id = key.split(":")[0].trim();
          if (id) cjsNamedExports.add(id);
        }
      } else if ((m = line.match(/^\s*module\.exports\s*=\s*([A-Za-z0-9_$]+)\s*;?/))) {
        cjsDefaultExport = m[1];
      }
    } else if (lang === "python") {
      if ((m = line.match(/^(async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)(?:\s*->\s*([^:]+))?\s*:/))) {
        if (!m[2].startsWith("_")) {
          const params = splitParams(m[3]).filter((p) => p !== "self" && p !== "cls").map((p) => {
            const [np, tp] = p.split(":");
            const typeRaw = tp ? tp.split("=")[0].trim() : "";
            return { name: np.split("=")[0].trim(), rawType: typeRaw, ...mapTypeToNoqeri(typeRaw, lang) };
          });
          exports.push({ name: m[2], async: !!m[1], line: lineNo, params, returnType: mapTypeToNoqeri(m[4] || "", lang) });
        }
      } else if ((m = line.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)/))) {
        classes.push({ name: m[1], line: lineNo });
      }
    } else if (lang === "c") {
      if ((m = line.match(/^\s*(?:extern\s+)?(?!if|for|while|switch|return|static)([A-Za-z_][A-Za-z0-9_\s\*]+?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*\{/))) {
        const params = splitParams(m[3]).filter((p) => p !== "void").map((p, idx) => {
          const parts = p.trim().split(/\s+/);
          const name = parts.length > 1 ? parts[parts.length - 1].replace(/^\*+/, "") : `arg${idx}`;
          const rawType = parts.slice(0, -1).join(" ") || p;
          return { name, rawType, ...mapTypeToNoqeri(rawType, lang) };
        });
        exports.push({ name: m[2], line: lineNo, params, returnType: mapTypeToNoqeri(m[1], lang) });
      }
    } else if (lang === "go") {
      if ((m = line.match(/^func\s+([A-Z][A-Za-z0-9_]*)\s*\(([^)]*)\)(?:\s*\(?([^{]+)\)?)?\s*\{/))) {
        const params = splitParams(m[2]).map((p) => {
          const parts = p.trim().split(/\s+/);
          return { name: parts[0], rawType: parts[1] || "", ...mapTypeToNoqeri(parts[1] || "", lang) };
        });
        exports.push({ name: m[1], line: lineNo, params, returnType: mapTypeToNoqeri(m[3] || "void", lang) });
      }
    } else if (lang === "ruby") {
      if ((m = line.match(/^\s*def\s+(?:self\.)?([A-Za-z_][A-Za-z0-9_?!]*)(?:\(([^)]*)\))?/))) {
        const params = splitParams(m[2] || "").map((p) => ({ name: p.replace(/^[*&]/, "").split("=")[0].trim(), rawType: "", noqeri: "string", kind: "unknown" }));
        exports.push({ name: m[1], line: lineNo, params, returnType: { noqeri: "string", kind: "unknown" } });
      }
    } else if (lang === "java" || lang === "kotlin") {
      if ((m = line.match(/^\s*(?:public\s+)?static\s+([A-Za-z0-9_<>\[\]]+)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/)) ||
          (lang === "kotlin" && (m = line.match(/^\s*fun\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)(?:\s*:\s*([A-Za-z0-9_<>?]+))?/)))) {
        const isKt = lang === "kotlin" && line.includes("fun ");
        const fnName = isKt ? m[1] : m[2];
        const rawRet = isKt ? (m[3] || "Unit") : m[1];
        const rawParams = isKt ? m[2] : m[3];
        const params = splitParams(rawParams).map((p) => {
          if (p.includes(":")) {
            const [np, tp] = p.split(":");
            return { name: np.trim(), rawType: tp.trim(), ...mapTypeToNoqeri(tp.trim(), lang) };
          }
          const parts = p.trim().split(/\s+/);
          return { name: parts[parts.length - 1], rawType: parts.slice(0, -1).join(" "), ...mapTypeToNoqeri(parts.slice(0, -1).join(" "), lang) };
        });
        exports.push({ name: fnName, line: lineNo, params, returnType: mapTypeToNoqeri(rawRet, lang) });
      }
    } else if (lang === "csharp") {
      if ((m = line.match(/^\s*public\s+static\s+(?:unsafe\s+)?([A-Za-z0-9_<>\[\]?]+)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/))) {
        const params = splitParams(m[3]).map((p) => {
          const parts = p.trim().split(/\s+/);
          const rawType = parts.slice(0, -1).join(" ");
          return { name: parts[parts.length - 1].split("=")[0], rawType, ...mapTypeToNoqeri(rawType, lang) };
        });
        exports.push({ name: m[2], line: lineNo, params, returnType: mapTypeToNoqeri(m[1], lang) });
      }
    } else if (lang === "php") {
      if ((m = line.match(/^\s*(?:public\s+static\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)(?:\s*:\s*([?A-Za-z0-9_|]+))?/))) {
        const params = splitParams(m[2]).map((p) => {
          const cleaned = p.replace(/\$+/g, "");
          const parts = cleaned.trim().split(/\s+/);
          const hasType = parts.length >= 2 && !parts[0].includes("=");
          const rawType = hasType ? parts[0] : "";
          const name = (hasType ? parts[1] : parts[0]).split("=")[0];
          return { name, rawType, ...mapTypeToNoqeri(rawType, lang) };
        });
        exports.push({ name: m[1], line: lineNo, params, returnType: mapTypeToNoqeri(m[3] || "", lang) });
      }
    } else if (lang === "powershell") {
      if ((m = line.match(/^\s*function\s+([A-Za-z_][A-Za-z0-9_-]*)/i))) {
        exports.push({ name: m[1], line: lineNo, params: [], returnType: { noqeri: "string", kind: "unknown" } });
      }
    } else if (lang === "swift") {
      if ((m = line.match(/^\s*(?:public\s+)?func\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)(?:\s*(?:throws\s*)?->\s*([^\s{]+))?/))) {
        const params = splitParams(m[2]).map((p) => {
          const [lp, tp] = p.split(":");
          const name = lp.trim().split(/\s+/).pop();
          return { name, rawType: (tp || "").trim(), ...mapTypeToNoqeri((tp || "").trim(), lang) };
        });
        exports.push({ name: m[1], line: lineNo, params, returnType: mapTypeToNoqeri(m[3] || "Void", lang) });
      }
    }
  }
  if (lang === "javascript" || lang === "typescript") {
    for (const id of cjsNamedExports) {
      if (declaredFns.has(id) && !exports.some((e) => e.name === id)) {
        exports.push(declaredFns.get(id));
      }
    }
    if (cjsDefaultExport && declaredFns.has(cjsDefaultExport) && !exports.some((e) => e.name === cjsDefaultExport)) {
      exports.push(declaredFns.get(cjsDefaultExport));
    }
  }
  return { exports, classes, risks, loc: lines.length };
}

export function analyzeRepo(root, opts = {}) {
  const absRoot = path.resolve(root);
  const lang = normalizeLanguage(opts.lang) || detectLanguage(absRoot);
  const info = LANGUAGE_INFO[lang] || LANGUAGE_INFO.typescript;
  const files = walkFiles(absRoot, { exts: info.exts });
  const units = [];
  const allRisks = [];

  for (const filePath of files) {
    const rel = path.relative(absRoot, filePath);
    if (!opts.include && /^(test|tests|spec|__tests__|docs|examples|demo|benchmark)\b/i.test(rel)) continue;
    const sym = extractSourceSymbols(filePath, lang);
    const rawText = fs.readFileSync(filePath, "utf8");
    const routes = [];
    for (const m of rawText.matchAll(/\b(?:app|router)\.(get|post|put|patch|delete)\(\s*["'`]([^"'`]+)["'`]/g)) {
      routes.push({ method: m[1].toUpperCase(), path: m[2] });
    }
    const isJsxUi = /\.(jsx|tsx)$/i.test(rel) || /\breturn\s*\(\s*</.test(rawText);
    allRisks.push(...sym.risks.map((r) => ({ ...r, file: path.relative(absRoot, r.file) })));
    if (sym.exports.length > 0 || sym.classes.length > 0 || routes.length > 0) {
      const pureBonus = isJsxUi ? -5 : 15;
      units.push({
        id: rel.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase(),
        path: rel,
        language: lang,
        bridge: isJsxUi ? "web-contract" : (opts.kind || info.bridge),
        supports_batch: !isJsxUi && info.batch,
        ui_component: isJsxUi,
        routes,
        exports: sym.exports,
        classes: sym.classes,
        loc: sym.loc,
        score: sym.exports.length * 10 + routes.length * 8 - sym.risks.length * 5 + pureBonus,
      });
    }
  }
  units.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  const pkgJson = fs.existsSync(path.join(absRoot, "package.json"))
    ? JSON.parse(fs.readFileSync(path.join(absRoot, "package.json"), "utf8"))
    : null;
  const hasServer = units.some((u) => u.routes.length > 0);
  const firstCallable = units.find((u) => !u.ui_component && u.exports.length > 0) || units[0];
  return {
    root: absRoot,
    language: lang,
    shape: opts.wholeApp ? (hasServer ? "server" : (pkgJson?.bin ? "cli" : "library")) : "units",
    units,
    routes_count: units.reduce((acc, u) => acc + u.routes.length, 0),
    start_here: firstCallable ? { unit: firstCallable.id, path: firstCallable.path, bridge: firstCallable.bridge, exports: firstCallable.exports.map((e) => e.name) } : null,
    risks: allRisks,
    waves: units.map((u, idx) => ({ wave: idx + 1, unit: u.id, path: u.path, bridge: u.bridge })),
  };
}
