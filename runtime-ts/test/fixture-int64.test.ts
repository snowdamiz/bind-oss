import assert from "node:assert/strict";
import { it } from "vitest";
import {
  canonicalizeJson,
  ExactJsonNumber,
  parseExactJson,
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

it("preserves exact JSON siblings without recovering a prior integer after binary64 operations", () => {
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
    string: { status: "ok", type: "string", value: "9007199254740993" },
    bool: error("cast_failed"), json: { status: "ok", type: "json", value: 9007199254740993n },
    ts: { status: "ok", type: "timestamp", value: BigInt(n) },
  } });
  if (!out.matched) throw new Error("expected match");
  assert.match(stringifyVectorJson(out), /"json":\{"status":"ok","type":"json","value":9007199254740993\}/);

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
  const exp = jsonCases[0]!.expect!.fields!["fields"] as unknown as { nested: { ok: bigint; zero: number } };
  assert.equal(exp.nested.ok, 9007199254740993n);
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

it("preserves exact structured JSON scalar, nested, escaped and duplicate source values", () => {
  const from = { path: "v" } as const;
  const parserSpec = spec({ kind: "object", shape: ["v"] }, [
    field("as_json", from, "json"),
    field("explicit", from, "json", [{ op: "cast", to: "json" }]),
  ]);
  const input = String.raw`{"v":{"x":9007199254740992,"\u0078":9007199254740993,"items":[9223372036854775807.0,9.223372036854775808e18,-9223372036854775808,1.000000000000000000001,-1e-400,1e+309,0.1,"9007199254740993"],"__proto__":{"y":9007199254740993}}}`;
  const expected = '{"x":9007199254740993,"items":[9223372036854775807,9223372036854775808,-9223372036854775808,1.000000000000000000001,-1e-400,1e+309,0.1,"9007199254740993"],"__proto__":{"y":9007199254740993}}';
  const { report, cases } = check(`${rawCase(parserSpec, input).slice(0,-1)},"expect":{"as_json":${expected},"explicit":${expected}}}`, 1);
  const result = report.vectorResults[0]!.result;
  assert.ok(result.matched);
  assert.deepEqual(result.fields["as_json"], result.fields["explicit"]);
  assert.equal(stringifyVectorJson(result.fields["as_json"]), `{"status":"ok","type":"json","value":${expected}}`);
  assert.equal(Object.getPrototypeOf((cases[0]!.input as { v: object }).v), Object.prototype);

  // Projections are field-local, not mutations of programmatic fixture inputs.
  const mutable = cases[0]!.input as { v: { x: number } };
  mutable.v.x = 17;
  const changed = runVectorCases(cases);
  assert.equal(changed.failed, 1);
  const changedResult = changed.vectorResults[0]!.result;
  assert.ok(changedResult.matched);
  assert.match(stringifyVectorJson(changedResult), /"x":17/);
  assert.match(stringifyVectorJson(changedResult), /9223372036854775807/);
  // A programmatic mutation must not turn a sparse array into a shorter valid JSON array.
  const sparse = parseFixturePayload(rawCase(parserSpec, '{"v":[9007199254740993]}'));
  const array = (sparse[0]!.input as { v: unknown[] }).v;
  array.length = 2;
  const sparseResult = runVectorCases(sparse).vectorResults[0]!.result;
  assert.ok(sparseResult.matched);
  assert.equal(sparseResult.fields["as_json"]?.status, "parse_error");

});

it("checks decimal equality exactly and rejects a rounded, quoted or adjacent expected value", () => {
  const parserSpec = spec({ kind: "args", strings: ["v=", ""] }, [field("as_json", { arg: 0 }, "json")]);
  const pref = rawCase(parserSpec, '[9007199254740993.0]').slice(0, -1);
  for (const expected of ["9007199254740993", "9.007199254740993e15", "90071992547409930e-1"]) {
    check(`${pref},"expected":{"matched":true,"fields":{"as_json":{"status":"ok","type":"json","value":${expected}}}}}`, 1);
  }
  for (const expected of ["9007199254740992", "9007199254740993.1", '"9007199254740993"']) {
    const raw = `${pref},"expected":{"matched":true,"fields":{"as_json":{"status":"ok","type":"json","value":${expected}}}}}`;
    assert.equal(runVectorCases(parseFixturePayload(raw)).failed, 1, expected);
  }
});

it("parses exact JSON holes and explicit JSON casts through the public parser API", () => {
  const json = '{"value":[9007199254740993,9223372036854775808.0,0.100000000000000000001,1e-400,1e309]}';
  const expected = '{"value":[9007199254740993,9223372036854775808,0.100000000000000000001,1e-400,1e+309]}';
  const textSpec = spec({ kind: "text", segments: [{ lit: "v=" }, { hole: "v", class: "json" }] },
    [field("as_json", { hole: "v" }, "json")]);
  const castSpec = spec({ kind: "object", shape: ["v"] }, [
    field("as_json", { path: "v" }, "json", [{ op: "cast", to: "json" }]),
    field("encoded", { path: "v" }, "string", [{ op: "cast", to: "json" }, { op: "cast", to: "string" }]),
  ]);
  const text = toVectorResult(parseRecord(textSpec, "v=" + json));
  const cast = toVectorResult(compileParser(castSpec).parse({ v: json }));
  assert.ok(text.matched && cast.matched);
  assert.equal(stringifyVectorJson(text.fields["as_json"]), `{"status":"ok","type":"json","value":${expected}}`);
  assert.deepEqual(cast.fields["as_json"], text.fields["as_json"]);
  // The vector JSON value is canonically serialized, while an explicit
  // JSON-to-string cast preserves the source number spellings.
  assert.deepEqual(cast.fields["encoded"], { status: "ok", type: "string", value: json });
});

it("preserves public JSON numeric values, deep nesting and invalid-token rejection", () => {
  const raw = "[1,0.1,9007199254740993,9007199254740993.01,1e-999999,1e999999,-0]";
  const value = parseExactJson(raw);
  assert.ok(Array.isArray(value));
  assert.equal(value[0], 1);
  assert.equal(value[1], 0.1);
  assert.equal(value[2], 9007199254740993n);
  assert.ok(value[3] instanceof ExactJsonNumber);
  assert.ok(Object.is(value[6], -0));
  assert.equal(canonicalizeJson(value), "[1,0.1,9007199254740993,9007199254740993.01,1e-999999,1e+999999,-0]");
  assert.equal(stringifyVectorJson(value), canonicalizeJson(value));
  assert.throws(() => JSON.stringify(value), TypeError);
  assert.throws(() => JSON.stringify(parseExactJson("0.100000000000000000001")), TypeError);
  for (const invalid of ["", " 1", "01", "1.", "1e", "+1", "1,2", '1},"key":2']) {
    assert.throws(() => new ExactJsonNumber(invalid), SyntaxError, invalid);
  }
  const depth = 20000;
  const deep = "[".repeat(depth) + "9007199254740993" + "]".repeat(depth);
  assert.equal(stringifyVectorJson(parseExactJson(deep)), deep);
});

it("keeps exact fractional JSON and typed binary64 inputs on distinct public conversion paths", () => {
  const from = { path: "v" } as const;
  const parserSpec = spec({ kind: "object", shape: ["v"] }, [
    field("as_json", from, "json"),
    field("as_float", from, "float"),
    field("as_int", from, "int"),
  ]);
  const v = parseExactJson("1.000000000000000000001");
  const result = toVectorResult(compileParser(parserSpec).parse({ v }));
  assert.ok(result.matched);
  assert.equal(stringifyVectorJson(result.fields["as_json"]), '{"status":"ok","type":"json","value":1.000000000000000000001}');
  assert.deepEqual(result.fields["as_float"], { status: "ok", type: "float", value: float64ToHex(1) });
  assert.deepEqual(result.fields["as_int"], error("type_mismatch"));

  const template = rawCase(parserSpec, '{"v":1.000000000000000000001}').slice(0, -1);
  for (const [expected, passes] of [["1.000000000000000000001", true], ["1000000000000000000001e-21", true], ["1", false], ["1.000000000000000000002", false]]) {
    const cases = parseFixturePayload(`${template},"expect":{"as_json":${expected}}}`);
    assert.equal(runVectorCases(cases).failed, passes ? 0 : 1, String(expected));
  }
});

it("retains native JSON serialization for decimal-round-trippable unsafe integers", () => {
  const raw = '[9007199254740992,-9007199254740992,9007199254740993]';
  const values = parseExactJson(raw);
  assert.ok(Array.isArray(values));
  assert.equal(values[0], 9007199254740992);
  assert.equal(values[1], -9007199254740992);
  assert.equal(JSON.stringify(values.slice(0, 2)), '[9007199254740992,-9007199254740992]');
  assert.equal(values[2], 9007199254740993n);
});

it("converts exact numeric scalars only at the requested typed boundary", () => {
  const fields = [
    field("string", { arg: 0 }, "string", [{ op: "cast", to: "string" }]),
    field("json_string", { arg: 0 }, "string", [{ op: "cast", to: "json" }, { op: "cast", to: "string" }]),
    field("bool", { arg: 0 }, "bool", [{ op: "cast", to: "bool" }]),
    field("int", { arg: 0 }, "int", [{ op: "cast", to: "int" }]),
    field("float_bool", { arg: 0 }, "bool", [{ op: "cast", to: "float" }, { op: "cast", to: "bool" }]),
    field("float_int", { arg: 0 }, "int", [{ op: "cast", to: "float" }, { op: "cast", to: "int" }]),
  ];
  const parserSpec = spec({ kind: "args", strings: ["v=", ""] }, fields);
  for (const [source, text, rounded] of [
    ["1.000000000000000000001", "1.000000000000000000001", 1],
    ["1000000000000000000001e-21", "1.000000000000000000001", 1],
    ["1e-400", "1e-400", 0],
  ] as const) {
    const expected: Readonly<Record<string, VectorFieldResult>> = {
      string: { status: "ok", type: "string", value: text },
      json_string: { status: "ok", type: "string", value: text },
      bool: error("cast_failed"),
      int: error("cast_failed"),
      float_bool: { status: "ok", type: "bool", value: rounded === 1 },
      float_int: okInt(String(rounded)),
    };
    assert.deepEqual(toVectorResult(parseRecord(parserSpec, [parseExactJson(source)])),
      { matched: true, fields: expected });
    // Wire fixtures still have the original numeric token: explicit string
    // casts preserve its spelling, and bool checks exact zero/one. Only
    // the leading float conversion observes the rounded binary64 value.
    const result = runVectorCases(parseFixturePayload(rawCase(parserSpec, `[${source}]`))).vectorResults[0]!.result;
    assert.deepEqual(result, { matched: true, fields: {
      ...expected,
      string: { status: "ok", type: "string", value: source },
      json_string: { status: "ok", type: "string", value: source },
    } }, source);
  }
});

it("keeps non-float exact decimal boundaries distinct from rounding and overflow", () => {
  const from = { arg: 0 };
  const direct = spec({ kind: "args", strings: ["v=", ""] }, [
    field("text", from, "string", [{ op: "cast", to: "string" }]),
    field("json", from, "json"),
    field("float", from, "float", [{ op: "cast", to: "float" }]),
    field("bool", from, "bool", [{ op: "cast", to: "bool" }]),
  ]);
  for (const source of ["1e+309", "-1e+309"]) {
    const result = toVectorResult(parseRecord(direct, [parseExactJson(source)]));
    assert.ok(result.matched);
    assert.deepEqual(result.fields["text"], { status: "ok", type: "string", value: source });
    assert.equal(stringifyVectorJson(result.fields["json"]), `{"status":"ok","type":"json","value":${source}}`);
    assert.deepEqual(result.fields["float"], error("float_overflow"));
    assert.deepEqual(result.fields["bool"], error("cast_failed"));
  }
  const exact = parseExactJson("1.000000000000000000001");
  const epoch = field("epoch", from, "timestamp", [{ op: "parse_time", format: "unix_ms" }]);
  const timestamp = field("timestamp", from, "timestamp");
  assert.equal(evaluateFieldValue(exact, epoch, {}).status, "error");
  assert.equal(evaluateFieldValue(exact, timestamp, {}).status, "error");

  const scale = field("scaled", from, "float", [{ op: "scale", mul: 2 }]);
  const unit = field("unit", from, "float", [{ op: "unit", from: "s", to: "ms" }]);
  assert.deepEqual(evaluateFieldValue(exact, scale, {}), { status: "ok", value: 2 });
  assert.deepEqual(evaluateFieldValue(exact, unit, {}), { status: "ok", value: 1000 });
  const hashField = field("hash", from, "string", [{ op: "hash", kind: "hash" }]);
  const opts = { hashKeys: { edgeKey: "local-test-edge", serverKey: "local-test-server" } };
  // The numeric JSON lane hashes canonical finite binary64 text, while
  // a typed string hashes its literal bytes and explicit Int64 stays exact.
  assert.deepEqual(evaluateFieldValue(exact, hashField, opts), evaluateFieldValue(1, hashField, opts));
  assert.notDeepEqual(evaluateFieldValue(exact, hashField, opts),
    evaluateFieldValue("1.000000000000000000001", hashField, opts));

  // Ordinary round-trippable JSON results remain natively serializable.
  const jsonField = field("n", from, "json");
  const result = evaluateFieldValue(parseExactJson("9007199254740992"), jsonField, {});
  assert.deepEqual(result, { status: "ok", value: 9007199254740992 });
  assert.equal(JSON.stringify(result), '{"status":"ok","value":9007199254740992}');
});

it("retains native numbers only when their wire and represented integer agree", () => {
  const from = { arg: 0 };
  const parserSpec = spec({ kind: "args", strings: ["v=", ""] }, [
    field("int", from, "int", castInt),
    field("chain", from, "string", [{ op: "cast", to: "json" }, { op: "cast", to: "int" }, { op: "cast", to: "string" }]),
    field("json", from, "json"),
  ]);
  const tokens = [
    "9007199254740991", "9007199254740992", "9007199254740993", "9007199254740994",
    "9223372036854774784", "9223372036854775000", "9223372036854775806", "9223372036854775807",
    "9223372036854775808", "9223372036854775809", "9223372036854776000",
  ];
  for (const unsigned of tokens) for (const sign of ["", "-"]) {
    const token = sign + unsigned;
    const expected = BigInt(token);
    const value = parseExactJson(token);
    assert.equal(stringifyVectorJson(value), token);
    if (typeof value === "number") assert.equal(BigInt(value), expected, token);
    if (unsigned === "9007199254740992") assert.equal(typeof value, "number");
    const inRange = expected >= -9223372036854775808n && expected <= 9223372036854775807n;
    const actual = toVectorResult(parseRecord(parserSpec, [value]));
    assert.ok(actual.matched);
    assert.deepEqual(actual.fields["int"], inRange ? okInt(token) : error("int_overflow"), token);
    assert.deepEqual(actual.fields["chain"], inRange
      ? { status: "ok", type: "string", value: token } : error("int_overflow"), token);
    const fixture = runVectorCases(parseFixturePayload(rawCase(parserSpec, `[${token}]`))).vectorResults[0]!.result;
    assert.deepEqual(fixture, actual, token);
    const legacy = toVectorResult(parseRecord(parserSpec, [Number(token)]));
    assert.ok(legacy.matched);
    const represented = BigInt(Number(token));
    const legacyInRange = represented >= -9223372036854775808n && represented <= 9223372036854775807n;
    assert.deepEqual(legacy.fields["int"], legacyInRange ? okInt(String(represented)) : error("int_overflow"), token);
  }
});

it("checks intermediate numeric JSON casts before later transforms", () => {
  const from = { arg: 0 };
  const json = { op: "cast", to: "json" } as const;
  const parserSpec = spec({ kind: "args", strings: ["v=", ""] }, [
    field("int", from, "int", [json, ...castInt]),
    field("dropped", from, "string", [json, ...castInt, { op: "drop" }]),
    field("float", from, "float", [json, { op: "cast", to: "float" }]),
    field("bool", from, "bool", [json, { op: "cast", to: "bool" }]),
    field("float_int", from, "int", [json, { op: "cast", to: "float" }, ...castInt]),
  ]);
  for (const [token, reason, rounded] of [
    ["9223372036854775808", "int_overflow", 9223372036854775808],
    ["-9223372036854776000", "int_overflow", -9223372036854775808],
    ["1.000000000000000000001", "cast_failed", 1],
    ["1e-400", "cast_failed", 0],
  ] as const) {
    for (const input of [token, JSON.stringify(token)]) {
      const result = runVectorCases(parseFixturePayload(rawCase(parserSpec, `[${input}]`))).vectorResults[0]!.result;
      assert.ok(result.matched);
      assert.deepEqual(result.fields["int"], error(reason), token);
      assert.deepEqual(result.fields["dropped"], error(reason), token);
      assert.deepEqual(result.fields["float"], { status: "ok", type: "float", value: float64ToHex(rounded) }, token);
      assert.deepEqual(result.fields["bool"], error("cast_failed"), token);
      const r = BigInt(rounded);
      assert.deepEqual(result.fields["float_int"], r > 9223372036854775807n ? error("int_overflow") : okInt(String(r)), token);
    }
  }
});

it("keeps JSON numeric scalar conversion boundaries distinct from other JSON kinds", () => {
  const from = { arg: 0 };
  const json = { op: "cast", to: "json" } as const;
  const specFields = [
    field("int", from, "int", [json]),
    field("float", from, "float", [json]),
    field("scale", from, "float", [json, { op: "scale", mul: 2 }]),
    field("unit", from, "float", [json, { op: "unit", from: "s", to: "ms" }]),
    field("seconds", from, "timestamp", [json, { op: "parse_time", format: "unix_s" }]),
    field("millis", from, "timestamp", [json, { op: "parse_time", format: "unix_ms" }]),
    field("implicit_timestamp", from, "timestamp", [json]),
    field("lower", from, "string", [json, { op: "lower" }]),
    field("enum", from, "enum", [json, { op: "enum_map", map: {}, default: "fallback" }]),
    field("mask", from, "string", [json, { op: "mask", kind: "redacted" }]),
    field("drop", from, "string", [json, { op: "drop" }]),
  ];
  const parserSpec = spec({ kind: "args", strings: ["v=", ""] }, specFields);
  const record = toVectorResult(parseRecord(parserSpec, [parseExactJson("1.001000000000000000001")]));
  assert.ok(record.matched);
  assert.deepEqual(record.fields["int"], error("type_mismatch"));
  assert.deepEqual(record.fields["float"], { status: "ok", type: "float", value: float64ToHex(1.001) });
  assert.deepEqual(record.fields["scale"], { status: "ok", type: "float", value: float64ToHex(1.001 * 2) });
  assert.deepEqual(record.fields["unit"], { status: "ok", type: "float", value: float64ToHex(1.001 * 1000) });
  assert.deepEqual(record.fields["seconds"], { status: "ok", type: "timestamp", value: 1001 });
  assert.deepEqual(record.fields["millis"], error("invalid_time"));
  assert.deepEqual(record.fields["implicit_timestamp"], error("type_mismatch"));
  const implicit = toVectorResult(parseRecord(parserSpec, [parseExactJson("1")]));
  assert.ok(implicit.matched);
  assert.deepEqual(implicit.fields["implicit_timestamp"], { status: "ok", type: "timestamp", value: 1 });
  assert.deepEqual(record.fields["lower"], error("type_mismatch"));
  assert.deepEqual(record.fields["enum"], error("type_mismatch"));
  assert.deepEqual(record.fields["mask"], { status: "redacted", token: "<redacted>" });
  assert.deepEqual(record.fields["drop"], { status: "dropped" });
  for (const input of ['{"v":9223372036854775000}', '[9223372036854775000]', '"9223372036854775000"', "true"]) {
    const result = toVectorResult(parseRecord(parserSpec, [input]));
    assert.ok(result.matched);
    assert.deepEqual(result.fields["int"], error("type_mismatch"), input);
    assert.deepEqual(result.fields["float"], error("type_mismatch"), input);
  }
  const nested = parseExactJson('{"a":[9223372036854775000,-9223372036854776000,9007199254740992]}');
  assert.equal(stringifyVectorJson(nested), '{"a":[9223372036854775000,-9223372036854776000,9007199254740992]}');
  for (const token of ["0", "-0", "1e21", "1e23", "1e309", "-1e-400"]) {
    const parsed = parseExactJson(token);
    assert.equal(canonicalizeJson(parseExactJson(stringifyVectorJson(parsed))), canonicalizeJson(parsed), token);
  }
});
