import assert from "node:assert/strict";
import { jsonSourceKindProbes } from "./json-source-kind-cases.mjs";

import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { buildAllArtifacts, VECTORS_DIR } from "../scripts/build-vectors.mjs";
import { canonicalFloatText } from "../scripts/lib/float-text.mjs";
import {
  isJsonNumberToken,
  exactStructuredJson,
  exactDecimalIdentity,
  exactJsonText,
  exactJsonInt64,
  numberSource,
  parseJsonWithNumberSources,
} from "../scripts/lib/json-number-source.mjs";
import {
  objectMembers,
  rawNumber,
  stringifyVectorDocument,
} from "../scripts/lib/vector-builders.mjs";
import {
  createVectorValidator,
  evaluateVector,
  validateVectorSuiteDocument,
} from "../scripts/validate-vectors.mjs";

const suiteFile = path.join(VECTORS_DIR, "suites/08-structured-int64.json");
const suiteRaw = fs.readFileSync(suiteFile, "utf8");
const suite = parseJsonWithNumberSources(suiteRaw);
const validator = createVectorValidator();

describe("Structured Int64 source tokens", () => {
  it("emits only valid JSON numeric tokens, with no rounding, quoting or placeholder substitution", () => {
    for (const token of ["9007199254740993", "9223372036854775807.00", "-1e-400", "1e309", "-0e+02"]) {
      assert.equal(isJsonNumberToken(token), true, token);
      assert.equal(stringifyVectorDocument({ x: rawNumber(token) }), `{\n  "x": ${token}\n}`);
    }
    for (const token of ["", "01", "+1", ".5", "1.", "1e+", "NaN", "Infinity", " 1", "1\n", "1 2", "1, \"x\": 2", "\"3\"", 1]) {
      assert.equal(isJsonNumberToken(token), false, String(token));
      assert.throws(() => rawNumber(token), /Invalid raw JSON number token/);
    }
    const doc = {
      x: objectMembers([["v", rawNumber("9007199254740992")], ["v", rawNumber("9007199254740993")]]),
      literal: "9007199254740993",
      arbitrary: { token: "9007199254740993" },
    };
    const decoded = parseJsonWithNumberSources(stringifyVectorDocument(doc));
    assert.equal(numberSource(decoded.x, "v"), "9007199254740993");
    assert.equal(decoded.literal, "9007199254740993");
    assert.equal(decoded.arbitrary.token, "9007199254740993");
  });

  it("keeps metadata on the owning container, including escaped and overwritten member names", () => {
    const raw = String.raw`{"a":{"v":7},"\u0061":{"v":9007199254740992,"\u0076":9007199254740993,"x":1,"x":false},"b":[9007199254740992,9007199254740993,-0e2,1e309],"__proto__":{"n":1e-400},"q":3,"q":{"n":9},"r":{"stale":5},"r":0}`;
    const decoded = parseJsonWithNumberSources(raw);
    assert.deepEqual(decoded, JSON.parse(raw));
    assert.equal(numberSource(decoded.a, "v"), "9007199254740993");
    assert.equal(numberSource(decoded.a, "x"), undefined);
    assert.equal(numberSource(decoded.b, 0), "9007199254740992");
    assert.equal(numberSource(decoded.b, 1), "9007199254740993");
    assert.equal(numberSource(decoded.b, 2), "-0e2");
    assert.equal(numberSource(decoded.b, 3), "1e309");
    assert.equal(numberSource(decoded["__proto__"], "n"), "1e-400");
    assert.equal(numberSource(decoded, "q"), undefined);
    assert.equal(numberSource(decoded.q, "n"), "9");
    assert.equal(numberSource(decoded, "r"), "0");
    assert.equal(numberSource(structuredClone(decoded.a), "v"), undefined);
    decoded.a.v = 42;
    assert.equal(numberSource(decoded.a, "v"), undefined);
    assert.throws(() => parseJsonWithNumberSources('{"x":01}'), SyntaxError);
  });

  it("indexes deeply nested fixtures iteratively without recursive JSON revivers", () => {
    const depth = 20000;
    let decoded = parseJsonWithNumberSources("[".repeat(depth) + "9007199254740993" + "]".repeat(depth));
    for (let i = 1; i < depth; i++) decoded = decoded[0];
    assert.equal(numberSource(decoded, 0), "9007199254740993");
    assert.equal(decoded[0], 9007199254740992);
  });

  it("checks integrality before range and bounds work even with huge exponents and long mantissas", () => {
    const zeros = "0".repeat(2000);
    for (const [token, expected] of [
      ["9223372036854775807" + zeros + "e-2000", { kind: "int", value: 9223372036854775807n }],
      ["-0.00e+" + "9".repeat(2000), { kind: "int", value: 0n }],
      ["1e+" + zeros + "1", { kind: "int", value: 10n }],
      ["92233720368547758080.1", { kind: "fractional" }],
      ["-" + "9".repeat(2000), { kind: "overflow" }],
      ["0." + zeros + "1", { kind: "fractional" }],
      ["1e-" + "9".repeat(2000), { kind: "fractional" }],
      ["1e+" + "9".repeat(2000), { kind: "overflow" }],
    ]) {
      assert.deepEqual(exactJsonInt64(token), expected);
    }
  });

  it("validates the new shared suite (schemas, reference outputs and all embedded tests) deterministically", () => {
    const rebuilt = buildAllArtifacts().suiteFiles.find((f) => f.relFile === "suites/08-structured-int64.json");
    assert.equal(rebuilt.jsonText, suiteRaw);
    assert.equal(suite.vectors.length, 90);
    assert.deepEqual(validateVectorSuiteDocument(suite, validator), []);
  });

  it("does not change direct JS-number semantics or use exact metadata in a later cast", () => {
    const v = suite.vectors.find((v) => v.id === "vec_structured_int64_object_mixed_above_safe");
    const decoded = v.input.object.payload.v;
    assert.equal(decoded, 9007199254740992);
    const raw = evaluateVector(v.spec, v.input, suite.context);
    assert.deepEqual(raw, v.expected);
    const programmatic = evaluateVector(v.spec, { kind: "object", object: { payload: { v: decoded } } }, suite.context);
    assert.equal(programmatic.fields.implicit.value, "9007199254740992");
    assert.equal(programmatic.fields.explicit.value, "9007199254740992");
    assert.equal(raw.fields.implicit.value, "9007199254740993");
    assert.equal(raw.fields.explicit.value, "9007199254740993");
    for (const name of ["via_float", "via_scale", "int_then_float", "int_then_scale"]) {
      assert.equal(raw.fields[name].value, "9007199254740992", name);
    }
    assert.equal(raw.fields.float.value, programmatic.fields.float.value);
    assert.equal(raw.fields.cast_float.value, programmatic.fields.cast_float.value);
  });

  it("retains exact JSON numbers independently of typed integer source conversion", () => {
    const v = suite.vectors.find((v) => v.id === "vec_structured_int64_object_above_safe");
    const spec = {
      ...v.spec,
      fields: [
        { ...v.spec.fields[0], transforms: [] },
        { id: "fld_08json", name: "json", type: "json", semantic: "unknown", from: { path: "payload" } },
      ],
    };
    const withSources = evaluateVector(spec, v.input, suite.context);
    const decodedOnly = evaluateVector(spec, structuredClone(v.input), suite.context);
    assert.equal(withSources.fields.implicit.value, "9007199254740993");
    assert.deepEqual(withSources.fields.json, { status: "ok", type: "json", value: { v: 9007199254740993n } });
    assert.deepEqual(decodedOnly.fields.json, { status: "ok", type: "json", value: { v: 9007199254740992 } });
  });

  it("rejects rounded JSON expectations at both vector and embedded-test boundaries", () => {
    const v = suite.vectors.find((v) => v.id === "vec_structured_json_object_above_safe");
    for (const token of ["9007199254740993", "9.007199254740993e15", "90071992547409930e-1", "9007199254740992", "9007199254740993.1"]) {
      const source = rawNumber("9007199254740993");
      const expected = rawNumber(token);
      const testVector = {
        ...v,
        input: { kind: "object", object: { payload: { v: source } } },
        expected: { matched: true, fields: { as_json: { status: "ok", type: "json", value: expected } } },
        spec: { ...v.spec, tests: [{ object: { payload: { v: source } }, expect: { as_json: expected } }] },
      };
      const doc = parseJsonWithNumberSources(stringifyVectorDocument({ ...suite, vectors: [testVector] }));
      const errors = validateVectorSuiteDocument(doc, validator);
      if (token === "9007199254740992" || token === "9007199254740993.1") {
        assert.ok(errors.some((e) => e.includes("reference evaluator mismatch")), token);
        assert.ok(errors.some((e) => e.includes("spec.tests[0] expectation mismatch")), token);
      } else assert.deepEqual(errors, [], token);
    }
  });

  it("checks embedded object/args int expectations using their exact numeric source, not their rounded doubles", () => {
    for (const kind of ["object", "args"]) {
      const v = suite.vectors.find((v) => v.id === `vec_structured_int64_${kind}_exact_expectation`);
      const input = kind === "object"
        ? { object: { payload: { v: rawNumber("9007199254740993") } } }
        : { args: ["label", rawNumber("9007199254740993")] };

      // Encode the programmatically selected vector's input explicitly
      // because its in-memory JS number has already rounded.
      const check = (source, expected) => {
        const sample = kind === "object"
          ? { object: { payload: { v: rawNumber(source) } } }
          : { args: ["label", rawNumber(source)] };
        const spec = { ...v.spec, tests: [{ ...sample, expect: { explicit: rawNumber(expected) } }] };
        const testSuite = parseJsonWithNumberSources(stringifyVectorDocument({
          ...suite,
          vectors: [{ ...v, spec, input: { ...v.input, ...input } }],
        }));
        return validateVectorSuiteDocument(testSuite, validator);
      };
      for (const expected of ["9007199254740993", "90071992547409930e-1", "9.007199254740993e15"]) {
        assert.deepEqual(check("9007199254740993", expected), [], kind + " " + expected);
      }
      for (const expected of ["9007199254740992", "9007199254740993.1", "9007199254740992.5"]) {
        assert.ok(check("9007199254740993", expected).some((e) => e.includes("spec.tests[0] expectation mismatch")),
          kind + " " + expected);
      }
      assert.ok(check("0", "1e-400").some((e) => e.includes("spec.tests[0] expectation mismatch")));
      assert.ok(check("0", "9223372036854775808").some((e) => e.includes("spec.tests[0] expectation mismatch")));
    }
  });
});

it("evaluates schema-valid exact numeric casts including JSON-to-string chains", () => {
  for (const kind of ["object", "args"]) {
    const v = suite.vectors.find((v) => v.id === `vec_structured_json_${kind}_above_safe`);
    const fields = [
      { ...v.spec.fields[0], id: v.spec.fields[0].id + "j", name: "json_text", type: "string",
        transforms: [{ op: "cast", to: "json" }, { op: "cast", to: "string" }] },
    ];
    const check = (source, text) => {
      const number = rawNumber(source);
      const sample = kind === "object" ? { object: { payload: { v: number } } } : { args: ["label", number] };
      const expected = { matched: true, fields: {
        json_text: { status: "ok", type: "string", value: text },
      } };
      const spec = { ...v.spec, fields, tests: [{ ...sample, expect: { json_text: text } }] };
      const document = parseJsonWithNumberSources(stringifyVectorDocument({
        ...suite, vectors: [{ ...v, spec, input: { ...v.input, ...sample }, expected }],
      }));
      return validateVectorSuiteDocument(document, validator);
    };
    assert.deepEqual(check("1.000000000000000000001", "1.000000000000000000001"), [], kind);
    assert.deepEqual(check("1000000000000000000001e-21", "1000000000000000000001e-21"), [], kind);
    assert.ok(check("1000000000000000000001e-21", "1.000000000000000000001")
      .some((e) => e.includes("reference evaluator mismatch")), kind);
    assert.deepEqual(check("1e-400", "1e-400"), [], kind);
    for (const wrong of ["1", "[object Object]"]) {
      assert.ok(check("1.000000000000000000001", wrong).some((e) => e.includes("reference evaluator mismatch")), kind);
    }
  }
});

it("keeps round-trippable reference numbers native and wider numbers exact", () => {
  for (const source of ["9007199254740992", "-9007199254740992", "90071992547409920e-1"]) {
    const value = exactStructuredJson(Number(source), source);
    assert.equal(typeof value, "number");
    assert.equal(JSON.stringify(value), String(Number(source)));
  }
  assert.equal(exactStructuredJson(9007199254740992, "9007199254740993"), 9007199254740993n);
});

it("preserves both decimal identity and represented integer at signed boundaries", () => {
  for (const unsigned of ["9007199254740991", "9007199254740992", "9007199254740993", "9007199254740994",
    "9223372036854774784", "9223372036854775000", "9223372036854775806", "9223372036854775807",
    "9223372036854775808", "9223372036854775809", "9223372036854776000"]) {
    for (const sign of ["", "-"]) {
      const source = sign + unsigned;
      const value = exactStructuredJson(Number(source), source);
      if (typeof value === "number") assert.equal(BigInt(value), BigInt(source), source);
      if (unsigned === "9007199254740992") assert.equal(typeof value, "number");
    }
  }
});

it("fails exact Int64 conversion at the intermediate cast, even for a non-int output", () => {
  for (const kind of ["object", "args"]) {
    const v = suite.vectors.find((v) => v.id === `vec_structured_json_${kind}_above_safe`);
    const make = (source, expected, tail = [{ op: "cast", to: "string" }]) => {
      const sample = kind === "object" ? { object: { payload: { v: rawNumber(source) } } } : { args: ["label", rawNumber(source)] };
      const fields = [{ ...v.spec.fields[0], name: "as_json", type: "string", transforms: [{ op: "cast", to: "json" }, { op: "cast", to: "int" }, ...tail] }];
      const positive = kind === "object" ? { object: { payload: { v: 1 } } } : { args: ["label", 1] };
      const spec = { ...v.spec, fields, tests: [{ ...positive, expect: tail[0].op === "drop" ? { as_json: null } : { as_json: "1" } }] };
      return parseJsonWithNumberSources(stringifyVectorDocument({ ...suite, vectors: [
        { ...v, spec, input: { ...v.input, ...sample }, expected: { matched: true, fields: { as_json: expected } } },
      ] }));
    };
    for (const source of ["9223372036854775808", "-9223372036854775809", "-9223372036854776000", "1e21", "-1e309"]) {
      const document = make(source, { status: "parse_error", code: "int_overflow" });
      const vector = document.vectors[0];
      assert.deepEqual(validateVectorSuiteDocument(document, validator), [], source);
      const wrong = make(source, { status: "ok", type: "string", value: source });
      assert.ok(validateVectorSuiteDocument(wrong, validator).some((e) => e.includes("reference evaluator mismatch")), source);
      assert.deepEqual(evaluateVector(vector.spec, vector.input, document.context), vector.expected, source);
      const dropped = make(source, { status: "parse_error", code: "int_overflow" }, [{ op: "drop" }]);
      assert.deepEqual(validateVectorSuiteDocument(dropped, validator), [], source);
      assert.deepEqual(evaluateVector(dropped.vectors[0].spec, dropped.vectors[0].input, dropped.context), dropped.vectors[0].expected);
    }
    for (const source of ["9223372036854775000", "-9223372036854775808", "9007199254740992"]) {
      const document = make(source, { status: "ok", type: "string", value: source });
      const vector = document.vectors[0];
      assert.deepEqual(validateVectorSuiteDocument(document, validator), [], source);
      assert.deepEqual(evaluateVector(vector.spec, vector.input, document.context), vector.expected, source);
    }
  }
});

it("keeps exact JSON numeric scalar casts, arithmetic and textual transforms distinct", () => {
  const v = suite.vectors.find((v) => v.id === "vec_structured_json_object_above_safe");
  const json = { op: "cast", to: "json" };
  const fields = [
    ["int", "int", [json]],
    ["bool", "bool", [json, { op: "cast", to: "bool" }]],
    ["float", "float", [json]],
    ["scaled", "float", [json, { op: "scale", mul: 2 }]],
    ["unit", "float", [json, { op: "unit", from: "s", to: "ms" }]],
    ["seconds", "timestamp", [json, { op: "parse_time", format: "unix_s" }]],
    ["millis", "timestamp", [json, { op: "parse_time", format: "unix_ms" }]],
    ["lower", "string", [json, { op: "lower" }]],
    ["enum", "enum", [json, { op: "enum_map", map: { "[object Object]": "wrong" }, default: "wrong" }]],
    ["text", "string", [json, { op: "cast", to: "string" }]],
    ["mask", "string", [json, { op: "mask", kind: "redacted" }]],
    ["drop", "string", [json, { op: "drop" }]],
  ].map(([name, type, transforms], i) => ({ ...v.spec.fields[0], id: "fld_exactroute" + i, name, type, transforms }));
  const declaration = { ...v.spec, fields };
  const err = (code) => ({ status: "parse_error", code });
  const ok = (type, value) => ({ status: "ok", type, value });
  const token = "1.001000000000000000001";
  const input = parseJsonWithNumberSources('{"kind":"object","object":{"payload":{"v":' + token + '}}}');
  const actual = evaluateVector(declaration, input, suite.context);
  assert.deepEqual(actual.fields, {
    int: err("type_mismatch"), bool: err("cast_failed"),
    float: ok("float", "3ff004189374bc6a"),
    scaled: ok("float", "400004189374bc6a"),
    unit: ok("float", "408f47ffffffffff"),
    seconds: ok("timestamp", 1001), millis: err("invalid_time"),
    lower: err("type_mismatch"), enum: err("type_mismatch"),
    text: ok("string", token), mask: { status: "redacted", token: "<redacted>" }, drop: { status: "dropped" },
  });
  for (const number of ["1", "9007199254740993", "1e23"]) {
    const input = parseJsonWithNumberSources('{"kind":"object","object":{"payload":{"v":' + number + '}}}');
    assert.deepEqual(evaluateVector(declaration, input, suite.context).fields.enum, err("type_mismatch"), number);
  }
});

it("does not promote nonnumeric JSON scalars to typed bool/text in numeric or related chains", () => {
  const document = parseJsonWithNumberSources(stringifyVectorDocument(jsonSourceKindProbes(suite)));
  const errors = validateVectorSuiteDocument(document, validator);
  assert.deepEqual(errors, []);
  const falseSuccesses = [
    // The exact R3 route and adjacent numeric/JSON-identity routes.
    ["true", "int_text", "string", "1", "1"],
    ["false", "int_text", "string", "0", "0"],
    ["quotedone", "int_text", "string", "1", "1"],
    ["quotedone", "float", "float", "3ff0000000000000", 1],
    ["quotedone", "bool", "bool", true, true],
    ["quotedone", "scale", "float", "4000000000000000", 2],
    ["quotedone", "unit", "float", "408f400000000000", 1000],
    ["quotedone", "time_unix_s", "timestamp", 1000, 1000],
    ["quotedone", "repeat_json", "json", 1, 1],
  ];
  for (const kind of ["object", "args", "text"]) {
    const negatives = kind === "text" ? [
      ...falseSuccesses,
      ["quotedone", "implicit_int", "int", "1", 1],
      ["quotedone", "implicit_float", "float", "3ff0000000000000", 1],
    ] : falseSuccesses;
    for (const [name, route, type, wrongValue, embedded] of negatives) {
      const vector = document.vectors.find((v) => v.id === `vec_json_kind_${kind}_${name}`);
      const field = vector.spec.fields.find((f) => f.name === route);
      const sample = kind === "object" ? { object: vector.input.object } :
        kind === "args" ? { args: vector.input.args } : { line: vector.input.line };
      const wrong = {
        ...vector,
        spec: { ...vector.spec, fields: [field], tests: [{ ...sample, expect: { [route]: embedded } }] },
        expected: { matched: true, fields: { [route]: { status: "ok", type, value: wrongValue } } },
      };
      const errors = validateVectorSuiteDocument({ ...document, vectors: [wrong] }, validator);
      assert.ok(errors.some((e) => e.includes("reference evaluator mismatch")), wrong.id + " " + route);
      assert.ok(errors.some((e) => e.includes("spec.tests[0] expectation mismatch")), wrong.id + " " + route);
    }
  }
});

it("dispatches hash and bool by the JSON tag, not the decoded JavaScript type", () => {
  const cast = { op: "cast", to: "json" };
  const hash = { op: "hash", kind: "user" };
  const from = { arg: 0 };
  const fields = [
    ["direct", "string", [hash]],
    ["wrapped", "string", [cast, hash]],
    ["repeated", "string", [cast, cast, hash, { op: "hash", kind: "other" }]],
    ["bool", "bool", [cast]],
  ].map(([name, type, transforms], i) => ({
    id: "fld_jsonscalar" + i, name, type, transforms, from, semantic: "unknown",
  }));
  const spec = {
    spec_version: 1, template: "tpl_jsonscalarref", event: "review.json_scalar",
    version: 1, status: "active", origin: "agent", source: { kind: "mined" },
    match: { kind: "args", strings: ["", ""] }, fields, tests: [],
  };
  const error = { status: "parse_error", code: "type_mismatch" };
  const string = (value) => ({ status: "ok", type: "string", value });
  const bool = (value) => ({ status: "ok", type: "bool", value });
  // HMAC tags are literal results for the public fixture keys over the
  // authored preimages "1", "0", "42", and "true".
  const one = string("<user:ce978329cde5f9d2>");
  const zero = string("<user:787751a3bfc98f2d>");
  const fortyTwo = string("<user:b8fc0352137b130d>");
  const truth = string("<user:7ea9adeda763ad4f>");
  for (const [raw, direct, wrapped, wantedBool] of [
    ["1.00", one, one, bool(true)],
    ["1.000000000000000000001", one, one, error],
    ["-0.0", zero, zero, bool(false)],
    ["4.2e1", fortyTwo, fortyTwo, error],
    ["true", truth, truth, error],
    ['"\\"1\\""', string("<user:0442c81525a3e6f2>"), error, error],
    ["1e309", error, error, error],
  ]) {
    const input = parseJsonWithNumberSources(`{"kind":"args","strings":["",""],"args":[${raw}]}`);
    assert.deepEqual(evaluateVector(spec, input, suite.context), {
      matched: true, fields: { direct, wrapped, repeated: wrapped, bool: wantedBool },
    }, raw);
  }
});

it("rejects tampered JSON scalar hash and rounded bool golden expectations", () => {
  const source = fs.readFileSync(path.join(VECTORS_DIR, "suites/09-json-scalar-consumers.json"), "utf8");
  const document = parseJsonWithNumberSources(source);
  assert.deepEqual(validateVectorSuiteDocument(document, validator), []);
  for (const [suffix, field, wrong] of [
    ["quoted_number", "json_hash", { status: "ok", type: "string", value: "<user:ce978329cde5f9d2>" }],
    ["fraction_rounds_to_one", "json_bool", { status: "ok", type: "bool", value: true }],
  ]) {
    const vector = parseJsonWithNumberSources(source).vectors.find((v) =>
      v.id === "vec_json_consumer_args_" + suffix);
    vector.expected.fields[field] = wrong;
    const errors = validateVectorSuiteDocument({ ...document, vectors: [vector] }, validator);
    assert.ok(errors.some((e) => e.includes("reference evaluator mismatch")), suffix);
  }
});

it("does not round a leading direct JSON bool cast or recover exact digits after float", () => {
  const cast = (to) => ({ op: "cast", to });
  const hash = { op: "hash", kind: "user" };
  const spec = {
    match: { kind: "args", strings: ["", ""] },
    fields: [
      { name: "direct", type: "bool", from: { arg: 0 }, transforms: [cast("bool")] },
      { name: "hashed_bool", type: "string", from: { arg: 0 },
        transforms: [cast("bool"), cast("json"), hash] },
      { name: "from_float", type: "bool", from: { arg: 0 },
        transforms: [cast("json"), cast("float"), cast("json")] },
    ],
  };
  const rejected = { status: "parse_error", code: "cast_failed" };
  for (const [token, represented] of [["1.000000000000000000001", true], ["1e-400", false]]) {
    const input = parseJsonWithNumberSources(`{"kind":"args","strings":["",""],"args":[${token}]}`);
    assert.deepEqual(evaluateVector(spec, input, suite.context), {
      matched: true, fields: {
        direct: rejected, hashed_bool: rejected, from_float: { status: "ok", type: "bool", value: represented },
      },
    });
  }
  const input = parseJsonWithNumberSources('{"kind":"args","strings":["",""],"args":[1.00]}');
  assert.deepEqual(evaluateVector(spec, input, suite.context), {
    matched: true, fields: {
      direct: { status: "ok", type: "bool", value: true },
      hashed_bool: { status: "ok", type: "string", value: "<user:7ea9adeda763ad4f>" },
      from_float: { status: "ok", type: "bool", value: true },
    },
  });
});

it("reference binary64 text preserves midpoint, neighbors, signs, and notation boundaries", () => {
  for (const [bits, expected] of [
    ["430c6bf526340001", "1000000000000000.1"],
    ["430c6bf526340002", "1000000000000000.3"],
    ["430c6bf526340003", "1000000000000000.4"],
    ["430c6bf526340006", "1000000000000000.8"],
    ["c30c6bf526340002", "-1000000000000000.3"],
    ["3e60000000000000", "2.9802322387695313e-8"],
    ["be60000000000000", "-2.9802322387695313e-8"],
    ["0000000000000001", "5e-324"],
    ["8000000000000001", "-5e-324"],
    ["000fffffffffffff", "2.225073858507201e-308"],
    ["0010000000000000", "2.2250738585072014e-308"],
    ["7fefffffffffffff", "1.7976931348623157e+308"],
    ["8000000000000000", "0"],
  ]) {
    const n = Buffer.from(bits, "hex").readDoubleBE();
    assert.equal(canonicalFloatText(n), expected, bits);
    assert.equal(Number(expected) === n, true, bits);
  }
  for (const [n, text] of [[1e-7, "1e-7"], [1e-6, "0.000001"], [1e20, "100000000000000000000"], [1e21, "1e+21"]]) {
    assert.equal(canonicalFloatText(n), text);
  }
  for (const n of [Infinity, -Infinity, NaN]) assert.throws(() => canonicalFloatText(n), RangeError);
});

it("lexical number spelling remains independent of reference exact numeric equality", () => {
  for (const [source, normalized] of [
    ["1.00", "1"], ["-0.0", "-0"], ["4.2e1", "42"], ["1e-6", "0.000001"],
    ["1e21", "1e+21"], ["1000000000000000.2500", "1000000000000000.25"],
  ]) {
    const lexical = exactStructuredJson(Number(source), source, true);
    const ordinary = exactStructuredJson(Number(normalized), normalized);
    assert.equal(exactJsonText(lexical), source);
    assert.equal(exactDecimalIdentity(lexical), exactDecimalIdentity(ordinary), source);
  }
  const raw = '{"n":[1.00,-0.0,4.2e1,1e-6,1e21]}';
  assert.equal(exactJsonText(exactStructuredJson(parseJsonWithNumberSources(raw), undefined, true)), raw);
  assert.equal(exactStructuredJson(1, "1.00"), 1);
});

it("rejects both tie-to-even hash and normalized spelling as false golden expectations", () => {
  const raw = fs.readFileSync(path.join(VECTORS_DIR, "suites/10-float-text-and-json-spelling.json"), "utf8");
  const doc = parseJsonWithNumberSources(raw);
  assert.deepEqual(validateVectorSuiteDocument(doc, validator), []);
  for (const [suffix, name, wrong] of [
    ["tie", "json_hash", "<user:2235d8381bf0a0ff>"],
    ["tie", "float_text", "1000000000000000.2"],
    ["decimal_one", "json_text", "1"],
  ]) {
    const vector = parseJsonWithNumberSources(raw).vectors.find((v) => v.id === "vec_float_json_args_" + suffix);
    vector.expected.fields[name] = { status: "ok", type: "string", value: wrong };
    assert.ok(validateVectorSuiteDocument({ ...doc, vectors: [vector] }, validator)
      .some((e) => e.includes("reference evaluator mismatch")), name);
  }
});
