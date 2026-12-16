#!/usr/bin/env node

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_MAX_CRAP = 10;

const require = createRequire(import.meta.url);

export function computeCrap(complexity, coverage) {
  const uncovered = 1 - coverage;
  return complexity * complexity * uncovered * uncovered * uncovered + complexity;
}

function collectFiles(dir, predicate, results = []) {
  if (!existsSync(dir)) {
    return results;
  }
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      collectFiles(full, predicate, results);
    } else if (predicate(full)) {
      results.push(full);
    }
  }
  return results.sort();
}

function loadTypeScript() {
  return require(join(ROOT, "frontend/node_modules/typescript/lib/typescript.js"));
}

export function analyzeTypeScriptSource(filename, text, ts = loadTypeScript()) {
  const source = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const decisions = new Set([
    ts.SyntaxKind.IfStatement,
    ts.SyntaxKind.ConditionalExpression,
    ts.SyntaxKind.ForStatement,
    ts.SyntaxKind.ForInStatement,
    ts.SyntaxKind.ForOfStatement,
    ts.SyntaxKind.WhileStatement,
    ts.SyntaxKind.DoStatement,
    ts.SyntaxKind.CatchClause,
    ts.SyntaxKind.CaseClause,
  ]);
  const logical = new Set([
    ts.SyntaxKind.AmpersandAmpersandToken,
    ts.SyntaxKind.BarBarToken,
    ts.SyntaxKind.QuestionQuestionToken,
    ts.SyntaxKind.AmpersandAmpersandEqualsToken,
    ts.SyntaxKind.BarBarEqualsToken,
    ts.SyntaxKind.QuestionQuestionEqualsToken,
  ]);
  const callable = (node) => ts.isFunctionLike(node) && node.body !== undefined;

  function calcComplexity(fn) {
    let cc = 1;
    function visit(node) {
      if (node !== fn && callable(node)) {
        return;
      }
      if (decisions.has(node.kind)) {
        cc += 1;
      }
      if (ts.isBinaryExpression(node) && logical.has(node.operatorToken.kind)) {
        cc += 1;
      }
      if (node.questionDotToken) {
        cc += 1;
      }
      if ((ts.isParameter(node) || ts.isBindingElement(node)) && node.initializer) {
        cc += 1;
      }
      ts.forEachChild(node, visit);
    }
    visit(fn);
    return cc;
  }

  function nameOf(node, parents) {
    const own = node.name ? node.name.getText(source) : null;
    if (own) {
      return parents.length ? `${parents.join(".")}.${own}` : own;
    }
    if (ts.isConstructorDeclaration(node)) {
      return parents.length ? `${parents.join(".")}.constructor` : "constructor";
    }
    const parent = node.parent;
    if (parent && (ts.isVariableDeclaration(parent) || ts.isPropertyDeclaration(parent)) && parent.name) {
      const label = parent.name.getText(source);
      return parents.length ? `${parents.join(".")}.${label}` : label;
    }
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    const prefix = parents.length ? `${parents.join(".")}.` : "";
    return `${prefix}<anonymous>@${line}`;
  }

  const functions = [];
  function walk(node, parents) {
    let nextParents = parents;
    if ((ts.isClassDeclaration(node) || ts.isClassExpression(node)) && node.name) {
      nextParents = [...parents, node.name.getText(source)];
    }
    if (callable(node)) {
      const startLine = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      const endLine = source.getLineAndCharacterOfPosition(node.end).line + 1;
      const bodyStartLine = source.getLineAndCharacterOfPosition(node.body.getStart(source)).line + 1;
      functions.push({
        name: nameOf(node, parents),
        startLine,
        bodyStartLine,
        endLine,
        complexity: calcComplexity(node),
      });
    }
    ts.forEachChild(node, (child) => walk(child, nextParents));
  }
  walk(source, []);
  return functions;
}

export function extractIstanbulLines(coverageJson) {
  const byFile = new Map();
  for (const [filePath, entry] of Object.entries(coverageJson)) {
    const lines = new Map();
    const statements = entry.statementMap ?? {};
    const counts = entry.s ?? {};
    for (const [id, loc] of Object.entries(statements)) {
      const line = loc.start.line;
      const hit = (counts[id] ?? 0) > 0;
      lines.set(line, Boolean(lines.get(line)) || hit);
    }
    byFile.set(resolve(filePath), lines);
  }
  return byFile;
}

function tokenizeRust(source) {
  const tokens = [];
  let i = 0;
  let line = 1;
  const len = source.length;

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === "\n") {
      line += 1;
      i += 1;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r") {
      i += 1;
      continue;
    }
    // Line comment
    if (ch === "/" && next === "/") {
      while (i < len && source[i] !== "\n") {
        i += 1;
      }
      continue;
    }
    // Nested block comment
    if (ch === "/" && next === "*") {
      let depth = 1;
      i += 2;
      while (i < len && depth > 0) {
        if (source[i] === "\n") {
          line += 1;
          i += 1;
        } else if (source[i] === "/" && source[i + 1] === "*") {
          depth += 1;
          i += 2;
        } else if (source[i] === "*" && source[i + 1] === "/") {
          depth -= 1;
          i += 2;
        } else {
          i += 1;
        }
      }
      continue;
    }
    // Raw string: r#"..."# or br#"..."#
    if (
      (ch === "r" && (next === '"' || next === "#")) ||
      (ch === "b" && next === "r" && (source[i + 2] === '"' || source[i + 2] === "#"))
    ) {
      const startLine = line;
      let j = ch === "b" ? i + 2 : i + 1;
      let hashes = 0;
      while (j < len && source[j] === "#") {
        hashes += 1;
        j += 1;
      }
      if (j < len && source[j] === '"') {
        j += 1;
        const closer = `"${"#".repeat(hashes)}`;
        while (j < len) {
          if (source.startsWith(closer, j)) {
            j += closer.length;
            break;
          }
          if (source[j] === "\n") {
            line += 1;
          }
          j += 1;
        }
        tokens.push({ type: "string", value: '""', line: startLine });
        i = j;
        continue;
      }
    }
    // Byte string b"..."
    if (ch === "b" && next === '"') {
      const startLine = line;
      i += 2;
      while (i < len && source[i] !== '"') {
        if (source[i] === "\\") {
          i += 2;
        } else {
          if (source[i] === "\n") line += 1;
          i += 1;
        }
      }
      i += 1;
      tokens.push({ type: "string", value: '""', line: startLine });
      continue;
    }
    // Normal string "..."
    if (ch === '"') {
      const startLine = line;
      i += 1;
      while (i < len && source[i] !== '"') {
        if (source[i] === "\\") {
          if (source[i + 1] === "\n") line += 1;
          i += 2;
        } else {
          if (source[i] === "\n") line += 1;
          i += 1;
        }
      }
      i += 1;
      tokens.push({ type: "string", value: '""', line: startLine });
      continue;
    }
    // Char literal vs lifetime
    if (ch === "'") {
      if (next === "\\") {
        i += 2;
        while (i < len && source[i] !== "'" && source[i] !== "\n") i += 1;
        if (source[i] === "'") i += 1;
        tokens.push({ type: "char", value: "'x'", line });
        continue;
      }
      if (i + 2 < len && source[i + 2] === "'") {
        i += 3;
        tokens.push({ type: "char", value: "'x'", line });
        continue;
      }
      // Lifetime token: 'ident
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_]/.test(source[j])) j += 1;
      tokens.push({ type: "lifetime", value: source.slice(i, j), line });
      i = j;
      continue;
    }
    // Identifiers & keywords
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_]/.test(source[j])) j += 1;
      const value = source.slice(i, j);
      tokens.push({ type: "ident", value, line });
      i = j;
      continue;
    }
    // Numbers
    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_.]/.test(source[j])) j += 1;
      tokens.push({ type: "number", value: source.slice(i, j), line });
      i = j;
      continue;
    }
    // Multi-char operators
    const two = source.slice(i, i + 2);
    if (["&&", "||", "=>", "->", "::", "==", "!=", "<=", ">="].includes(two)) {
      tokens.push({ type: "punct", value: two, line });
      i += 2;
      continue;
    }
    tokens.push({ type: "punct", value: ch, line });
    i += 1;
  }
  return tokens;
}

function findMatchingDelimiter(tokens, openIdx, openChar, closeChar) {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i += 1) {
    if (tokens[i].value === openChar) depth += 1;
    else if (tokens[i].value === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseAttributesBefore(tokens, idx) {
  // Walk backwards over contiguous #[...] attributes immediately preceding idx (ignoring pub/async/const/unsafe)
  let cur = idx - 1;
  while (cur >= 0) {
    const val = tokens[cur].value;
    if (["pub", "async", "const", "unsafe", "extern", "default"].includes(val)) {
      cur -= 1;
      continue;
    }
    if (val === ")" && cur > 0) {
      // pub(crate) or extern "C"
      let open = cur;
      let d = 0;
      while (open >= 0) {
        if (tokens[open].value === ")") d += 1;
        else if (tokens[open].value === "(") {
          d -= 1;
          if (d === 0) break;
        }
        open -= 1;
      }
      if (open > 0 && tokens[open - 1].value === "pub") {
        cur = open - 2;
        continue;
      }
      break;
    }
    if (tokens[cur].type === "string" && cur > 0 && tokens[cur - 1].value === "extern") {
      cur -= 2;
      continue;
    }
    break;
  }

  const attrs = [];
  while (cur >= 0 && tokens[cur].value === "]") {
    let open = cur;
    let d = 0;
    while (open >= 0) {
      if (tokens[open].value === "]") d += 1;
      else if (tokens[open].value === "[") {
        d -= 1;
        if (d === 0) break;
      }
      open -= 1;
    }
    if (open > 0 && tokens[open - 1].value === "#") {
      const text = tokens
        .slice(open + 1, cur)
        .map((t) => t.value)
        .join("");
      attrs.push(text);
      cur = open - 2;
    } else {
      break;
    }
  }
  return attrs;
}

function isTestAttribute(attrs) {
  return attrs.some(
    (attr) =>
      attr === "cfg(test)" ||
      attr === "test" ||
      attr.endsWith("::test") ||
      attr.includes("tokio::test") ||
      attr.includes("cfg(all(test"),
  );
}

function countRustBodyComplexity(tokens, openBraceIdx, closeBraceIdx, nestedRanges) {
  let cc = 1;
  const inNested = (idx) => nestedRanges.some(([s, e]) => idx >= s && idx <= e);

  // Track match blocks so we can count (arms - 1) per match expression.
  const matchStack = [];
  let braceDepth = 0;

  for (let i = openBraceIdx + 1; i < closeBraceIdx; i += 1) {
    if (inNested(i)) continue;
    const tok = tokens[i];
    const next = tokens[i + 1];

    if (tok.value === "{") {
      braceDepth += 1;
      continue;
    }
    if (tok.value === "}") {
      if (matchStack.length > 0 && matchStack[matchStack.length - 1].depth === braceDepth) {
        const finished = matchStack.pop();
        if (finished.arms > 1) {
          cc += finished.arms - 1;
        }
      }
      braceDepth -= 1;
      continue;
    }

    if (tok.type === "ident" && (tok.value === "if" || tok.value === "for" || tok.value === "while")) {
      cc += 1;
      continue;
    }
    if (tok.type === "ident" && tok.value === "match") {
      // Find the opening '{' of this match expression (at current braceDepth + 1)
      let j = i + 1;
      let paren = 0;
      let bracket = 0;
      while (j < closeBraceIdx) {
        const v = tokens[j].value;
        if (v === "(") paren += 1;
        else if (v === ")") paren -= 1;
        else if (v === "[") bracket += 1;
        else if (v === "]") bracket -= 1;
        else if (v === "{" && paren === 0 && bracket === 0) {
          matchStack.push({ depth: braceDepth + 1, arms: 0 });
          break;
        }
        j += 1;
      }
      continue;
    }
    if (tok.value === "=>" && matchStack.length > 0) {
      const top = matchStack[matchStack.length - 1];
      if (braceDepth === top.depth) {
        top.arms += 1;
      }
      continue;
    }
    if (tok.value === "&&" || tok.value === "||") {
      cc += 1;
      continue;
    }
    if (tok.value === "?") {
      // Exclude `?Sized` trait bound
      if (!(next && next.type === "ident" && next.value === "Sized")) {
        cc += 1;
      }
      continue;
    }
    if (tok.type === "ident" && tok.value === "matches" && next && next.value === "!") {
      cc += 1;
      continue;
    }
    // let ... else { ... }
    if (tok.type === "ident" && tok.value === "let") {
      let j = i + 1;
      let p = 0;
      let b = 0;
      let br = 0;
      while (j < closeBraceIdx) {
        const v = tokens[j].value;
        if (v === "(") p += 1;
        else if (v === ")") p -= 1;
        else if (v === "[") b += 1;
        else if (v === "]") b -= 1;
        else if (v === "{") br += 1;
        else if (v === "}") br -= 1;
        else if (v === ";" && p === 0 && b === 0 && br === 0) break;
        else if (
          v === "else" &&
          p === 0 &&
          b === 0 &&
          br === 0 &&
          tokens[j + 1] &&
          tokens[j + 1].value === "{"
        ) {
          cc += 1;
          break;
        }
        j += 1;
      }
    }
  }
  return cc;
}

export function analyzeRustSource(filename, source) {
  const tokens = tokenizeRust(source);
  const functions = [];

  function scanRange(startIdx, endIdx, scopePrefix) {
    let i = startIdx;
    while (i < endIdx) {
      const tok = tokens[i];

      // Skip #[cfg(test)] mod ... { ... }
      if (tok.type === "ident" && tok.value === "mod") {
        const attrs = parseAttributesBefore(tokens, i);
        let j = i + 1;
        while (j < endIdx && tokens[j].value !== "{" && tokens[j].value !== ";") j += 1;
        if (j < endIdx && tokens[j].value === "{") {
          const close = findMatchingDelimiter(tokens, j, "{", "}");
          if (close !== -1) {
            if (!isTestAttribute(attrs)) {
              const modName = tokens[i + 1]?.type === "ident" ? tokens[i + 1].value : "mod";
              scanRange(j + 1, close, scopePrefix ? `${scopePrefix}::${modName}` : modName);
            }
            i = close + 1;
            continue;
          }
        }
      }

      // Track impl Type { ... } for qualified method names
      if (tok.type === "ident" && tok.value === "impl") {
        const attrs = parseAttributesBefore(tokens, i);
        let j = i + 1;
        let angle = 0;
        let paren = 0;
        while (j < endIdx) {
          const v = tokens[j].value;
          if (v === "<") angle += 1;
          else if (v === ">") angle = Math.max(0, angle - 1);
          else if (v === "(") paren += 1;
          else if (v === ")") paren = Math.max(0, paren - 1);
          else if (v === "{" && angle === 0 && paren === 0) break;
          j += 1;
        }
        if (j < endIdx && tokens[j].value === "{") {
          const close = findMatchingDelimiter(tokens, j, "{", "}");
          if (close !== -1) {
            if (!isTestAttribute(attrs)) {
              // Extract target type identifier right before `where` or `{`
              let typeName = "";
              let k = i + 1;
              while (k < j && tokens[k].value !== "where") {
                if (tokens[k].type === "ident" && tokens[k].value !== "for") {
                  typeName = tokens[k].value;
                }
                k += 1;
              }
              const nextScope = typeName
                ? scopePrefix
                  ? `${scopePrefix}::${typeName}`
                  : typeName
                : scopePrefix;
              scanRange(j + 1, close, nextScope);
            }
            i = close + 1;
            continue;
          }
        }
      }

      // Function item: fn <name>(...) { ... }
      if (tok.type === "ident" && tok.value === "fn" && tokens[i + 1]?.type === "ident") {
        const attrs = parseAttributesBefore(tokens, i);
        const fnName = tokens[i + 1].value;
        const startLine = tok.line;
        // Find parameter list '(' and matching ')'
        let j = i + 2;
        while (j < endIdx && tokens[j].value !== "(" && tokens[j].value !== ";") j += 1;
        if (j >= endIdx || tokens[j].value !== "(") {
          i += 1;
          continue;
        }
        const closeParen = findMatchingDelimiter(tokens, j, "(", ")");
        if (closeParen === -1) {
          i += 1;
          continue;
        }
        let bodyOpen = closeParen + 1;
        while (bodyOpen < endIdx && tokens[bodyOpen].value !== "{" && tokens[bodyOpen].value !== ";") {
          bodyOpen += 1;
        }
        if (bodyOpen >= endIdx || tokens[bodyOpen].value === ";") {
          i = bodyOpen + 1;
          continue;
        }
        const bodyClose = findMatchingDelimiter(tokens, bodyOpen, "{", "}");
        if (bodyClose === -1) {
          i += 1;
          continue;
        }
        if (!isTestAttribute(attrs)) {
          const nestedStart = functions.length;
          const qualified = scopePrefix ? `${scopePrefix}::${fnName}` : fnName;
          // Discover nested functions inside body so their token ranges aren't double-counted
          const nestedTokenRanges = [];
          let scan = bodyOpen + 1;
          while (scan < bodyClose) {
            if (tokens[scan].type === "ident" && tokens[scan].value === "fn" && tokens[scan + 1]?.type === "ident") {
              let p = scan + 2;
              while (p < bodyClose && tokens[p].value !== "(" && tokens[p].value !== ";") p += 1;
              if (p < bodyClose && tokens[p].value === "(") {
                const cp = findMatchingDelimiter(tokens, p, "(", ")");
                let bo = cp !== -1 ? cp + 1 : bodyClose;
                while (bo < bodyClose && tokens[bo].value !== "{" && tokens[bo].value !== ";") bo += 1;
                if (bo < bodyClose && tokens[bo].value === "{") {
                  const bc = findMatchingDelimiter(tokens, bo, "{", "}");
                  if (bc !== -1) {
                    nestedTokenRanges.push([scan, bc]);
                    scanRange(scan, bc + 1, qualified);
                    scan = bc + 1;
                    continue;
                  }
                }
              }
            }
            scan += 1;
          }
          const complexity = countRustBodyComplexity(tokens, bodyOpen, bodyClose, nestedTokenRanges);
          functions.splice(nestedStart, 0, {
            name: qualified,
            startLine,
            bodyStartLine: tokens[bodyOpen].line,
            endLine: tokens[bodyClose].line,
            complexity,
          });
        }
        i = bodyClose + 1;
        continue;
      }

      i += 1;
    }
  }

  scanRange(0, tokens.length, "");
  return functions;
}

export function extractLlvmLines(llvmJson) {
  const byFile = new Map();
  const files = llvmJson?.data?.[0]?.files ?? [];
  for (const file of files) {
    const lines = new Map();
    const segments = file.segments ?? [];
    for (let i = 0; i < segments.length; i += 1) {
      const [startLine, , count, hasCount, , isGap] = segments[i];
      if (!hasCount || isGap) {
        continue;
      }
      const nextLine = i + 1 < segments.length ? segments[i + 1][0] : startLine;
      const lastLine = Math.max(startLine, nextLine === startLine ? startLine : nextLine - 1);
      // Record startLine (and any span lines until next segment starts)
      for (let ln = startLine; ln <= lastLine; ln += 1) {
        lines.set(ln, Boolean(lines.get(ln)) || count > 0);
      }
    }
    byFile.set(resolve(file.filename), lines);
  }
  return byFile;
}

export function evaluateFunctions(fileEntries, lineCoverageByFile, maxCrap = DEFAULT_MAX_CRAP) {
  const results = [];
  for (const { filePath, relPath, functions } of fileEntries) {
    const lineMap = lineCoverageByFile.get(resolve(filePath)) ?? null;
    for (let idx = 0; idx < functions.length; idx += 1) {
      const fn = functions[idx];
      // Exclude lines belonging to strictly nested inner functions
      const innerSpans = functions
        .filter(
          (other, otherIdx) =>
            otherIdx !== idx &&
            other.startLine >= fn.startLine &&
            other.endLine <= fn.endLine &&
            (other.startLine > fn.startLine || other.endLine < fn.endLine),
        )
        .map((other) => [other.startLine, other.endLine]);

      let totalLines = 0;
      let coveredLines = 0;
      if (lineMap) {
        for (const [line, hit] of lineMap.entries()) {
          if (line < fn.startLine || line > fn.endLine) continue;
          if (innerSpans.some(([s, e]) => line >= s && line <= e)) continue;
          totalLines += 1;
          if (hit) coveredLines += 1;
        }
      }
      // If file wasn't instrumented at all (0 coverage data), treat executable functions as 0% covered
      const coverage = lineMap === null ? 0 : totalLines === 0 ? 1 : coveredLines / totalLines;
      const crap = Number(computeCrap(fn.complexity, coverage).toFixed(2));
      results.push({
        file: relPath,
        name: fn.name,
        startLine: fn.startLine,
        endLine: fn.endLine,
        complexity: fn.complexity,
        coveredLines,
        totalLines,
        coverage: Number((coverage * 100).toFixed(1)),
        crap,
        passed: crap <= maxCrap,
      });
    }
  }
  results.sort((a, b) => b.crap - a.crap || b.complexity - a.complexity || a.file.localeCompare(b.file));
  return results;
}

function parseArgs(argv) {
  const args = { component: "all", maxCrap: DEFAULT_MAX_CRAP, coverage: null, report: null };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--component") args.component = argv[++i];
    else if (flag === "--max-crap") args.maxCrap = Number(argv[++i]);
    else if (flag === "--coverage") args.coverage = argv[++i];
    else if (flag === "--report") args.report = argv[++i];
    else throw new Error(`未知参数: ${flag}`);
  }
  if (!["frontend", "backend", "all"].includes(args.component)) {
    throw new Error(`--component 必须是 frontend、backend 或 all，当前为: ${args.component}`);
  }
  if (!Number.isFinite(args.maxCrap) || args.maxCrap <= 0) {
    throw new Error(`--max-crap 必须是正数，当前为: ${args.maxCrap}`);
  }
  return args;
}

function runFrontendCrap(maxCrap, coveragePath, reportPath) {
  const covFile = resolve(ROOT, coveragePath ?? "frontend/coverage/arc-admin/coverage-final.json");
  if (!existsSync(covFile)) {
    throw new Error(`缺少前端覆盖率报告: ${covFile}，请先在 frontend/ 执行 npm run test:coverage`);
  }
  const coverageJson = JSON.parse(readFileSync(covFile, "utf8"));
  const lineCoverage = extractIstanbulLines(coverageJson);
  const ts = loadTypeScript();
  const files = collectFiles(
    join(ROOT, "frontend/src"),
    (p) =>
      p.endsWith(".ts") &&
      !p.endsWith(".spec.ts") &&
      !p.endsWith(".d.ts") &&
      !p.includes("/generated/"),
  );
  const entries = files.map((filePath) => ({
    filePath,
    relPath: relative(ROOT, filePath),
    functions: analyzeTypeScriptSource(filePath, readFileSync(filePath, "utf8"), ts),
  }));
  const results = evaluateFunctions(entries, lineCoverage, maxCrap);
  writeReport(reportPath ?? join(ROOT, ".harness-gate/reports/crap_frontend.json"), "frontend", maxCrap, results);
  return results;
}

function runBackendCrap(maxCrap, coveragePath, reportPath) {
  const covFile = resolve(ROOT, coveragePath ?? ".harness-gate/reports/backend_llvm_cov.json");
  if (!existsSync(covFile)) {
    throw new Error(
      `缺少后端覆盖率报告: ${covFile}，请先执行 cargo llvm-cov --manifest-path backend/Cargo.toml --locked --json --output-path ${covFile}`,
    );
  }
  const llvmJson = JSON.parse(readFileSync(covFile, "utf8"));
  const lineCoverage = extractLlvmLines(llvmJson);
  const files = collectFiles(join(ROOT, "backend/src"), (p) => p.endsWith(".rs"));
  const entries = files.map((filePath) => ({
    filePath,
    relPath: relative(ROOT, filePath),
    functions: analyzeRustSource(filePath, readFileSync(filePath, "utf8")),
  }));
  const results = evaluateFunctions(entries, lineCoverage, maxCrap);
  writeReport(reportPath ?? join(ROOT, ".harness-gate/reports/crap_backend.json"), "backend", maxCrap, results);
  return results;
}

function writeReport(outputPath, component, maxCrap, results) {
  mkdirSync(dirname(outputPath), { recursive: true });
  const violations = results.filter((r) => !r.passed);
  const summary = {
    component,
    maxCrap,
    totalFunctions: results.length,
    violationsCount: violations.length,
    maxObservedCrap: results[0]?.crap ?? 0,
    passed: violations.length === 0,
    violations,
    topFunctions: results.slice(0, 20),
  };
  writeFileSync(outputPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
}

function printSummary(label, maxCrap, results) {
  const violations = results.filter((r) => !r.passed);
  const peak = results[0]?.crap ?? 0;
  if (violations.length === 0) {
    console.log(
      `[PASS] ${label} CRAP 门禁通过: 检查 ${results.length} 个函数，最高 CRAP = ${peak} (阈值 <= ${maxCrap})`,
    );
    return true;
  }
  console.error(
    `[FAIL] ${label} CRAP 门禁不达标: ${violations.length}/${results.length} 个函数超过阈值 ${maxCrap} (最高 ${peak})`,
  );
  for (const v of violations.slice(0, 40)) {
    console.error(
      `  - ${v.file}:${v.startLine} ${v.name} | CRAP=${v.crap} | CC=${v.complexity} | cov=${v.coverage}% (${v.coveredLines}/${v.totalLines})`,
    );
  }
  if (violations.length > 40) {
    console.error(`  ... 另有 ${violations.length - 40} 个不达标函数，详见 JSON 报告`);
  }
  return false;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    let ok = true;
    if (args.component === "frontend" || args.component === "all") {
      const res = runFrontendCrap(args.maxCrap, args.coverage, args.report);
      ok = printSummary("frontend", args.maxCrap, res) && ok;
    }
    if (args.component === "backend" || args.component === "all") {
      const res = runBackendCrap(args.maxCrap, args.coverage, args.report);
      ok = printSummary("backend", args.maxCrap, res) && ok;
    }
    if (!ok) {
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(`CRAP 门禁执行失败: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
