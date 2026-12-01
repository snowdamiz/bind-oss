import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "vitest";
import {
  compileParser,
  encodeUtf8,
  evaluateFieldValue,
  matchText,
  parseFixturePayload,
  parseRecord,
  runVectorCases,
  scanQuotedBytes,
  toVectorResult,
  type ParserField,
  type ParserSpec,
  type RecordInput,
  type VectorExpectedResult,
  type VectorFieldResult,
  type VectorInput,
} from "../src/index.js";

// Exact generated seed/index inputs recorded in evals/parser-diff/README.md;
// the expectations pin the historical Mesh/SQL outcomes for these categories.
const historical = readFileSync(
  new URL("./fixtures/historical-categories.ndjson", import.meta.url),
  "utf8",
);

function spec(match: ParserSpec["match"], fields: ParserSpec["fields"]): ParserSpec {
  return {
    spec_version: 1,
    template: "tpl_01HISTCAT01",
    event: "review.historical_categories",
    version: 1,
    status: "active",
    origin: "agent",
    source: { kind: "mined" },
    match,
    fields,
    tests: [],
  };
}

function field(
  name: string,
  from: ParserField["from"],
  type: ParserField["type"],
  transforms?: ParserField["transforms"],
): ParserField {
  return { id: "fld_" + name, name, from, type, semantic: "unknown", ...(transforms ? { transforms } : {}) };
}

const typeMismatch = { status: "parse_error", code: "type_mismatch" } as const;
const castFailed = { status: "parse_error", code: "cast_failed" } as const;
const floatOverflow = { status: "parse_error", code: "float_overflow" } as const;
const noMatch = { matched: false } as const;
const okFloat = (value: string): VectorFieldResult => ({ status: "ok", type: "float", value });

function checkDirectAndFixture(
  id: string,
  parserSpec: ParserSpec,
  directInput: RecordInput,
  input: VectorInput,
  expected: VectorExpectedResult,
): void {
  assert.deepEqual(toVectorResult(parseRecord(parserSpec, directInput)), expected, id);
  assert.deepEqual(toVectorResult(compileParser(parserSpec).parse(directInput)), expected, id);
  const payload = JSON.stringify([{ id, spec: parserSpec, input, expected }]);
  checkFixture(payload, 1);
}

function checkFixture(payload: string, count: number): void {
  const report = runVectorCases(parseFixturePayload(payload), undefined, { checkErrorCode: true });
  assert.equal(report.total, count);
  assert.equal(report.checked, count);
  assert.deepEqual(report.checks.filter((c) => !c.passed), []);
  assert.equal(report.passed, count);
}

it("replays the seven historical generated disagreements through both direct and JSON/NDJSON fixture APIs", () => {
  checkFixture(historical, 7);
  const cases = historical.trim().split("\n").map((line) => JSON.parse(line));
  checkFixture(JSON.stringify(cases), 7);
  for (const c of parseFixturePayload(historical)) {
    const input = c.input as VectorInput;
    assert.ok(input.kind === "args" || input.kind === "text");
    const direct = input.kind === "args" ? { args: input.args, strings: input.strings } : input.line;
    assert.deepEqual(toVectorResult(parseRecord(c.spec, direct, c.options)), c.expect?.vectorExpected, c.id);
  }
});

it("rejects bool-to-float casts while retaining bool-to-int on direct object records", () => {
  const from = { path: "object.v" } as const;
  const float = field("cast_float", from, "float", [{ op: "cast", to: "float" }]);
  const int = field("cast_int", from, "int", [{ op: "cast", to: "int" }]);
  const parserSpec = spec({ kind: "object", shape: ["object.v"] }, [float, int]);
  for (const v of [false, true]) {
    const raw = { kind: "object", object: { v } };
    const result = evaluateFieldValue(v, float, {});
    assert.ok(result.status === "error");
    assert.equal(result.code, "CAST_FAILED");
    assert.deepEqual(evaluateFieldValue(v, int, {}), { status: "ok", value: Number(v), int64: BigInt(v) });
    checkDirectAndFixture("bool-" + v, parserSpec, raw, { kind: "object", object: raw }, {
      matched: true,
      fields: { cast_float: castFailed, cast_int: { status: "ok", type: "int", value: v ? "1" : "0" } },
    });
  }
});

it("scales and converts units only for strict numeric strings without widening implicit conversion", () => {
  const from = { path: "v" } as const;
  const div = field("div", from, "float", [{ op: "scale", div: 100 }]);
  const mul = field("mul", from, "float", [{ op: "scale", mul: 2 }]);
  const parserSpec = spec({ kind: "object", shape: ["v"] }, [
    div,
    mul,
    field("implicit_float", from, "float"),
    field("implicit_int", from, "int"),
    field("unit", from, "float", [{ op: "unit", from: "s", to: "ms" }]),
  ]);
  const samples: Array<[string, VectorFieldResult, VectorFieldResult, VectorFieldResult]> = [
    ["1999", okFloat("4033fd70a3d70a3d"), okFloat("40af3c0000000000"), okFloat("413e809800000000")],
    ["-.25e+2", okFloat("bfd0000000000000"), okFloat("c049000000000000"), okFloat("c0d86a0000000000")],
    ["-0", okFloat("8000000000000000"), okFloat("8000000000000000"), okFloat("8000000000000000")],
    ["1e999", floatOverflow, floatOverflow, floatOverflow],
  ];
  for (const bad of ["", " 1999", "1999 ", "1999\n", "1e", "1.", "0x10", "1_000", "NaN", "Infinity", "true"]) {
    samples.push([bad, typeMismatch, typeMismatch, typeMismatch]);
  }
  for (const [v, divResult, mulResult, unitResult] of samples) {
    checkDirectAndFixture("scale-" + JSON.stringify(v), parserSpec, { v }, { kind: "object", object: { v } }, {
      matched: true,
      fields: {
        div: divResult,
        mul: mulResult,
        implicit_float: typeMismatch,
        implicit_int: typeMismatch,
        unit: unitResult,
      },
    });
  }
  // Numeric operands still get exactly one binary64 operation. The unsettled
  // safe-integer factor bound and nonnumeric input rejection remain unchanged.
  assert.deepEqual(evaluateFieldValue("1999", div, {}), { status: "ok", value: 19.99 });
  const bool = evaluateFieldValue(true, div, {});
  assert.ok(bool.status === "error");
  assert.equal(bool.code, "TYPE_MISMATCH_FLOAT");
  const unsafeFactor = evaluateFieldValue("1", {
    ...mul,
    transforms: [{ op: "scale", mul: Number.MAX_SAFE_INTEGER + 1 }],
  }, {});
  assert.ok(unsafeFactor.status === "error");
  assert.equal(unsafeFactor.code, "INVALID_TRANSFORM");
});

it("validates quoted escapes and Unicode pairs before decoding, retaining exact byte spans", () => {
  const prefix = "msg=🚀 ";
  const suffix = " tail";
  const segments = [{ lit: prefix }, { hole: "q", class: "quoted" }, { lit: suffix }] as const;
  const pattern = { kind: "text", segments } as const;
  const parserSpec = spec(pattern, [field("q", { hole: "q" }, "string")]);
  const valid = [
    [String.raw`\'\"\\\/\b\f\n\r\t\u00E9\uD83D\ude80`, "'\"\\/\b\f\n\r\té🚀"],
    [String.raw`\uD800\uDC00\uDBFF\uDFFF`, "\u{10000}\u{10ffff}"],
    [String.raw`\\uD800`, "\\uD800"],
    [String.raw`\u0000`, "\0"],
    ["雪🚀", "雪🚀"],
  ] as const;
  const invalid = [
    "pre\\post", "\\q", "\\x41", "\\v", "\\0", "\\u", "\\u123", "\\u00G0",
    "\\uD800", "\\udfff", "\\uD800\\u0041", "\\uD800\\uD800", "\\uDC00\\uD800",
    "\\uD800x\\uDC00", "\\uD800\\\\uDC00", "\\uD800\\uDC0X",
    "raw\ncontrol", "raw\0control", "raw\tcontrol", "bad-end\\",
  ];
  for (const quote of ['"', "'"]) {
    for (const [body, value] of valid) {
      const raw = quote + body + quote;
      const line = prefix + raw + suffix;
      const bytes = encodeUtf8(line);
      const start = encodeUtf8(prefix).length;
      const end = start + encodeUtf8(raw).length;
      assert.equal(scanQuotedBytes(bytes, start), end);
      assert.equal(scanQuotedBytes(bytes, start, end - 1), -1);
      const matched = matchText(pattern, line);
      assert.ok(matched.matched);
      const cap = matched.holes["q"]!;
      assert.equal(cap.text, value);
      assert.equal(cap.raw, raw);
      assert.deepEqual(cap.span, { start, end });
      checkDirectAndFixture("quoted-ok-" + line, parserSpec, line, { kind: "text", line }, {
        matched: true,
        fields: { q: { status: "ok", type: "string", value } },
      });
    }
    for (const body of invalid) {
      const line = prefix + quote + body + quote + suffix;
      assert.equal(scanQuotedBytes(encodeUtf8(line), encodeUtf8(prefix).length), -1, JSON.stringify(line));
      assert.equal(matchText(pattern, line).matched, false, JSON.stringify(line));
      checkDirectAndFixture("quoted-invalid-" + line, parserSpec, line, { kind: "text", line }, noMatch);
    }
  }
});
