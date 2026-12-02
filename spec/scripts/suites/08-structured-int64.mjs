import {
  argsInput,
  argsSpec,
  field,
  match,
  objectInput,
  objectMembers,
  objectSpec,
  okFloatHex,
  okInt,
  okStr,
  parseErr,
  rawNumber,
  vec,
} from "../lib/vector-builders.mjs";

const castInt = { op: "cast", to: "int" };
const castFloat = { op: "cast", to: "float" };
const castString = { op: "cast", to: "string" };
const identityScale = { op: "scale", mul: 1 };

const fractional = {
  implicit: parseErr("type_mismatch"),
  explicit: parseErr("cast_failed"),
  int_string: parseErr("cast_failed"),
};
const overflow = {
  implicit: parseErr("int_overflow"),
  explicit: parseErr("int_overflow"),
  int_string: parseErr("int_overflow"),
};
const exact = (value) => ({
  implicit: okInt(value),
  explicit: okInt(value),
  int_string: okStr(value),
});

// Authored decimal integer strings are the oracle, not the result of
// converting the source tokens to JS numbers or invoking the reference.
const integerCases = [
  ["safe_edge", "9007199254740991", exact("9007199254740991")],
  ["above_safe", "9007199254740993", exact("9007199254740993")],
  ["below_safe", "-9007199254740993", exact("-9007199254740993")],
  ["max", "9223372036854775807", exact("9223372036854775807")],
  ["min", "-9223372036854775808", exact("-9223372036854775808")],
  ["max_neighbor_decimal", "9223372036854775806.0", exact("9223372036854775806")],
  ["min_neighbor_decimal", "-9223372036854775807.000", exact("-9223372036854775807")],
  ["max_exponent", "9.223372036854775807e18", exact("9223372036854775807")],
  ["min_exponent", "-9.223372036854775808E+18", exact("-9223372036854775808")],
  ["negative_exponent", "922337203685477580700e-2", exact("9223372036854775807")],
  ["decimal_shift", "0.00009223372036854775807e23", exact("9223372036854775807")],
  ["padded_exponent", "1e+00000000000000000000000001", exact("10")],
  ["zero_huge_exponent", "-0.000e+999999", exact("0")],
  ["zero_huge_negative_exponent", "0e-999999", exact("0")],
  ["fraction_rounds_to_one", "1.00000000000000000000001", fractional],
  ["fraction_near_safe_edge", "9007199254740992.5", fractional],
  ["negative_fraction_near_min", "-9223372036854775807.9", fractional],
  ["fraction_exponent_near_max", "9.2233720368547758071e18", fractional],
  ["underflow", "1e-400", fractional],
  ["negative_underflow", "-1e-400", fractional],
  ["huge_negative_exponent", "1e-999999", fractional],
  ["max_overflow", "9223372036854775808", overflow],
  ["min_overflow", "-9223372036854775809", overflow],
  ["max_overflow_exponent", "9.223372036854775808e18", overflow],
  ["min_overflow_exponent", "-92233720368547758090e-1", overflow],
  ["binary64_overflow", "1e309", overflow],
  ["huge_positive_exponent", "-1e999999", overflow],
];

const i64Overflow = parseErr("int_overflow");
const floatOverflow = parseErr("float_overflow");

function binary64Fields(hex, integer, afterExact) {
  const float = hex === null ? floatOverflow : okFloatHex(hex);
  return {
    float,
    cast_float: float,
    via_float: integer,
    via_scale: integer,
    int_then_scale: afterExact,
    int_then_float: afterExact,
  };
}

// Different fields select the same numeric source with different pipelines.
// In particular a leading cast(float) or scale(1) must not resurrect the
// exact source on a later cast(int), even if its rounded result is integral.
const mixedCases = [
  ["above_safe", "9007199254740993", exact("9007199254740993"),
    binary64Fields("4340000000000000", okInt("9007199254740992"), okInt("9007199254740992"))],
  ["max", "9223372036854775807", exact("9223372036854775807"),
    binary64Fields("43e0000000000000", i64Overflow, i64Overflow)],
  ["min_overflow", "-9223372036854775809", overflow,
    binary64Fields("c3e0000000000000", okInt("-9223372036854775808"), i64Overflow)],
  ["negative_fraction", "-9223372036854775807.9", fractional,
    binary64Fields("c3e0000000000000", okInt("-9223372036854775808"), parseErr("cast_failed"))],
  ["fraction_rounds_to_one", "1.00000000000000000000001", fractional,
    binary64Fields("3ff0000000000000", okInt("1"), parseErr("cast_failed"))],
  ["negative_underflow", "-1e-400", fractional,
    binary64Fields("8000000000000000", okInt("0"), parseErr("cast_failed"))],
  ["negative_zero", "-0.0e2", exact("0"),
    binary64Fields("8000000000000000", okInt("0"), okInt("0"))],
  ["binary64_overflow", "1e309", overflow,
    binary64Fields(null, floatOverflow, i64Overflow)],
];

export function buildSuite08() {
  const vectors = [];
  const jsonVectors = [];
  const chainVectors = [];
  for (const kind of ["object", "args"]) {
    const from = kind === "object" ? { path: "payload.v" } : { arg: 1 };
    const strings = ["label=", " v=", ""];
    const body = (v) => ({ payload: { v } });
    const args = (v) => ["label", v];
    const input = (v) => kind === "object"
      ? objectInput(body(v))
      : argsInput(strings, args(v));
    const makeSpec = (suffix, declarations, sample, sampleExpect) => {
      const fields = declarations.map(([name, type, transforms], index) =>
        field({ id: `fld_08${kind}${suffix}${index}`, name, from, type, transforms }));
      const common = {
        template: `tpl_08${kind}${suffix}`,
        event: `conformance.structured_int64.${kind}`,
        fields,
        sampleExpect,
      };
      return kind === "object"
        ? objectSpec({ ...common, shape: ["payload.v"], sampleObject: body(sample) })
        : argsSpec({ ...common, strings, sampleArgs: args(sample) });
    };
    const declarations = [
      ["implicit", "int"],
      ["explicit", "int", [castInt]],
      ["int_string", "string", [castInt, castString]],
    ];
    const sampleExpect = { implicit: 1, explicit: 1, int_string: "1" };
    const intSpec = makeSpec("int", declarations, 1, sampleExpect);
    for (const [name, token, expected] of integerCases) {
      vectors.push(vec({
        id: `vec_structured_int64_${kind}_${name}`,
        description: `Structured ${kind} Int64 conversion of JSON number ${token}`,
        tags: ["boundary:structured_int64"],
        spec: intSpec,
        input: input(rawNumber(token)),
        expected: match(expected),
      }));
    }

    const mixedSpec = makeSpec("mixed", [
      ...declarations,
      ["float", "float"],
      ["cast_float", "float", [castFloat]],
      ["via_float", "int", [castFloat, castInt]],
      ["via_scale", "int", [identityScale, castInt]],
      ["int_then_scale", "int", [castInt, identityScale, castInt]],
      ["int_then_float", "int", [castInt, castFloat, castInt]],
    ], 1, { ...sampleExpect, float: 1, cast_float: 1, via_float: 1, via_scale: 1, int_then_scale: 1, int_then_float: 1 });

    for (const [name, token, intFields, floatFields] of mixedCases) {
      vectors.push(vec({
        id: `vec_structured_int64_${kind}_mixed_${name}`,
        description: `Structured ${kind} exact and binary64 conversion of JSON number ${token}`,
        tags: ["boundary:structured_int64", "boundary:int64_binary64_conversion"],
        spec: mixedSpec,
        input: input(rawNumber(token)),
        expected: match({ ...intFields, ...floatFields }),
      }));
    }

    // Exercise an exact, unquoted integer expectation in an embedded test
    // without depending on fixture-only provenance in the programmatic API.
    // The sample's direct string-to-int cast retains its existing grammar;
    // the vector uses a raw numeric input through the same leading cast.
    const expectSpec = makeSpec("expect", [["explicit", "int", [castInt]]],
      "9007199254740993", { explicit: rawNumber("9.007199254740993e15") });
    vectors.push(vec({
      id: `vec_structured_int64_${kind}_exact_expectation`,
      description: "Exact leading cast(int) with an unsafe numeric embedded test expectation",
      tags: ["boundary:structured_int64", "boundary:exact_int_expectation"],
      spec: expectSpec,
      input: input(rawNumber("9007199254740993")),
      expected: match({ explicit: okInt("9007199254740993") }),
    }));

    const jsonSpec = makeSpec("json", [["as_json", "json"]], rawNumber("9007199254740993"),
      { as_json: rawNumber("9007199254740993") });
    for (const [name, token, expected] of [
      ["above_safe", "9007199254740993", "9007199254740993"],
      ["max", "9223372036854775807", "9223372036854775807"],
      ["min", "-9223372036854775808", "-9223372036854775808"],
      ["max_decimal", "9223372036854775807.0", "9223372036854775807"],
      ["above_max_decimal", "9223372036854775808.0", "9223372036854775808"],
    ]) {
      jsonVectors.push(vec({
        id: `vec_structured_json_${kind}_${name}`,
        description: `Exact structured JSON number ${token} from retained T2.1.6 disagreements`,
        tags: ["boundary:structured_json_number"],
        spec: jsonSpec,
        input: input(rawNumber(token)),
        expected: match({ as_json: { status: "ok", type: "json", value: rawNumber(expected) } }),
      }));
    }

    const castJson = { op: "cast", to: "json" };
    for (const [name, token, floatHex] of [
      ["roundtrip_integer", "9007199254740992", "4340000000000000"],
      ["wide_integer", "9007199254740993", "4340000000000000"],
      ["fraction_rounds_to_one", "1.000000000000000000001", "3ff0000000000000"],
    ]) {
      const sample = rawNumber(token);
      const chainSpec = makeSpec("jsonchain" + name.replaceAll("_", ""), [
        ["as_json", "json"],
        ["json_text", "string", [castJson, castString]],
        ["as_float", "float", [castFloat]],
      ], sample, { as_json: sample, json_text: token, as_float: Number(token) });
      chainVectors.push(vec({
        id: `vec_structured_json_${kind}_chain_${name}`,
        description: "A JSON-to-string chain retains its numeric value while cast(float) explicitly uses binary64",
        tags: ["boundary:structured_json_number", "transform:cast"],
        spec: chainSpec,
        input: input(sample),
        expected: match({
          as_json: { status: "ok", type: "json", value: sample },
          json_text: okStr(token),
          as_float: okFloatHex(floatHex),
        }),
      }));
    }

    if (kind === "object") {
      for (const [name, first, last, expected] of [
        ["duplicate_last_wins", "9007199254740992", "9007199254740993", exact("9007199254740993")],
        ["duplicate_reverse", "9007199254740993", "9007199254740992", exact("9007199254740992")],
      ]) {
        vectors.push(vec({
          id: `vec_structured_int64_object_${name}`,
          description: "The last duplicate member supplies the numeric lexeme, even when both round to the same double",
          tags: ["boundary:structured_int64", "ambiguity:duplicate_object_key"],
          spec: intSpec,
          input: objectInput({ payload: objectMembers([
            ["v", rawNumber(first)],
            ["v", rawNumber(last)],
          ]) }),
          expected: match(expected),
        }));
      }
    }
  }

  return {
    suite: "08-structured-int64",
    description: "Exact typed structured Int64 inputs and expectations; explicit binary64 conversion boundaries",
    vectors: [...vectors, ...jsonVectors, ...chainVectors],
  };
}
