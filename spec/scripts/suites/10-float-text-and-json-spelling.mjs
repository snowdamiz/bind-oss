import {
  argsInput, argsSpec, field, hmacTag, match, objectInput, objectSpec,
  okFloatHex, okInt, okJson, okStr, parseErr, rawNumber, redacted,
  textInput, textSpec, vec,
} from "../lib/vector-builders.mjs";

const cast = (to) => ({ op: "cast", to });
const hash = { op: "hash", kind: "user" };
const tag = (preimage) => `<user:${hmacTag(preimage)}>`;

// The midpoint and adjacent binary64 values are explicit source witnesses.
// Expected preimages are independently authored, not produced using either
// runtime's decimal formatter. The upper-even midpoint must not increment.
const scalars = [
  ["lower_neighbor", "1000000000000000.125", "1000000000000000.1", "430c6bf526340001"],
  ["tie", "1000000000000000.25", "1000000000000000.3", "430c6bf526340002"],
  ["upper_neighbor", "1000000000000000.375", "1000000000000000.4", "430c6bf526340003"],
  ["upper_even_tie", "1000000000000000.75", "1000000000000000.8", "430c6bf526340006"],
  ["negative_tie", "-1000000000000000.25", "-1000000000000000.3", "c30c6bf526340002"],
  ["negative_upper_even", "-1000000000000000.75", "-1000000000000000.8", "c30c6bf526340006"],
  ["scientific_tie", "0.0000000298023223876953125", "2.9802322387695313e-8", "3e60000000000000"],
  ["negative_scientific_tie", "-0.0000000298023223876953125", "-2.9802322387695313e-8", "be60000000000000"],
  ["subnormal", "5e-324", "5e-324", "0000000000000001"],
  ["negative_subnormal", "-5e-324", "-5e-324", "8000000000000001"],
  ["fixed_window", "1e-6", "0.000001", "3eb0c6f7a0b5ed8d"],
  ["scientific_window", "1e21", "1e+21", "444b1ae4d6e2ef50"],
  ["decimal_one", "1.00", "1", "3ff0000000000000"],
  ["negative_zero", "-0.0", "0", "8000000000000000"],
  ["exponent", "4.2e1", "42", "4045000000000000"],
  ["tie_padded", "1000000000000000.2500", "1000000000000000.3", "430c6bf526340002"],
];

export function buildSuite10() {
  const vectors = [];
  for (const kind of ["object", "args", "text"]) {
    const from = kind === "object" ? { path: "v" } : kind === "args" ? { arg: 0 } : { hole: "v" };
    const makeSpec = (suffix, declarations, sample, sampleExpect) => {
      const fields = declarations.map(([name, type, transforms], i) => field({
        id: `fld_10${kind}${suffix}${i}`, name, type, from, transforms,
      }));
      const common = {
        template: `tpl_10${kind}${suffix}`, event: `conformance.float_text.${kind}`,
        fields, sampleExpect,
      };
      return kind === "object" ? objectSpec({ ...common, shape: ["v"], sampleObject: { v: sample } })
        : kind === "args" ? argsSpec({ ...common, strings: ["v=", ""], sampleArgs: [sample] })
        : textSpec({ ...common, segments: [{ lit: "v=" }, { hole: "v", class: "rest" }], sampleLine: "v=" + sample });
    };
    const add = (name, spec, value, fields) => {
      const input = kind === "object" ? objectInput({ v: value })
        : kind === "args" ? argsInput(["v=", ""], [value]) : textInput("v=" + value);
      vectors.push(vec({
        id: `vec_float_json_${kind}_${name}`,
        description: "Typed numeric formatting, exact JSON spelling, and scalar hash boundary",
        tags: ["boundary:float_text_json_spelling", "transform:cast", "transform:hash"],
        spec, input, expected: match(fields),
      }));
    };
    const scalarSpec = makeSpec("scalar", [
      ["source_text", "string", [cast("string")]],
      ["json_text", "string", [cast("json"), cast("json"), cast("string")]],
      ["float_text", "string", [cast("float"), cast("string")]],
      ["float_bits", "float", [cast("float")]],
      ["raw_hash", "string", [hash]],
      ["json_hash", "string", [cast("json"), hash]],
      ["float_hash", "string", [cast("float"), hash]],
      ["encoded_hash", "string", [cast("json"), cast("string"), hash]],
      ["repeated_hash", "string", [cast("json"), hash, cast("string"), { op: "lower" }, { op: "hash", kind: "other" }]],
      ["nonstring_hash", "int", [cast("json"), hash]],
    ], kind === "text" ? "1" : 1, {
      source_text: "1", json_text: "1", float_text: "1", float_bits: 1,
      raw_hash: tag("1"), json_hash: tag("1"), float_hash: tag("1"),
      encoded_hash: tag("1"), repeated_hash: tag("1"), nonstring_hash: null,
    });
    const expectedScalar = (source, canonical, bits, directText) => ({
      source_text: okStr(source),
      json_text: okStr(source),
      float_text: okStr(canonical),
      float_bits: okFloatHex(bits),
      raw_hash: okStr(tag(directText ? source : canonical)),
      json_hash: okStr(tag(canonical)),
      float_hash: okStr(tag(canonical)),
      encoded_hash: okStr(tag(source)),
      repeated_hash: okStr(tag(canonical)),
      nonstring_hash: redacted(tag(canonical)),
    });
    for (const [name, source, canonical, bits] of scalars) {
      add(name, scalarSpec, kind === "text" ? source : rawNumber(source),
        expectedScalar(source, canonical, bits, kind === "text"));
      if (kind !== "text" && ["tie_padded", "decimal_one", "exponent"].includes(name)) {
        add(name + "_typed_text", scalarSpec, source, expectedScalar(source, canonical, bits, true));
      }
    }

    const encoded = '{"n":[1.00,-0.0,4.2e1,1e-6,1e21],"v":1000000000000000.2500}';
    const structured = {
      n: ["1.00", "-0.0", "4.2e1", "1e-6", "1e21"].map(rawNumber),
      v: rawNumber("1000000000000000.2500"),
    };
    const nestedSpec = makeSpec("nested", [
      ["encoded", "string", [cast("json"), cast("string")]],
      ["as_json", "json", [cast("json")]],
      ["rejected_hash", "string", [cast("json"), hash]],
      ["encoded_hash", "string", [cast("json"), cast("string"), hash]],
    ], kind === "text" ? "1" : 1, {
      encoded: "1", as_json: 1, rejected_hash: tag("1"), encoded_hash: tag("1"),
    });
    const nestedResult = {
      encoded: okStr(encoded), as_json: okJson(structured),
      rejected_hash: parseErr("type_mismatch"), encoded_hash: okStr(tag(encoded)),
    };
    add("nested_text", nestedSpec, encoded, nestedResult);
    if (kind !== "text") add("nested_record", nestedSpec, structured, nestedResult);

    const unit = { op: "unit", from: "s", to: "ms" };
    const unitSpec = makeSpec("unit", [
      ["unit_int", "int", [cast("int"), unit]],
      ["unit_float", "float", [cast("int"), unit]],
      ["typed_int_hash", "string", [cast("int"), hash]],
      ["wrapped_int_hash", "string", [cast("int"), cast("json"), hash]],
    ], kind === "text" ? "1" : 1, {
      unit_int: 1000, unit_float: 1000, typed_int_hash: tag("1"), wrapped_int_hash: tag("1"),
    });
    for (const [name, sign, bits] of [
      ["positive", "", "43df400000000000"],
      ["negative", "-", "c3df400000000000"],
    ]) {
      const int = sign + "9007199254740993";
      add("unit_" + name, unitSpec, kind === "text" ? int : rawNumber(int), {
        unit_int: okInt(sign + "9007199254740992000"),
        unit_float: okFloatHex(bits),
        typed_int_hash: okStr(tag(int)),
        wrapped_int_hash: okStr(tag(sign + "9007199254740992")),
      });
    }
  }
  return {
    suite: "10-float-text-and-json-spelling",
    description: "Incumbent binary64 nearest-shortest text with midpoint ties away from zero, source JSON spelling, and binary64 unit conversion",
    vectors,
  };
}
