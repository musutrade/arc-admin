#!/usr/bin/env node

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PAGES_REL_PATH = join("frontend", "src", "app", "pages");
const TARGET_EXTENSIONS = new Set([".ts", ".scss"]);

/**
 * 去除行/块注释同时保留换行符与字符串字面量，确保行号精确且不误报注释内容。
 * 单双引号字符串在遇到未转义换行时自动结束，避免正则字面量中的孤立引号影响后续行。
 */
export function stripCommentsPreservingLines(source, ext) {
  let out = "";
  let i = 0;
  let quote = null;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote || (ch === "\n" && quote !== "`")) {
        quote = null;
      }
      i += 1;
      continue;
    }

    if (ch === "'" || ch === '"' || (ext === ".ts" && ch === "`")) {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "/" && next === "/") {
      out += "  ";
      i += 2;
      while (i < source.length && source[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < source.length) {
        if (source[i] === "*" && source[i + 1] === "/") {
          out += "  ";
          i += 2;
          break;
        }
        out += source[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function lineNumberAt(source, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (source[i] === "\n") {
      line += 1;
    }
  }
  return line;
}

/**
 * 从单个 .ts / .scss 文件内容提取全部相对路径引用（保留 1-based 行号）。
 */
export function extractRelativeSpecifiers(source, ext) {
  const cleaned = stripCommentsPreservingLines(source, ext);
  const results = [];
  const seen = new Set();

  const record = (specifier, matchIndex) => {
    const line = lineNumberAt(cleaned, matchIndex);
    const key = `${line}:${matchIndex}:${specifier}`;
    if (!seen.has(key)) {
      seen.add(key);
      results.push({ specifier, line });
    }
  };

  if (ext === ".ts") {
    const patterns = [
      /\bfrom\s*(['"])(\.\.?(?:\/[^'"]*)?)\1/g,
      /\bimport\s+(['"])(\.\.?(?:\/[^'"]*)?)\1/g,
      /\bimport\s*\(\s*(['"])(\.\.?(?:\/[^'"]*)?)\1/g,
    ];
    for (const pattern of patterns) {
      for (const match of cleaned.matchAll(pattern)) {
        record(match[2], match.index);
      }
    }
  } else if (ext === ".scss") {
    for (const match of cleaned.matchAll(/@(?:use|forward)\s+(['"])(\.\.?(?:\/[^'"]*)?)\1/g)) {
      record(match[2], match.index);
    }
    for (const stmt of cleaned.matchAll(/@import\s+([^;]+)(?:;|$)/g)) {
      const body = stmt[1];
      const bodyOffset = stmt.index + stmt[0].indexOf(body);
      for (const item of body.matchAll(/(['"])(\.\.?(?:\/[^'"]*)?)\1/g)) {
        record(item[2], bodyOffset + item.index);
      }
    }
  }

  results.sort((a, b) => a.line - b.line);
  return results;
}

function collectFiles(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(fullPath, files);
    } else if (entry.isFile() && TARGET_EXTENSIONS.has(extname(entry.name))) {
      files.push(fullPath);
    }
  }
  return files;
}

function toPosixPath(filePath) {
  return filePath.split(sep).join("/");
}

/**
 * 校验单个文件相对于 pagesRoot 的全部引用是否越界进入兄弟业务目录。
 */
export function checkFileBoundaries(filePath, source, rootDir = DEFAULT_ROOT) {
  const pagesRoot = resolve(rootDir, PAGES_REL_PATH);
  const relSource = relative(pagesRoot, filePath);
  if (!relSource || relSource.startsWith("..") || isAbsolute(relSource)) {
    return [];
  }

  const sourceParts = relSource.split(sep);
  if (sourceParts.length < 2) {
    return [];
  }
  const sourceFeature = sourceParts[0];
  const ext = extname(filePath);
  const specifiers = extractRelativeSpecifiers(source, ext);
  const violations = [];

  for (const { specifier, line } of specifiers) {
    const resolvedTarget = resolve(dirname(filePath), specifier);
    const relTarget = relative(pagesRoot, resolvedTarget);
    if (!relTarget || relTarget === ".." || relTarget.startsWith(`..${sep}`) || isAbsolute(relTarget)) {
      continue;
    }

    const targetFeature = relTarget.split(sep)[0];
    if (targetFeature && targetFeature !== sourceFeature) {
      violations.push({
        file: toPosixPath(relative(rootDir, filePath)),
        line,
        specifier,
        sourceFeature,
        targetFeature,
      });
    }
  }

  return violations;
}

/**
 * 扫描 <rootDir>/frontend/src/app/pages 下全部 .ts 与 .scss 文件，返回跨业务页引用违规列表。
 */
export function checkPagesBoundaries(rootDir = DEFAULT_ROOT) {
  const resolvedRoot = resolve(rootDir);
  const pagesRoot = resolve(resolvedRoot, PAGES_REL_PATH);
  if (!existsSync(pagesRoot)) {
    return { scannedFiles: 0, violations: [] };
  }

  const files = collectFiles(pagesRoot).sort();
  const violations = [];
  for (const filePath of files) {
    const source = readFileSync(filePath, "utf8");
    violations.push(...checkFileBoundaries(filePath, source, resolvedRoot));
  }

  return { scannedFiles: files.length, violations };
}

function parseRootArg(argv) {
  let rootDir = DEFAULT_ROOT;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") {
      const value = argv[i + 1];
      if (!value) {
        throw new Error("--root 缺少目录参数");
      }
      rootDir = resolve(value);
      i += 1;
    } else if (arg.startsWith("--root=")) {
      const value = arg.slice("--root=".length);
      if (!value) {
        throw new Error("--root 缺少目录参数");
      }
      rootDir = resolve(value);
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }
  return rootDir;
}

function main() {
  const rootDir = parseRootArg(process.argv.slice(2));
  const { scannedFiles, violations } = checkPagesBoundaries(rootDir);

  if (violations.length > 0) {
    console.error(`前端业务页跨目录边界检查失败（发现 ${violations.length} 处违规）:`);
    for (const v of violations) {
      console.error(
        `  - ${v.file}:${v.line} [${v.sourceFeature} -> ${v.targetFeature}] ${v.specifier}`,
      );
    }
    console.error(
      "请将跨页面复用的基础组件移至 frontend/src/app/shared/ui/，或将平台级共享弹窗/辅助模块移至 frontend/src/app/core/。",
    );
    process.exit(1);
  }

  console.log(`前端业务页边界检查通过（已扫描 ${scannedFiles} 个文件，0 违规）`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
