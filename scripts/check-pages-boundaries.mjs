#!/usr/bin/env node

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PAGES_REL_PATH = join("frontend", "src", "app", "pages");
const TARGET_EXTENSIONS = new Set([".ts", ".scss"]);

const requireFromFrontend = createRequire(join(DEFAULT_ROOT, "frontend", "package.json"));
const ts = requireFromFrontend("typescript");

function isRelativeSpecifier(specifier) {
  return (
    specifier === "." ||
    specifier === ".." ||
    specifier.startsWith("./") ||
    specifier.startsWith("../")
  );
}

/**
 * 使用 TypeScript AST 提取 .ts 文件中全部真实相对路径引用：
 * - import / export ... from '...'
 * - 副作用 import '...'
 * - 动态 import('...') 与无插值静态模板 import(`...`)
 * - import type(...) 与 import x = require('...')
 * 严格区分代码位置、注释与普通字符串字面量，不误报字符串中的示例文本。
 */
function extractTsRelativeSpecifiers(source, filePath) {
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, false);
  const results = [];

  const recordLiteral = (node) => {
    if (!node || !ts.isStringLiteralLike(node)) {
      return;
    }
    const specifier = node.text;
    if (!isRelativeSpecifier(specifier)) {
      return;
    }
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    results.push({ specifier, line: line + 1 });
  };

  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      recordLiteral(node.moduleSpecifier);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      recordLiteral(node.moduleSpecifier);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0
    ) {
      recordLiteral(node.arguments[0]);
    } else if (ts.isExternalModuleReference(node)) {
      recordLiteral(node.expression);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      recordLiteral(node.argument.literal);
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  results.sort((a, b) => a.line - b.line);
  return results;
}

function readQuotedString(source, startIndex) {
  const quote = source[startIndex];
  let i = startIndex + 1;
  let value = "";
  let lineDelta = 0;

  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\" && i + 1 < source.length) {
      value += source[i + 1];
      if (source[i + 1] === "\n") {
        lineDelta += 1;
      }
      i += 2;
      continue;
    }
    if (ch === "\n") {
      lineDelta += 1;
    }
    if (ch === quote) {
      return { value, nextIndex: i + 1, lineDelta };
    }
    value += ch;
    i += 1;
  }

  return { value, nextIndex: i, lineDelta };
}

function skipWhitespaceAndComments(source, startIndex, startLine) {
  let i = startIndex;
  let line = startLine;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === " " || ch === "\t" || ch === "\r") {
      i += 1;
    } else if (ch === "\n") {
      line += 1;
      i += 1;
    } else if (ch === "/" && next === "/") {
      i += 2;
      while (i < source.length && source[i] !== "\n") {
        i += 1;
      }
    } else if (ch === "/" && next === "*") {
      i += 2;
      while (i < source.length) {
        if (source[i] === "*" && source[i + 1] === "/") {
          i += 2;
          break;
        }
        if (source[i] === "\n") {
          line += 1;
        }
        i += 1;
      }
    } else {
      break;
    }
  }

  return { nextIndex: i, line };
}

/**
 * 词法扫描 .scss 文件，仅在真实代码位置提取 @use / @forward / @import 相对路径，
 * 跳过注释及普通属性值字符串（例如 content: "@use '../roles/foo'"）。
 */
function extractScssRelativeSpecifiers(source) {
  const results = [];
  let i = 0;
  let line = 1;

  while (i < source.length) {
    const skipped = skipWhitespaceAndComments(source, i, line);
    i = skipped.nextIndex;
    line = skipped.line;
    if (i >= source.length) {
      break;
    }

    const ch = source[i];
    if (ch === "'" || ch === '"') {
      const str = readQuotedString(source, i);
      i = str.nextIndex;
      line += str.lineDelta;
      continue;
    }

    if (ch === "@") {
      let end = i + 1;
      while (end < source.length && /[A-Za-z-]/.test(source[end])) {
        end += 1;
      }
      const directive = source.slice(i + 1, end);
      if (directive === "use" || directive === "forward") {
        const afterDirective = skipWhitespaceAndComments(source, end, line);
        i = afterDirective.nextIndex;
        line = afterDirective.line;
        if (source[i] === "'" || source[i] === '"') {
          const strLine = line;
          const str = readQuotedString(source, i);
          if (isRelativeSpecifier(str.value)) {
            results.push({ specifier: str.value, line: strLine });
          }
          i = str.nextIndex;
          line += str.lineDelta;
        }
        continue;
      }
      if (directive === "import") {
        i = end;
        while (i < source.length && source[i] !== ";") {
          const innerSkipped = skipWhitespaceAndComments(source, i, line);
          i = innerSkipped.nextIndex;
          line = innerSkipped.line;
          if (i >= source.length || source[i] === ";") {
            break;
          }
          if (source[i] === "'" || source[i] === '"') {
            const strLine = line;
            const str = readQuotedString(source, i);
            if (isRelativeSpecifier(str.value)) {
              results.push({ specifier: str.value, line: strLine });
            }
            i = str.nextIndex;
            line += str.lineDelta;
          } else {
            if (source[i] === "\n") {
              line += 1;
            }
            i += 1;
          }
        }
        continue;
      }
    }

    if (ch === "\n") {
      line += 1;
    }
    i += 1;
  }

  results.sort((a, b) => a.line - b.line);
  return results;
}

/**
 * 从单个 .ts / .scss 文件内容提取全部相对路径引用（保留 1-based 行号）。
 */
export function extractRelativeSpecifiers(source, ext, filePath = `virtual${ext}`) {
  if (ext === ".ts") {
    return extractTsRelativeSpecifiers(source, filePath);
  }
  if (ext === ".scss") {
    return extractScssRelativeSpecifiers(source);
  }
  return [];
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
  const specifiers = extractRelativeSpecifiers(source, ext, filePath);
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
