import assert from "node:assert/strict";
import { it } from "vitest";
import {
  compileParser,
  evaluateFieldValue,
  float64ToHex,
  parseFixturePayload,
  parseRecord,
  runVectorCases,
  stringifyVectorJson,
  toVectorResult,
  type ParserField,
  type ParserSpec,
  type RecordInput,
  type VectorFieldResult,
} from "../src/index.js";

function field(
  name: string,
  from: ParserField["from"],
  type: ParserField["type"] = "int",
  transforms?: ParserField["transforms"],
): ParserField {
  return { id: "f_" + name, name, from, type, semantic: "unknown", ...(transforms ? { transforms } : {}) };
}

function spec(match: ParserSpec["match"], fields: ParserSpec["fields"]): ParserSpec {
  return {
    spec_version: 1,
    template: "tpl_fixture_int64",
    event: "review.fixture_int64",
    version: 1,
    status: "active",
    origin: "agent",
    source: { kind: "mined" },
    match,
    fields,
    tests: [],
  };
}

const okInt = (value: string): VectorFieldResult => ({ status: "ok", type: "int", value });
const error = (code: string): VectorFieldResult => ({ status: "parse_error", code });
const castInt = [{ op: "cast", to: "int" }] as const;
const objectSpec = spec({ kind: "object", shape: ["v"] }, [
  field("implicit", { path: "v" }),
  field("explicit", { path: "v" }, "int", castInt),
]);
const argsSpec = spec({ kind: "args", strings: ["v=", ""] }, [
  field("implicit", { arg: 0 }),
  field("explicit", { arg: 0 }, "int", castInt),
]);

function rawCase(
  parserSpec: ParserSpec,
  input: string,
  expected?: Readonly<Record<string, VectorFieldResult>>,
): string {
  return `{"spec":${JSON.stringify(parserSpec)},"input":${input}${
    expected === undefined ? "" : `,"expected":${JSON.stringify({ matched: true, fields: expected })}`
  }}`;
}

function check(raw: string, count: number) {
  const cases = parseFixturePayload(raw);
  const report = runVectorCases(cases, undefined, { checkErrorCode: true });
  assert.equal(report.total, count);
  assert.equal(report.checked, count);
  assert.deepEqual(report.checks.filter((c) => !c.passed), []);
  return { cases, report };
}

it("converts original decimal/exponent tokens to Int64 in both object and args fixtures", () => {
  const valid = [
    ["9007199254740993", "9007199254740993"],
    ["-9007199254740993", "-9007199254740993"],
    ["9223372036854775807", "9223372036854775807"],
    ["-9223372036854775808", "-9223372036854775808"],
    ["9223372036854775806.0", "9223372036854775806"],
    ["-9223372036854775807.000", "-9223372036854775807"],
    ["9.223372036854775807e18", "9223372036854775807"],
    ["-9.223372036854775808E+18", "-9223372036854775808"],
    ["922337203685477580700e-2", "9223372036854775807"],
    ["0.00009223372036854775807e23", "9223372036854775807"],
    ["1e+00000000000000000000000001", "10"],
    ["-0.000e9999999999999999999999999", "0"],
    ["0e-9999999999999999999999999", "0"],
    [`9223372036854775807${"0".repeat(2000)}e-2000`, "9223372036854775807"],
  ];
  const fractions = [
    "1.00000000000000000000001", "0.99999999999999999999999",
    "9007199254740992.5", "-9223372036854775807.9",
    "1e-400", "-1e-400", "1e-9999999999999999999999999",
    `0.${"0".repeat(2000)}1`,
  ];
  const overflow = [
    "9223372036854775808", "-9223372036854775809",
    "9.223372036854775808e18", "-92233720368547758090e-1",
    "10000000000000000000", "1e309", "-1e9999999999999999999999999",
    "9".repeat(2000),
  ];
  const lines: string[] = [];
  for (const [parserSpec, wrap] of [
    [objectSpec, (v: string) => `{"kind":"object","object":{"v":${v}}}`],
    [argsSpec, (v: string) => `{"kind":"args","strings":["v=",""],"args":[${v}]}`],
  ] as const) {
    for (const [v, expected] of valid) {
      lines.push(rawCase(parserSpec, wrap(v), { implicit: okInt(expected!), explicit: okInt(expected!) }));
    }
    for (const v of fractions) {
      lines.push(rawCase(parserSpec, wrap(v), { implicit: error("type_mismatch"), explicit: error("cast_failed") }));
    }
    for (const v of overflow) {
      lines.push(rawCase(parserSpec, wrap(v), { implicit: error("int_overflow"), explicit: error("int_overflow") }));
    }
  }
  check(lines.join("\n"), lines.length);
  check(`{"schema_version":1,"suite":"int64","context":{"reference_ts_ms":1795701600000},"vectors":[${lines.join(",")}]}`, lines.length);
});

it("resolves each individual path/arg, escaped and duplicate keys last-wins, after exactly one envelope unwrap", () => {
  const nestedSpec = spec({ kind: "object", shape: ["object.x", "object.y", "__proto__.z"] }, [
    field("x", { path: "object.x" }),
    field("y", { path: "object.y" }, "int", castInt),
    field("z", { path: "__proto__.z" }),
  ]);
  const nestedPayload = String.raw`{"object":{"x":17,"y":18},"\u006fbject":{"x":9007199254740992,"\u0078":9007199254740993,"y":9007199254740993,"\u0079":9007199254740992},"__proto__":{"z":-9223372036854775807}}`;
  const expected = {
    x: okInt("9007199254740993"),
    y: okInt("9007199254740992"),
    z: okInt("-9223372036854775807"),
  };
  const envelope = String.raw`{"kind":"object","obj\u0065ct":{"wrong":true},"object":${nestedPayload}}`;
  const a = rawCase(nestedSpec, envelope, expected);
  const b = rawCase(nestedSpec, `{"object":${nestedPayload}}`, expected);
  const c = rawCase(nestedSpec, nestedPayload, expected);
  const d = a.replace('"input":', String.raw`"input":{"wrong":true},"\u0069nput":`);
  const e = a.replace(`"input":${envelope}`, `"object":${nestedPayload}`);
  check(`{"cases":[${[a, b, c, d, e].join(",")}]}`, 5);

  const pairSpec = spec({ kind: "args", strings: ["a=", " b=", ""] }, [
    field("a", { arg: 0 }),
    field("b", { arg: 1 }, "int", castInt),
  ]);
  const pairExpected = { a: okInt("9007199254740992"), b: okInt("9007199254740993") };
  const pair = "[9007199254740992,9007199254740993]";
  check(rawCase(pairSpec, pair, pairExpected), 1);
  check(rawCase(pairSpec, String.raw`{"kind":"args","strings":["a="," b=",""],"args":[1,2],"\u0061rgs":${pair}}`, pairExpected), 1);
  check(rawCase(pairSpec, `{"args":${pair}}`, pairExpected), 1);
  check(rawCase(pairSpec, pair, pairExpected).replace('"input":', '"args":'), 1);
});

it("corrects standalone and plain-map Int64 expectations without rounding false positives", () => {
  const escapedExpect = String.raw`{"implicit":1,"\u0069mplicit":9.007199254740993e15,"explicit":90071992547409930e-1}`;
  const standalone = (parserSpec: ParserSpec, tests: string) =>
    `{"tests":${tests},${JSON.stringify(parserSpec).slice(1).replace(',"tests":[]}', '}')}`;
  const standaloneObject = standalone(objectSpec, `[{"object":{"v":9007199254740993},"expect":${escapedExpect}}]`);
  const standaloneArgs = standalone(argsSpec, `[{"args":[9007199254740993],"expect":${escapedExpect}}]`);
  check(standaloneObject, 1);
  check(standaloneArgs, 1);
  check(standaloneObject + "\n" + standaloneArgs, 2);
  const textSpec = spec({ kind: "text", segments: [{ hole: "v", class: "int" }] }, [field("n", { hole: "v" })]);
  check(standalone(textSpec, `[{"line":"9223372036854775807","expect":{"n":9.223372036854775807e18}}]`), 1);
  check(`${rawCase(objectSpec, '{"v":9007199254740993}').slice(0, -1)},"expect":${escapedExpect}}`, 1);
  check(`${rawCase(objectSpec, '{"v":9007199254740993}').slice(0, -1)},"expect":{"matched":true,"fields":${escapedExpect}}}`, 1);

  // Distinct source values that compare equal as JS numbers must not pass.
  const bad = [
    '9007199254740992', '9007199254740993.1', '9007199254740992.5',
    '1e-400', '1e99999999999999999999999',
  ];
  for (const expected of bad) {
    const v = expected === "1e-400" ? "0" : "9007199254740993";
    const r = runVectorCases(parseFixturePayload(standalone(argsSpec,
      `[{"args":[${v}],"expect":{"implicit":${expected}}}]`)));
    assert.equal(r.failed, 1, expected);
  }

  // Exact-cast expectations remain canonical decimal strings in vector envelopes.
  // An invalid numeric vector expectation is not silently made schema-valid.
  const malformed = `${rawCase(argsSpec, '[9007199254740993]').slice(0, -1)},"expected":{"matched":true,"fields":{"implicit":{"status":"ok","type":"int","value":9007199254740993},"explicit":{"status":"ok","type":"int","value":"9007199254740993"}}}}`;
  assert.equal(runVectorCases(parseFixturePayload(malformed)).failed, 1);
});

it("preserves leading-cast provenance even without an int output, and skips unrelated deep JSON", () => {
  const stringSpec = spec({ kind: "object", shape: ["v"] }, [
    field("converted", { path: "v" }, "string", [...castInt, { op: "cast", to: "string" }]),
  ]);
  // No recursive walk of the unrelated JSON value is needed for the exact cast.
  const deep = "[".repeat(20000) + "0" + "]".repeat(20000);
  check(rawCase(stringSpec, `{"v":9223372036854775807,"deep":${deep}}`, {
    converted: { status: "ok", type: "string", value: "9223372036854775807" },
  }), 1);
  const tests = '[{"object":{"v":9223372036854775807},"expect":{"converted":"9223372036854775807"}}]';
  check(JSON.stringify(stringSpec).replace('"tests":[]', '"tests":' + tests), 1);
});

it("does not recover a prior integer after binary64 operations or change sibling types", () => {
  const from = { path: "v" } as const;
  const mixed = spec({ kind: "object", shape: ["v"] }, [
    field("exact", from),
    field("exactString", from, "string", [...castInt, { op: "cast", to: "string" }]),
    field("rounded", from, "int", [{ op: "cast", to: "float" }, ...castInt]),
    field("scaleFirst", from, "int", [{ op: "scale", mul: 1 }, ...castInt]),
    field("scaleAfter", from, "int", [...castInt, { op: "scale", mul: 1 }, ...castInt]),
    field("float", from, "float"),
    field("castFloat", from, "float", [{ op: "cast", to: "float" }]),
    field("string", from, "string", [{ op: "cast", to: "string" }]),
    field("bool", from, "bool", [{ op: "cast", to: "bool" }]),
    field("json", from, "json"),
    field("ts", from, "timestamp", [{ op: "parse_time", format: "unix_ms" }]),
  ]);
  const n = 9007199254740992;
  const raw = rawCase(mixed, '{"kind":"object","object":{"v":9007199254740993}}');
  const cases = parseFixturePayload(raw);
  const out = runVectorCases(cases).vectorResults[0]!.result;
  assert.deepEqual(out, { matched: true, fields: {
    exact: okInt("9007199254740993"),
    exactString: { status: "ok", type: "string", value: "9007199254740993" },
    rounded: okInt(String(n)), scaleFirst: okInt(String(n)), scaleAfter: okInt(String(n)),
    float: { status: "ok", type: "float", value: float64ToHex(n) },
    castFloat: { status: "ok", type: "float", value: float64ToHex(n) },
    string: { status: "ok", type: "string", value: String(n) },
    bool: error("cast_failed"), json: { status: "ok", type: "json", value: n },
    ts: { status: "ok", type: "timestamp", value: BigInt(n) },
  } });
  if (!out.matched) throw new Error("expected match");
  assert.match(stringifyVectorJson(out), /"json":\{"status":"ok","type":"json","value":9007199254740992\}/);

  const zeroCases = parseFixturePayload(rawCase(mixed, '{"v":-0.0e2}'));
  assert.ok(Object.is((zeroCases[0]!.input as { v: number }).v, -0));
  const zero = runVectorCases(zeroCases).vectorResults[0]!.result;
  assert.ok(zero.matched);
  assert.deepEqual(zero.fields["exact"], okInt("0"));
  assert.deepEqual(zero.fields["float"], { status: "ok", type: "float", value: "8000000000000000" });
  assert.deepEqual(zero.fields["castFloat"], zero.fields["float"]);
  assert.deepEqual(zero.fields["json"], { status: "ok", type: "json", value: -0 });

  const jsonSpec = spec({ kind: "object", shape: ["v"] }, [
    field("exact", from), field("fields", { path: "payload" }, "json"),
  ]);
  const jsonPayload = '{"v":9007199254740993,"payload":{"nested":{"ok":9007199254740993,"zero":-0}}}';
  const jsonCases = check(`${rawCase(jsonSpec, jsonPayload).slice(0, -1)},"expect":{"exact":9007199254740993,"fields":{"nested":{"ok":9007199254740993,"zero":-0}}}}`, 1).cases;
  const exp = jsonCases[0]!.expect!.fields!["fields"] as unknown as { nested: { ok: number; zero: number } };
  assert.equal(typeof exp.nested.ok, "number");
  assert.ok(Object.is(exp.nested.zero, -0));
});

it("keeps direct number/bigint inputs and programmatic vector cases on their existing semantics", () => {
  const fixture = parseFixturePayload(rawCase(objectSpec, '{"v":9007199254740993}'))[0]!;
  assert.equal((fixture.input as { v: number }).v, 9007199254740992);
  const rounded = { matched: true, fields: { implicit: okInt("9007199254740992"), explicit: okInt("9007199254740992") } };
  const exact = { matched: true, fields: { implicit: okInt("9007199254740993"), explicit: okInt("9007199254740993") } };
  for (const input of [fixture.input, { v: 9007199254740992 }] as RecordInput[]) {
    assert.deepEqual(toVectorResult(parseRecord(objectSpec, input)), rounded);
    assert.deepEqual(toVectorResult(compileParser(objectSpec).parse(input)), rounded);
  }
  assert.deepEqual(toVectorResult(parseRecord(objectSpec, { v: 9007199254740993n })), exact);
  assert.deepEqual(toVectorResult(parseRecord(argsSpec, [9007199254740993n])), exact);
  assert.deepEqual(runVectorCases([{ id: "number", spec: objectSpec, input: { v: 9007199254740992 } }]).vectorResults[0]!.result, rounded);
  assert.deepEqual(runVectorCases([{ id: "bigint", spec: objectSpec, input: { v: 9007199254740993n } }]).vectorResults[0]!.result, exact);
  assert.deepEqual(evaluateFieldValue(9007199254740992, objectSpec.fields[0]!, {}), {
    status: "ok", value: 9007199254740992n, int64: 9007199254740992n,
  });
  assert.deepEqual(evaluateFieldValue(9007199254740993n, objectSpec.fields[0]!, {}), {
    status: "ok", value: 9007199254740993n, int64: 9007199254740993n,
  });
});
