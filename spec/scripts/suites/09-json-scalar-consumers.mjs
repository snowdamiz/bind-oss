import {
  argsInput, argsSpec, dropped, field, hmacTag, match, missing, objectInput,
  objectSpec, okBool, okStr, parseErr, rawNumber, redacted, textInput,
  textSpec, vec,
} from "../lib/vector-builders.mjs";

const json = { op: "cast", to: "json" };
const bool = { op: "cast", to: "bool" };
const hash = { op: "hash", kind: "user" };
const tag = (text) => `<user:${hmacTag(text)}>`;
const mismatch = parseErr("type_mismatch");
const castFailure = parseErr("cast_failed");

// Expected hash preimages are authored, not produced by the reference by
// converting the numeric tokens. In particular exact bool conversion does
// not use the rounded hash representation.
const numbers = [
  ["one", "1", "1", true],
  ["one_decimal", "1.00", "1", true],
  ["zero_exponent", "0e2", "0", false],
  ["negative_zero", "-0.0", "0", false],
  ["fraction_rounds_to_one", "1.000000000000000000001", "1", null],
  ["exponent", "4.2e1", "42", null],
  ["fixed_lower", "1e-6", "0.000001", null],
  ["scientific_lower", "1e-7", "1e-7", null],
  ["fixed_upper", "1e20", "100000000000000000000", null],
  ["scientific_upper", "1e21", "1e+21", null],
  ["negative_large", "-1.25e20", "-125000000000000000000", null],
  ["wide_integer", "9007199254740993", "9007199254740992", null],
  ["overflow", "1e309", null, null],
];

function expectedFields(directText, jsonText, boolValue, isMissing = false) {
  if (isMissing) return Object.fromEntries([
    "direct_hash", "json_hash", "repeated_hash", "nonstring_hash",
    "hash_drop", "json_bool", "explicit_bool",
  ].map((name) => [name, missing()]));
  const jsonTag = jsonText === null ? null : tag(jsonText);
  return {
    direct_hash: directText === null ? mismatch : okStr(tag(directText)),
    json_hash: jsonTag === null ? mismatch : okStr(jsonTag),
    repeated_hash: jsonTag === null ? mismatch : okStr(jsonTag),
    nonstring_hash: jsonTag === null ? mismatch : redacted(jsonTag),
    hash_drop: jsonTag === null ? mismatch : dropped(),
    json_bool: boolValue === null ? mismatch : okBool(boolValue),
    explicit_bool: boolValue === null ? castFailure : okBool(boolValue),
  };
}

export function buildSuite09() {
  const vectors = [];
  for (const kind of ["object", "args", "text"]) {
    const from = kind === "object" ? { path: "v" } : kind === "args" ? { arg: 0 } : { hole: "v" };
    const fields = [
      ["direct_hash", "string", [hash]],
      ["json_hash", "string", [json, hash]],
      ["repeated_hash", "string", [json, json, hash, { op: "cast", to: "string" }, { op: "lower" }, { op: "hash", kind: "other" }]],
      ["nonstring_hash", "int", [json, hash]],
      ["hash_drop", "string", [json, hash, { op: "drop" }]],
      ["json_bool", "bool", [json]],
      ["explicit_bool", "bool", [json, bool]],
    ].map(([name, type, transforms], i) => field({
      id: `fld_09${kind}${i}`, name, type, from, transforms,
    }));
    const common = {
      template: `tpl_09${kind}jsonscalar`,
      event: `conformance.json_scalar.${kind}`,
      fields,
      sampleExpect: {
        direct_hash: tag("1"), json_hash: tag("1"), repeated_hash: tag("1"),
        nonstring_hash: null, hash_drop: null, json_bool: true, explicit_bool: true,
      },
    };
    const spec = kind === "object"
      ? objectSpec({ ...common, shape: ["v"], sampleObject: { v: 1 } })
      : kind === "args"
        ? argsSpec({ ...common, strings: ["v=", ""], sampleArgs: [1] })
        : textSpec({ ...common, segments: [{ lit: "v=" }, { hole: "v", class: "rest" }], sampleLine: "v=1" });
    const add = (name, value, expected) => {
      const input = kind === "object" ? objectInput({ v: value })
        : kind === "args" ? argsInput(["v=", ""], [value]) : textInput("v=" + value);
      vectors.push(vec({
        id: `vec_json_consumer_${kind}_${name}`,
        description: "JSON scalar hash and exact boolean finalization preserve the source kind",
        tags: ["boundary:json_scalar_consumer", "transform:hash", "transform:cast"],
        spec, input, expected: match(expected),
      }));
    };

    for (const [name, token, text, boolValue] of numbers) {
      add(name, kind === "text" ? token : rawNumber(token),
        expectedFields(kind === "text" ? token : text, text, boolValue));
    }
    for (const token of ["true", "false"]) {
      add("json_" + token, kind === "text" ? token : token === "true",
        expectedFields(token, token, null));
    }
    // A string which parses as a JSON scalar is different from a JSON string.
    for (const [name, raw] of [
      ["quoted_number", '"1"'], ["quoted_bool", '"true"'],
      ["quoted_null", '"null"'], ["json_null", "null"],
      ["json_array", "[1]"], ["json_object", '{"n":1}'],
    ]) {
      add(name, raw, expectedFields(raw, null, null));
    }
    if (kind !== "text") {
      // Typed string -> JSON parsing must follow the same source-kind
      // decisions as direct JSON numeric tokens, without changing text hash.
      for (const [name, raw, text, value] of [
        ["number_text", "4.2e1", "42", null],
        ["one_text", "1.00", "1", true],
        ["fraction_text", "1.000000000000000000001", "1", null],
        ["overflow_text", "1e309", null, null],
        ["bool_text", "true", "true", null],
      ]) {
        add(name, raw, expectedFields(raw, text, value));
      }
      add("raw_array", [1], expectedFields(null, null, null));
      add("raw_object", { n: 1 }, expectedFields(null, null, null));
      add("raw_null", null, expectedFields(null, null, null, true));

      // Direct leading cast(bool) is already an exact numeric conversion.
      // The separately decoded number must not round to 0/1 before this cast.
      const directFields = [
        ["value", "bool", [bool]],
        ["typed_hash", "string", [bool, hash]],
        ["wrapped_hash", "string", [bool, json, hash]],
      ].map(([name, type, transforms], i) => field({
        id: `fld_09${kind}directbool${i}`, name, type, from, transforms,
      }));
      const directCommon = {
        template: `tpl_09${kind}directbool`,
        event: `conformance.json_scalar.${kind}`,
        fields: directFields,
        sampleExpect: { value: true, typed_hash: tag("true"), wrapped_hash: tag("true") },
      };
      const directSpec = kind === "object"
        ? objectSpec({ ...directCommon, shape: ["v"], sampleObject: { v: 1 } })
        : argsSpec({ ...directCommon, strings: ["v=", ""], sampleArgs: [1] });
      for (const [name, token, wanted] of [
        ["one", "1.00", true], ["zero", "-0.0", false],
        ["fraction", "1.000000000000000000001", null], ["underflow", "1e-400", null],
        ["two", "2", null], ["overflow", "1e309", null],
      ]) {
        const value = rawNumber(token);
        const hashed = wanted === null ? castFailure : okStr(tag(wanted ? "true" : "false"));
        vectors.push(vec({
          id: `vec_json_consumer_${kind}_direct_bool_${name}`,
          description: "A leading numeric bool cast checks the exact source before rounding and preserves the new kind",
          tags: ["boundary:json_scalar_consumer", "transform:cast", "transform:hash"],
          spec: directSpec,
          input: kind === "object" ? objectInput({ v: value }) : argsInput(["v=", ""], [value]),
          expected: match({
            value: wanted === null ? castFailure : okBool(wanted),
            typed_hash: hashed, wrapped_hash: hashed,
          }),
        }));
      }
    }
  }
  return {
    suite: "09-json-scalar-consumers",
    description: "JSON-tagged scalar hash and exact numeric boolean conversions across text, object, and args",
    vectors,
  };
}
