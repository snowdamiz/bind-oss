import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { it } from "vitest";
import {
  evaluateFieldValue, ExactJsonNumber, parseExactJson, parseFixturePayload, parseRecord, runVectorCases, stringifyVectorJson, toVectorResult,
  type ParserField, type ParserSpec, type RuntimeOptions, type Transform,
} from "../src/index.js";

const json = { op: "cast", to: "json" } satisfies Transform;
const hash = { op: "hash", kind: "user" } satisfies Transform;
const opts = {
  hashKeys: { edgeKey: "bind-conformance-edge-key-v1", serverKey: "bind-conformance-server-key-v1" },
} satisfies RuntimeOptions;

function tag(preimage: string): string {
  const inner = createHmac("sha256", opts.hashKeys.edgeKey).update(preimage, "utf8").digest();
  return "<user:" + createHmac("sha256", opts.hashKeys.serverKey).update(inner).digest("hex").slice(0, 16) + ">";
}

function field(name: string, type: ParserField["type"], transforms: readonly Transform[]): ParserField {
  return { id: "fld_" + name, name, from: { arg: 0 }, type, semantic: "unknown", transforms };
}

const failure = (code: string) => ({ status: "parse_error", code });
const spec: ParserSpec = {
  spec_version: 1, template: "tpl_jsonscalar", event: "review.json_scalar", version: 1,
  status: "active", origin: "agent", source: { kind: "mined" },
  match: { kind: "args", strings: ["v=", ""] }, tests: [],
  fields: [
    field("hash", "string", [json, hash]),
    field("repeat", "string", [json, json, hash, { op: "cast", to: "string" },
      { op: "lower" }, { op: "hash", kind: "other" }]),
    field("redacted", "int", [json, hash]),
    field("dropped", "string", [json, hash, { op: "drop" }]),
    field("bool", "bool", [json]),
  ],
};

it("hashes only finite JSON numeric scalars and booleans with canonical preimages", () => {
  for (const [input, preimage, bool] of [
    [parseExactJson("1.000000000000000000001"), "1", null],
    [parseExactJson("9007199254740993"), "9007199254740992", null],
    ["4.2e1", "42", null],
    [-0, "0", false],
    ["1.00", "1", true],
    [1n, "1", true],
    [true, "true", null],
    [false, "false", null],
  ] as const) {
    const result = toVectorResult(parseRecord(spec, [input], opts));
    assert.ok(result.matched);
    const wanted = tag(preimage);
    assert.deepEqual(result.fields, {
      hash: { status: "ok", type: "string", value: wanted },
      repeat: { status: "ok", type: "string", value: wanted },
      redacted: { status: "redacted", token: wanted },
      dropped: { status: "dropped" },
      bool: bool === null ? failure("type_mismatch") : { status: "ok", type: "bool", value: bool },
    });
  }
  for (const input of ['"1"', '"true"', "null", "[1]", '{"n":1}', "1e309"]) {
    const result = toVectorResult(parseRecord(spec, [input], opts));
    assert.ok(result.matched);
    assert.deepEqual(result.fields, Object.fromEntries(spec.fields.map((f) => [f.name, failure("type_mismatch")])), input);
  }
  const missing = toVectorResult(parseRecord(spec, [null], opts));
  assert.ok(missing.matched);
  assert.deepEqual(missing.fields, Object.fromEntries(spec.fields.map((f) => [f.name, { status: "missing" }])));
  const noKeys = toVectorResult(parseRecord(spec, [1]));
  assert.ok(noKeys.matched);
  assert.deepEqual(noKeys.fields["hash"], failure("type_mismatch"));
  assert.deepEqual(noKeys.fields["dropped"], failure("type_mismatch"));
  assert.deepEqual(noKeys.fields["bool"], { status: "ok", type: "bool", value: true });
});

it("does not generalize implicit bool to direct numbers or unwrap JSON booleans", () => {
  const direct = field("direct", "bool", []);
  const wrapped = field("wrapped", "bool", [json]);
  assert.equal(evaluateFieldValue(1, direct, {}).status, "error");
  assert.deepEqual(evaluateFieldValue(true, direct, {}), { status: "ok", value: true });
  assert.equal(evaluateFieldValue(true, wrapped, {}).status, "error");
  assert.equal(evaluateFieldValue("1e-400", wrapped, {}).status, "error");
  assert.equal(evaluateFieldValue("1.000000000000000000001", wrapped, {}).status, "error");
});

it("keeps exact numeric source authority for a leading fixture bool cast", () => {
  const bool = { op: "cast", to: "bool" } satisfies Transform;
  const directSpec: ParserSpec = { ...spec, fields: [
    field("value", "bool", [bool]),
    field("hash", "string", [bool, json, hash]),
  ] };
  const base = JSON.stringify({ spec: directSpec, input: ["RAW"] });
  for (const [source, expected] of [
    ["1.00", true], ["-0.0", false], ["1.000000000000000000001", null],
    ["1e-400", null], ["2", null], ["1e309", null],
  ] as const) {
    const fixtures = parseFixturePayload(base.replace('"RAW"', source));
    const report = runVectorCases(fixtures, opts);
    const result = report.vectorResults[0]?.result;
    assert.ok(result && result.matched);
    assert.deepEqual(result.fields, {
      value: expected === null ? failure("cast_failed") : { status: "ok", type: "bool", value: expected },
      hash: expected === null ? failure("cast_failed") : { status: "ok", type: "string", value: tag(String(expected)) },
    }, source);
  }
  // An ordinary caller only supplies its actual represented JS number.
  const represented = toVectorResult(parseRecord(directSpec, [Number("1.000000000000000000001")], opts));
  assert.ok(represented.matched);
  assert.deepEqual(represented.fields["value"], { status: "ok", type: "bool", value: true });
});

it("re-enters hash according to the new typed kind after an explicit conversion", () => {
  const castInt = { op: "cast", to: "int" } satisfies Transform;
  const castFloat = { op: "cast", to: "float" } satisfies Transform;
  const castBool = { op: "cast", to: "bool" } satisfies Transform;
  const raw = "9007199254740993";
  for (const [transforms, preimage] of [
    [[json, castInt, hash], "9007199254740993"],
    [[json, castInt, json, hash], "9007199254740992"],
    [[json, castFloat, hash], "9007199254740992"],
  ] as const) {
    assert.deepEqual(evaluateFieldValue(raw, field("hash", "string", transforms), opts), {
      status: "ok", value: tag(preimage), pseudonymized: true,
    });
  }
  assert.deepEqual(evaluateFieldValue("1.00", field("hash", "string", [json, castBool, json, hash]), opts), {
    status: "ok", value: tag("true"), pseudonymized: true,
  });
  // The explicit float conversion consumes the exact number and subsequent
  // casts observe the represented one; the original fraction cannot re-enter.
  assert.deepEqual(evaluateFieldValue("1.000000000000000000001",
    field("bool", "bool", [json, castFloat, json]), {}), { status: "ok", value: true });
});

it("uses the existing exact integral timestamp runtime lane after JSON casting", () => {
  // This is a TS runtime consistency test, not a golden choice for the
  // reference's open implicit timestamp coercion or result/storage domain.
  const implicit = field("ts", "timestamp", [json]);
  const repeated = field("ts", "timestamp", [json, json]);
  const explicit = field("ts", "timestamp", [json, { op: "parse_time", format: "unix_ms" }]);
  for (const [input, expected] of [["1", 1], ["-1.00", -1], ["4.2e1", 42], ["-0.0", 0]] as const) {
    for (const route of [implicit, repeated, explicit]) {
      assert.deepEqual(evaluateFieldValue(input, route, {}), {
        status: "ok", value: expected, int64: BigInt(expected),
      });
    }
  }
  for (const input of ["1.25", "1.000000000000000000001", "true", "false", "null", '"1"', "[1]", '{"n":1}']) {
    const result = evaluateFieldValue(input, implicit, {});
    assert.ok(result.status === "error");
    assert.equal(result.code, "TYPE_MISMATCH_TIMESTAMP");
    const parsed = evaluateFieldValue(input, explicit, {});
    assert.ok(parsed.status === "error");
    assert.equal(parsed.code, "INVALID_TIMESTAMP");
  }
  const excess = "9223372036854775808";
  const overflow = evaluateFieldValue(excess, implicit, {});
  assert.ok(overflow.status === "error");
  assert.equal(overflow.code, "INT64_OVERFLOW");
  const explicitOverflow = evaluateFieldValue(excess, explicit, {});
  assert.ok(explicitOverflow.status === "error");
  assert.equal(explicitOverflow.code, "INVALID_TIMESTAMP");
});

it("keeps binary64 tie text distinct from preserved source JSON spelling and typed text", () => {
  const raw = "1000000000000000.2500";
  const value = Buffer.from("430c6bf526340002", "hex").readDoubleBE();
  const directHash = field("hash", "string", [hash]);
  const jsonHash = field("hash", "string", [json, hash]);
  const floatString = field("string", "string", [{ op: "cast", to: "float" }, { op: "cast", to: "string" }]);
  const jsonString = field("string", "string", [json, { op: "cast", to: "string" }]);
  const directString = field("string", "string", [{ op: "cast", to: "string" }]);

  for (const input of [value, new ExactJsonNumber(raw)]) {
    assert.deepEqual(evaluateFieldValue(input, directHash, opts), {
      status: "ok", value: "<user:a3175d10dde41e9c>", pseudonymized: true,
    });
  }
  assert.deepEqual(evaluateFieldValue(-value, directHash, opts), {
    status: "ok", value: "<user:fd714fbe6ddbed1d>", pseudonymized: true,
  });
  assert.deepEqual(evaluateFieldValue(raw, directHash, opts), {
    status: "ok", value: tag(raw), pseudonymized: true,
  });
  assert.deepEqual(evaluateFieldValue(raw, jsonHash, opts), {
    status: "ok", value: "<user:a3175d10dde41e9c>", pseudonymized: true,
  });
  assert.deepEqual(evaluateFieldValue(raw, floatString, {}), {
    status: "ok", value: "1000000000000000.3",
  });
  assert.deepEqual(evaluateFieldValue(raw, jsonString, {}), { status: "ok", value: raw });

  const fixtureSpec: ParserSpec = { ...spec, fields: [
    { ...directString, id: "fld_direct", name: "direct" },
    { ...jsonString, id: "fld_json", name: "json" },
    { ...floatString, id: "fld_float", name: "float" },
  ] };
  for (const [source, floatText] of [
    ["1.00", "1"], ["-0.0", "0"], ["4.2e1", "42"], ["1e-6", "0.000001"],
    ["1e21", "1e+21"], [raw, "1000000000000000.3"],
  ] as const) {
    const fixture = JSON.stringify({ spec: fixtureSpec, input: ["RAW"] }).replace('"RAW"', source);
    const result = runVectorCases(parseFixturePayload(fixture)).vectorResults[0]?.result;
    assert.ok(result && result.matched);
    assert.deepEqual(result.fields, {
      direct: { status: "ok", type: "string", value: source },
      json: { status: "ok", type: "string", value: source },
      float: { status: "ok", type: "string", value: floatText },
    });
  }
  const nested = ' { "n" : [1.00,-0.0,4.2e1,1e-6,1e21] } ';
  assert.deepEqual(evaluateFieldValue(nested, jsonString, {}), {
    status: "ok", value: '{"n":[1.00,-0.0,4.2e1,1e-6,1e21]}',
  });
  assert.equal(stringifyVectorJson(parseExactJson("1.00")), "1");
  assert.deepEqual(evaluateFieldValue(new ExactJsonNumber("1e309"), directHash, opts).status, "error");
});

it("unit multiplies represented binary64 even when the output is Int64", () => {
  const unit = { op: "unit", from: "s", to: "ms" } satisfies Transform;
  const target = field("amount", "int", [unit]);
  const exact = 9007199254740993n;
  const expected = 9007199254740992000n;
  assert.deepEqual(evaluateFieldValue(exact, target, {}), {
    status: "ok", value: expected, int64: expected,
  });
  assert.deepEqual(evaluateFieldValue(exact, field("amount", "int", [json, unit]), {}), {
    status: "ok", value: expected, int64: expected,
  });
  assert.deepEqual(evaluateFieldValue(exact, field("amount", "int", [{ op: "cast", to: "int" }, unit]), {}), {
    status: "ok", value: expected, int64: expected,
  });
});
