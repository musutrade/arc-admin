import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeRustSource,
  analyzeTypeScriptSource,
  computeCrap,
  evaluateFunctions,
  extractIstanbulLines,
  extractLlvmLines,
} from "./check-crap.mjs";

test("computeCrap matches standard CRAP formula", () => {
  assert.equal(computeCrap(1, 0), 2);
  assert.equal(computeCrap(2, 0), 6);
  assert.equal(computeCrap(3, 0), 12);
  assert.equal(computeCrap(10, 1), 10);
  assert.equal(computeCrap(11, 1), 11);
  assert.ok(computeCrap(5, 0.5) < 10);
});

test("analyzeTypeScriptSource computes McCabe complexity per callable without double counting nested functions", () => {
  const source = `
    export function outer(a: number, b = 1) {
      const inner = (x?: string) => (x?.length ?? 0) > 0 ? 1 : 0;
      if (a > 0 && b > 0) {
        return inner("ok");
      }
      return 0;
    }
  `;
  const fns = analyzeTypeScriptSource("sample.ts", source);
  const outer = fns.find((f) => f.name === "outer");
  const inner = fns.find((f) => f.name === "inner");
  assert.ok(outer);
  assert.ok(inner);
  // outer: 1 + default param (1) + if (1) + && (1) = 4
  assert.equal(outer.complexity, 4);
  // inner: 1 + optional chain ?. (1) + ?? (1) + ternary (1) = 4
  assert.equal(inner.complexity, 4);
});

test("analyzeRustSource ignores cfg(test), strings, comments and computes Rust complexity", () => {
  const source = `
    pub fn classify(x: Option<i32>) -> Result<i32, &'static str> {
      // if while && || ?
      let _msg = "if for match => && || ?";
      let value = x.ok_or("missing")?;
      match value {
        n if n > 10 && n < 20 => Ok(n),
        0 => Ok(0),
        _ => Ok(-1),
      }
    }

    #[cfg(test)]
    mod tests {
      #[test]
      fn test_complex() {
        if true && false || true {}
      }
    }
  `;
  const fns = analyzeRustSource("sample.rs", source);
  assert.equal(fns.length, 1);
  assert.equal(fns[0].name, "classify");
  // 1 + ? (1) + match 3 arms (2) + guard if (1) + && (1) = 6
  assert.equal(fns[0].complexity, 6);
});

test("evaluateFunctions joins Istanbul and LLVM coverage and enforces CRAP threshold", () => {
  const tsCov = extractIstanbulLines({
    "/repo/a.ts": {
      statementMap: {
        "0": { start: { line: 2 } },
        "1": { start: { line: 3 } },
      },
      s: { "0": 1, "1": 1 },
    },
  });
  const tsRes = evaluateFunctions(
    [
      {
        filePath: "/repo/a.ts",
        relPath: "a.ts",
        functions: [{ name: "covered", startLine: 1, endLine: 4, complexity: 8 }],
      },
    ],
    tsCov,
    10,
  );
  assert.equal(tsRes[0].crap, 8);
  assert.equal(tsRes[0].passed, true);

  const llvmCov = extractLlvmLines({
    data: [
      {
        files: [
          {
            filename: "/repo/b.rs",
            segments: [
              [2, 1, 0, true, true, false],
              [4, 1, 0, false, false, false],
            ],
          },
        ],
      },
    ],
  });
  const rsRes = evaluateFunctions(
    [
      {
        filePath: "/repo/b.rs",
        relPath: "b.rs",
        functions: [{ name: "uncovered", startLine: 1, endLine: 5, complexity: 4 }],
      },
    ],
    llvmCov,
    10,
  );
  assert.equal(rsRes[0].crap, 20);
  assert.equal(rsRes[0].passed, false);
});
