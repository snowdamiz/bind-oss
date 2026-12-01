import {
  argsInput,
  argsSpec,
  dropped,
  field,
  match,
  objectInput,
  objectSpec,
  okBool,
  okEnum,
  okFloat,
  okFloatHex,
  okInt,
  okJson,
  okStr,
  okTs,
  parseErr,
  textInput,
  textSpec,
  vec,
} from "../lib/vector-builders.mjs";

export function buildSuite04() {
  const vectors = [];

  // ---- CAST (18 vectors across all 5 targets: string, int, float, bool, json) ----
  const castStrFromIntSpec = textSpec({
    template: "tpl_04CAST001",
    event: "test.transform.cast",
    segments: [{ lit: "v=" }, { hole: "v", class: "int" }],
    fields: [
      field({
        id: "fld_04CAST0001",
        name: "v",
        from: { hole: "v" },
        type: "string",
        transforms: [{ op: "cast", to: "string" }],
      }),
    ],
    sampleLine: "v=42",
    sampleExpect: { v: "42" },
  });

  const castStrFromObjBoolSpec = objectSpec({
    template: "tpl_04CAST002",
    event: "test.transform.cast",
    shape: ["flag"],
    fields: [
      field({
        id: "fld_04CAST0002",
        name: "flag_str",
        from: { path: "flag" },
        type: "string",
        transforms: [{ op: "cast", to: "string" }],
      }),
    ],
    sampleObject: { flag: true },
    sampleExpect: { flag_str: "true" },
  });

  const castIntFromWordSpec = textSpec({
    template: "tpl_04CAST003",
    event: "test.transform.cast",
    segments: [{ lit: "v=" }, { hole: "v", class: "word" }],
    fields: [
      field({
        id: "fld_04CAST0003",
        name: "v",
        from: { hole: "v" },
        type: "int",
        transforms: [{ op: "cast", to: "int" }],
      }),
    ],
    sampleLine: "v=42",
    sampleExpect: { v: 42 },
  });

  const castIntFromObjBoolSpec = objectSpec({
    template: "tpl_04CAST004",
    event: "test.transform.cast",
    shape: ["ok"],
    fields: [
      field({
        id: "fld_04CAST0004",
        name: "ok_num",
        from: { path: "ok" },
        type: "int",
        transforms: [{ op: "cast", to: "int" }],
      }),
    ],
    sampleObject: { ok: true },
    sampleExpect: { ok_num: 1 },
  });

  const castFloatFromWordSpec = textSpec({
    template: "tpl_04CAST005",
    event: "test.transform.cast",
    segments: [{ lit: "v=" }, { hole: "v", class: "word" }],
    fields: [
      field({
        id: "fld_04CAST0005",
        name: "v",
        from: { hole: "v" },
        type: "float",
        transforms: [{ op: "cast", to: "float" }],
      }),
    ],
    sampleLine: "v=3.14",
    sampleExpect: { v: 3.14 },
  });

  const castBoolFromWordSpec = textSpec({
    template: "tpl_04CAST006",
    event: "test.transform.cast",
    segments: [{ lit: "v=" }, { hole: "v", class: "word" }],
    fields: [
      field({
        id: "fld_04CAST0006",
        name: "v",
        from: { hole: "v" },
        type: "bool",
        semantic: "flag",
        transforms: [{ op: "cast", to: "bool" }],
      }),
    ],
    sampleLine: "v=true",
    sampleExpect: { v: true },
  });

  const castBoolFromIntSpec = textSpec({
    template: "tpl_04CAST007",
    event: "test.transform.cast",
    segments: [{ lit: "v=" }, { hole: "v", class: "int" }],
    fields: [
      field({
        id: "fld_04CAST0007",
        name: "v",
        from: { hole: "v" },
        type: "bool",
        semantic: "flag",
        transforms: [{ op: "cast", to: "bool" }],
      }),
    ],
    sampleLine: "v=1",
    sampleExpect: { v: true },
  });

  const castJsonFromRestSpec = textSpec({
    template: "tpl_04CAST008",
    event: "test.transform.cast",
    segments: [{ lit: "j=" }, { hole: "j", class: "rest" }],
    fields: [
      field({
        id: "fld_04CAST0008",
        name: "j",
        from: { hole: "j" },
        type: "json",
        transforms: [{ op: "cast", to: "json" }],
      }),
    ],
    sampleLine: 'j={"ok":true}',
    sampleExpect: { j: { ok: true } },
  });

  vectors.push(
    vec({
      id: "vec_tr_cast_to_string_from_int_001",
      description: "cast to string converts int hole lexeme to string",
      tags: ["transform:cast", "cast:string", "type:string"],
      spec: castStrFromIntSpec,
      input: textInput("v=-42"),
      expected: match({ v: okStr("-42") }),
    }),
    vec({
      id: "vec_tr_cast_to_string_from_bool_002",
      description: "cast to string converts boolean object value to 'false'",
      tags: ["transform:cast", "cast:string", "type:string"],
      spec: castStrFromObjBoolSpec,
      input: objectInput({ flag: false }),
      expected: match({ flag_str: okStr("false") }),
    }),
    vec({
      id: "vec_tr_cast_to_int_signed_003",
      description: "cast to int parses signed integer from word hole",
      tags: ["transform:cast", "cast:int", "type:int"],
      spec: castIntFromWordSpec,
      input: textInput("v=-9007199254740993"),
      expected: match({ v: okInt("-9007199254740993") }),
    }),
    vec({
      id: "vec_tr_cast_to_int_plus_sign_004",
      description: "cast to int accepts leading + sign",
      tags: ["transform:cast", "cast:int", "type:int"],
      spec: castIntFromWordSpec,
      input: textInput("v=+100"),
      expected: match({ v: okInt("100") }),
    }),
    vec({
      id: "vec_tr_cast_to_int_from_bool_005",
      description: "cast to int converts boolean false to 0",
      tags: ["transform:cast", "cast:int", "type:int"],
      spec: castIntFromObjBoolSpec,
      input: objectInput({ ok: false }),
      expected: match({ ok_num: okInt("0") }),
    }),
    vec({
      id: "vec_tr_cast_to_int_fail_alpha_006",
      description: "cast to int fails with cast_failed on alphabetic word",
      tags: ["transform:cast", "cast:int", "parse_error"],
      spec: castIntFromWordSpec,
      input: textInput("v=not_a_num"),
      expected: match({ v: parseErr("cast_failed") }),
    }),
    vec({
      id: "vec_tr_cast_to_int_fail_overflow_007",
      description: "cast to int fails with int_overflow on INT64_MAX+1",
      tags: ["transform:cast", "cast:int", "parse_error", "boundary:int64_overflow"],
      spec: castIntFromWordSpec,
      input: textInput("v=9223372036854775808"),
      expected: match({ v: parseErr("int_overflow") }),
    }),
    vec({
      id: "vec_tr_cast_to_float_valid_008",
      description: "cast to float parses scientific notation from word hole",
      tags: ["transform:cast", "cast:float", "type:float", "ieee754"],
      spec: castFloatFromWordSpec,
      input: textInput("v=-1.25e-2"),
      expected: match({ v: okFloat(-0.0125) }),
    }),
    vec({
      id: "vec_tr_cast_to_float_fail_alpha_009",
      description: "cast to float fails with cast_failed on non-numeric string",
      tags: ["transform:cast", "cast:float", "parse_error"],
      spec: castFloatFromWordSpec,
      input: textInput("v=abc"),
      expected: match({ v: parseErr("cast_failed") }),
    }),
    vec({
      id: "vec_tr_cast_to_float_fail_nan_010",
      description: "cast to float rejects NaN with cast_failed",
      tags: ["transform:cast", "cast:float", "parse_error"],
      spec: castFloatFromWordSpec,
      input: textInput("v=NaN"),
      expected: match({ v: parseErr("cast_failed") }),
    }),
    vec({
      id: "vec_tr_cast_to_bool_upper_true_011",
      description: "cast to bool accepts uppercase TRUE",
      tags: ["transform:cast", "cast:bool", "type:bool"],
      spec: castBoolFromWordSpec,
      input: textInput("v=TRUE"),
      expected: match({ v: okBool(true) }),
    }),
    vec({
      id: "vec_tr_cast_to_bool_lower_false_012",
      description: "cast to bool accepts lowercase false",
      tags: ["transform:cast", "cast:bool", "type:bool"],
      spec: castBoolFromWordSpec,
      input: textInput("v=false"),
      expected: match({ v: okBool(false) }),
    }),
    vec({
      id: "vec_tr_cast_to_bool_int_one_013",
      description: "cast to bool converts integer 1 to true",
      tags: ["transform:cast", "cast:bool", "type:bool"],
      spec: castBoolFromIntSpec,
      input: textInput("v=1"),
      expected: match({ v: okBool(true) }),
    }),
    vec({
      id: "vec_tr_cast_to_bool_int_zero_014",
      description: "cast to bool converts integer 0 to false",
      tags: ["transform:cast", "cast:bool", "type:bool"],
      spec: castBoolFromIntSpec,
      input: textInput("v=0"),
      expected: match({ v: okBool(false) }),
    }),
    vec({
      id: "vec_tr_cast_to_bool_fail_two_015",
      description: "cast to bool rejects integer 2 with cast_failed",
      tags: ["transform:cast", "cast:bool", "parse_error"],
      spec: castBoolFromIntSpec,
      input: textInput("v=2"),
      expected: match({ v: parseErr("cast_failed") }),
    }),
    vec({
      id: "vec_tr_cast_to_bool_fail_word_016",
      description: "cast to bool rejects 'maybe' with cast_failed",
      tags: ["transform:cast", "cast:bool", "parse_error"],
      spec: castBoolFromWordSpec,
      input: textInput("v=maybe"),
      expected: match({ v: parseErr("cast_failed") }),
    }),
    vec({
      id: "vec_tr_cast_to_json_valid_017",
      description: "cast to json parses JSON array from rest hole (SQL-supported, no json hole)",
      tags: ["transform:cast", "cast:json", "type:json"],
      spec: castJsonFromRestSpec,
      input: textInput('j=[1,"two",{"a":false}]'),
      expected: match({ j: okJson([1, "two", { a: false }]) }),
    }),
    vec({
      id: "vec_tr_cast_to_json_fail_invalid_018",
      description: "cast to json returns invalid_json parse_error on malformed JSON string",
      tags: ["transform:cast", "cast:json", "parse_error"],
      spec: castJsonFromRestSpec,
      input: textInput("j={not valid json}"),
      expected: match({ j: parseErr("invalid_json") }),
    })
  );

  // ---- SCALE (16 vectors — IEEE-754 single-op bit-exact pinning!) ----
  const scaleDivSpec = (div, suffix, outType = "float") =>
    textSpec({
      template: `tpl_04SCAL${suffix}`,
      event: "test.transform.scale",
      segments: [{ lit: "n=" }, { hole: "n", class: "int" }],
      fields: [
        field({
          id: `fld_04SC${suffix}`,
          name: "v",
          from: { hole: "n" },
          type: outType,
          semantic: "money",
          transforms: [{ op: "scale", div }],
        }),
      ],
      sampleLine: `n=${div * 2}`,
      sampleExpect: { v: 2 },
    });

  const scaleMulSpec = (mul, suffix, holeCls = "int", outType = "float") =>
    textSpec({
      template: `tpl_04SCAM${suffix}`,
      event: "test.transform.scale",
      segments: [{ lit: "n=" }, { hole: "n", class: holeCls }],
      fields: [
        field({
          id: `fld_04SM${suffix}`,
          name: "v",
          from: { hole: "n" },
          type: outType,
          semantic: "ratio",
          transforms: [{ op: "scale", mul }],
        }),
      ],
      sampleLine: "n=2",
      sampleExpect: { v: 2 * mul },
    });

  vectors.push(
    vec({
      id: "vec_tr_scale_div_1999_by_100_ieee754_001",
      description: "canonical IEEE-754 pin: 1999 / 100 = 19.99 (4033fd70a3d70a3d, NOT 1999 * 0.01)",
      tags: ["transform:scale", "ieee754", "section5:canonical"],
      spec: scaleDivSpec(100, "0001"),
      input: textInput("n=1999"),
      expected: match({ v: okFloatHex("4033fd70a3d70a3d") }),
    }),
    vec({
      id: "vec_tr_scale_div_57_by_100_ieee754_002",
      description: "IEEE-754 pin: 57 / 100 = 0.57 (3fe23d70a3d70a3d, differs from 57 * 0.01)",
      tags: ["transform:scale", "ieee754"],
      spec: scaleDivSpec(100, "0002"),
      input: textInput("n=57"),
      expected: match({ v: okFloatHex("3fe23d70a3d70a3d") }),
    }),
    vec({
      id: "vec_tr_scale_div_115_by_100_ieee754_003",
      description: "IEEE-754 pin: 115 / 100 = 1.15 (3ff2666666666666, differs from 115 * 0.01)",
      tags: ["transform:scale", "ieee754"],
      spec: scaleDivSpec(100, "0003"),
      input: textInput("n=115"),
      expected: match({ v: okFloatHex("3ff2666666666666") }),
    }),
    vec({
      id: "vec_tr_scale_div_251_by_100_ieee754_004",
      description: "IEEE-754 pin: 251 / 100 = 2.51 (4004147ae147ae14, differs from 251 * 0.01)",
      tags: ["transform:scale", "ieee754"],
      spec: scaleDivSpec(100, "0004"),
      input: textInput("n=251"),
      expected: match({ v: okFloatHex("4004147ae147ae14") }),
    }),
    vec({
      id: "vec_tr_scale_div_1001_by_1000_ieee754_005",
      description: "IEEE-754 pin: 1001 / 1000 = 1.001 (3ff004189374bc6a, differs from 1001 * 0.001)",
      tags: ["transform:scale", "ieee754"],
      spec: scaleDivSpec(1000, "0005"),
      input: textInput("n=1001"),
      expected: match({ v: okFloatHex("3ff004189374bc6a") }),
    }),
    vec({
      id: "vec_tr_scale_div_3_by_10_ieee754_006",
      description: "IEEE-754 pin: 3 / 10 = 0.3 (3fd3333333333333, differs from 3 * 0.1)",
      tags: ["transform:scale", "ieee754"],
      spec: scaleDivSpec(10, "0006"),
      input: textInput("n=3"),
      expected: match({ v: okFloatHex("3fd3333333333333") }),
    }),
    vec({
      id: "vec_tr_scale_div_negative_input_007",
      description: "scale div handles negative input -1999 / 100 = -19.99",
      tags: ["transform:scale", "ieee754", "boundary:negative"],
      spec: scaleDivSpec(100, "0007"),
      input: textInput("n=-1999"),
      expected: match({ v: okFloatHex("c033fd70a3d70a3d") }),
    }),
    vec({
      id: "vec_tr_scale_div_negative_divisor_008",
      description: "scale div handles negative integer divisor 1999 / -100",
      tags: ["transform:scale", "ieee754", "boundary:negative"],
      spec: scaleDivSpec(-100, "0008"),
      input: textInput("n=1999"),
      expected: match({ v: okFloatHex("c033fd70a3d70a3d") }),
    }),
    vec({
      id: "vec_tr_scale_div_zero_009",
      description: "scale div on zero yields +0.0",
      tags: ["transform:scale", "ieee754", "boundary:zero"],
      spec: scaleDivSpec(100, "0009"),
      input: textInput("n=0"),
      expected: match({ v: okFloatHex("0000000000000000") }),
    }),
    vec({
      id: "vec_tr_scale_mul_int_by_100_010",
      description: "scale mul multiplies integer 1999 by 100",
      tags: ["transform:scale", "ieee754"],
      spec: scaleMulSpec(100, "0010"),
      input: textInput("n=1999"),
      expected: match({ v: okFloat(199900) }),
    }),
    vec({
      id: "vec_tr_scale_mul_float_ratio_011",
      description: "scale mul converts float ratio 0.75 * 100 = 75.0",
      tags: ["transform:scale", "ieee754"],
      spec: scaleMulSpec(100, "0011", "float", "float"),
      input: textInput("n=0.75"),
      expected: match({ v: okFloat(75) }),
    }),
    vec({
      id: "vec_tr_scale_mul_negate_012",
      description: "scale mul by -1 negates value",
      tags: ["transform:scale", "boundary:negative"],
      spec: scaleMulSpec(-1, "0012", "int", "int"),
      input: textInput("n=-42"),
      expected: match({ v: okInt("42") }),
    }),
    vec({
      id: "vec_tr_scale_exact_int_output_013",
      description: "scale div producing exact integer populates int field",
      tags: ["transform:scale", "type:int"],
      spec: scaleDivSpec(1000, "0013", "int"),
      input: textInput("n=42000"),
      expected: match({ v: okInt("42") }),
    }),
    vec({
      id: "vec_tr_scale_chained_mul_then_div_014",
      description: "chained scale mul:3 then div:2 evaluates left-to-right in double arithmetic",
      tags: ["transform:scale", "transform:chain", "ieee754"],
      spec: textSpec({
        template: "tpl_04SCAC014",
        event: "test.transform.scale_chain",
        segments: [{ lit: "n=" }, { hole: "n", class: "int" }],
        fields: [
          field({
            id: "fld_04SC0014",
            name: "v",
            from: { hole: "n" },
            type: "float",
            transforms: [
              { op: "scale", mul: 3 },
              { op: "scale", div: 2 },
            ],
          }),
        ],
        sampleLine: "n=7",
        sampleExpect: { v: 10.5 },
      }),
      input: textInput("n=7"),
      expected: match({ v: okFloat((7 * 3) / 2) }),
    }),
    vec({
      id: "vec_tr_scale_overflow_015",
      description: "scale mul overflowing finite float64 reports float_overflow parse_error",
      tags: ["transform:scale", "parse_error", "boundary:float64_overflow"],
      spec: scaleMulSpec(10, "0015", "float", "float"),
      input: textInput("n=1e308"),
      expected: match({ v: parseErr("float_overflow") }),
    }),
    vec({
      id: "vec_tr_scale_non_numeric_object_016",
      description: "scale on non-numeric object value produces type_mismatch parse_error",
      tags: ["transform:scale", "parse_error"],
      spec: objectSpec({
        template: "tpl_04SCAL016",
        event: "test.transform.scale_obj",
        shape: ["cents"],
        fields: [
          field({
            id: "fld_04SC0016",
            name: "usd",
            from: { path: "cents" },
            type: "float",
            transforms: [{ op: "scale", div: 100 }],
          }),
        ],
        sampleObject: { cents: 1999 },
        sampleExpect: { usd: 19.99 },
      }),
      input: objectInput({ cents: "not-a-number" }),
      expected: match({ usd: parseErr("type_mismatch") }),
    })
  );

  // ---- UNIT (22 vectors — ALL 7 time units + ALL 9 byte units!) ----
  const unitVec = ({ id, desc, from, to, raw, outType = "float", expectedVal, extraTags = [] }) => {
    const holeCls = String(raw).includes(".") ? "float" : "int";
    const spec = textSpec({
      template: `tpl_04U${id.slice(-3).toUpperCase()}`,
      event: "test.transform.unit",
      segments: [{ lit: "v=" }, { hole: "v", class: holeCls }],
      fields: [
        field({
          id: `fld_04U${id.slice(-3).toUpperCase()}`,
          name: "v",
          from: { hole: "v" },
          type: outType,
          unit: to,
          transforms: [{ op: "unit", from, to }],
        }),
      ],
      sampleLine: `v=${raw}`,
      sampleExpect: { v: outType === "int" ? Number(expectedVal) : expectedVal },
    });
    return vec({
      id,
      description: desc,
      tags: ["transform:unit", `unit:${from.toLowerCase()}_to_${to.toLowerCase()}`, ...extraTags],
      spec,
      input: textInput(`v=${raw}`),
      expected: match({ v: outType === "int" ? okInt(expectedVal) : okFloat(expectedVal) }),
    });
  };

  vectors.push(
    // Time units: ns, us, ms, s, m, h, d
    unitVec({ id: "vec_tr_unit_time_ns_to_ms_001", desc: "unit converts ns to ms", from: "ns", to: "ms", raw: "1500000", expectedVal: 1.5, extraTags: ["unit:time"] }),
    unitVec({ id: "vec_tr_unit_time_us_to_ms_002", desc: "unit converts us to ms", from: "us", to: "ms", raw: "2500", expectedVal: 2.5, extraTags: ["unit:time"] }),
    unitVec({ id: "vec_tr_unit_time_ms_to_s_003", desc: "unit converts ms to s", from: "ms", to: "s", raw: "1500", expectedVal: 1.5, extraTags: ["unit:time"] }),
    unitVec({ id: "vec_tr_unit_time_s_to_ms_004", desc: "unit converts float seconds 0.145s to 145ms", from: "s", to: "ms", raw: "0.145", expectedVal: 0.145 * 1000, extraTags: ["unit:time", "ieee754"] }),
    unitVec({ id: "vec_tr_unit_time_s_to_m_005", desc: "unit converts s to m", from: "s", to: "m", raw: "90", expectedVal: 1.5, extraTags: ["unit:time"] }),
    unitVec({ id: "vec_tr_unit_time_m_to_h_006", desc: "unit converts m to h", from: "m", to: "h", raw: "90", expectedVal: 1.5, extraTags: ["unit:time"] }),
    unitVec({ id: "vec_tr_unit_time_h_to_d_007", desc: "unit converts h to d", from: "h", to: "d", raw: "36", expectedVal: 1.5, extraTags: ["unit:time"] }),
    unitVec({ id: "vec_tr_unit_time_d_to_s_008", desc: "unit converts d to s as int", from: "d", to: "s", raw: "2", outType: "int", expectedVal: "172800", extraTags: ["unit:time"] }),
    unitVec({ id: "vec_tr_unit_time_h_to_ms_009", desc: "unit converts h to ms as int", from: "h", to: "ms", raw: "1", outType: "int", expectedVal: "3600000", extraTags: ["unit:time"] }),
    unitVec({ id: "vec_tr_unit_time_ms_to_us_010", desc: "unit converts ms to us as int", from: "ms", to: "us", raw: "5", outType: "int", expectedVal: "5000", extraTags: ["unit:time"] }),
    unitVec({ id: "vec_tr_unit_time_us_to_ns_011", desc: "unit converts us to ns as int", from: "us", to: "ns", raw: "7", outType: "int", expectedVal: "7000", extraTags: ["unit:time"] }),
    unitVec({ id: "vec_tr_unit_time_identity_012", desc: "unit identity ms to ms preserves exact value", from: "ms", to: "ms", raw: "42", outType: "int", expectedVal: "42", extraTags: ["unit:time"] }),
    // Byte units: B, KB, MB, GB, TB, KiB, MiB, GiB, TiB
    unitVec({ id: "vec_tr_unit_bytes_kb_to_b_013", desc: "unit converts decimal KB to B", from: "KB", to: "B", raw: "4", outType: "int", expectedVal: "4000", extraTags: ["unit:bytes"] }),
    unitVec({ id: "vec_tr_unit_bytes_mb_to_kb_014", desc: "unit converts decimal MB to KB", from: "MB", to: "KB", raw: "3", outType: "int", expectedVal: "3000", extraTags: ["unit:bytes"] }),
    unitVec({ id: "vec_tr_unit_bytes_gb_to_mb_015", desc: "unit converts decimal GB to MB", from: "GB", to: "MB", raw: "2", outType: "int", expectedVal: "2000", extraTags: ["unit:bytes"] }),
    unitVec({ id: "vec_tr_unit_bytes_tb_to_gb_016", desc: "unit converts decimal TB to GB", from: "TB", to: "GB", raw: "5", outType: "int", expectedVal: "5000", extraTags: ["unit:bytes"] }),
    unitVec({ id: "vec_tr_unit_bytes_b_to_kb_017", desc: "unit converts B to decimal KB", from: "B", to: "KB", raw: "1500", expectedVal: 1.5, extraTags: ["unit:bytes"] }),
    unitVec({ id: "vec_tr_unit_bytes_kib_to_b_018", desc: "unit converts binary KiB to B", from: "KiB", to: "B", raw: "4", outType: "int", expectedVal: "4096", extraTags: ["unit:bytes"] }),
    unitVec({ id: "vec_tr_unit_bytes_mib_to_kib_019", desc: "unit converts binary MiB to KiB", from: "MiB", to: "KiB", raw: "2", outType: "int", expectedVal: "2048", extraTags: ["unit:bytes"] }),
    unitVec({ id: "vec_tr_unit_bytes_gib_to_mib_020", desc: "unit converts binary GiB to MiB", from: "GiB", to: "MiB", raw: "3", outType: "int", expectedVal: "3072", extraTags: ["unit:bytes"] }),
    unitVec({ id: "vec_tr_unit_bytes_tib_to_gib_021", desc: "unit converts binary TiB to GiB", from: "TiB", to: "GiB", raw: "2", outType: "int", expectedVal: "2048", extraTags: ["unit:bytes"] }),
    unitVec({ id: "vec_tr_unit_bytes_kib_to_kb_cross_022", desc: "unit converts cross-base KiB to decimal KB (1000 KiB = 1024 KB)", from: "KiB", to: "KB", raw: "1000", expectedVal: 1024, extraTags: ["unit:bytes", "ambiguity:unit_cross_base"] })
  );

  // ---- PARSE_TIME (21 vectors — ALL 10 formats!) ----
  const ptSpec = (format, suffix, sampleRaw, sampleMs) => {
    const tr = format === undefined ? { op: "parse_time" } : { op: "parse_time", format };
    return textSpec({
      template: `tpl_04PT${suffix}`,
      event: "test.transform.parse_time",
      segments: [{ lit: "ts=" }, { hole: "ts", class: "rest" }],
      fields: [
        field({
          id: `fld_04PT${suffix}`,
          name: "ts",
          from: { hole: "ts" },
          type: "timestamp",
          transforms: [tr],
        }),
      ],
      sampleLine: `ts=${sampleRaw}`,
      sampleExpect: { ts: sampleMs },
    });
  };

  const T_BASE = Date.UTC(2026, 10, 26, 14, 0, 0, 0); // 1795701600000

  vectors.push(
    vec({
      id: "vec_tr_parse_time_default_auto_iso_001",
      description: "parse_time with omitted format defaults to auto and parses ISO 8601 UTC",
      tags: ["transform:parse_time", "parse_time:auto", "type:timestamp"],
      spec: ptSpec(undefined, "0001", "2026-11-26T14:00:00Z", T_BASE),
      input: textInput("ts=2026-11-26T14:00:00Z"),
      expected: match({ ts: okTs(T_BASE) }),
    }),
    vec({
      id: "vec_tr_parse_time_explicit_auto_apache_002",
      description: "parse_time format:auto parses Apache timestamp",
      tags: ["transform:parse_time", "parse_time:auto", "type:timestamp"],
      spec: ptSpec("auto", "0002", "26/Nov/2026:14:00:00 +0000", T_BASE),
      input: textInput("ts=26/Nov/2026:14:00:00 +0000"),
      expected: match({ ts: okTs(T_BASE) }),
    }),
    vec({
      id: "vec_tr_parse_time_iso8601_ms_003",
      description: "parse_time format:iso8601 preserves millisecond precision",
      tags: ["transform:parse_time", "parse_time:iso8601", "type:timestamp"],
      spec: ptSpec("iso8601", "0003", "2026-11-26T14:00:00.123Z", T_BASE + 123),
      input: textInput("ts=2026-11-26T14:00:00.123Z"),
      expected: match({ ts: okTs(T_BASE + 123) }),
    }),
    vec({
      id: "vec_tr_parse_time_iso8601_ns_truncate_004",
      description: "parse_time format:iso8601 truncates sub-millisecond nanoseconds to ms",
      tags: ["transform:parse_time", "parse_time:iso8601", "ambiguity:subms_truncation"],
      spec: ptSpec("iso8601", "0004", "2026-11-26T14:00:00.999999999Z", T_BASE + 999),
      input: textInput("ts=2026-11-26T14:00:00.999999999Z"),
      expected: match({ ts: okTs(T_BASE + 999) }),
    }),
    vec({
      id: "vec_tr_parse_time_iso8601_neg_offset_005",
      description: "parse_time format:iso8601 adjusts -05:00 offset to UTC epoch ms",
      tags: ["transform:parse_time", "parse_time:iso8601", "type:timestamp"],
      spec: ptSpec("iso8601", "0005", "2026-11-26T09:00:00-05:00", T_BASE),
      input: textInput("ts=2026-11-26T09:00:00-05:00"),
      expected: match({ ts: okTs(T_BASE) }),
    }),
    vec({
      id: "vec_tr_parse_time_rfc3339_pos_offset_006",
      description: "parse_time format:rfc3339 adjusts +05:30 offset with fractional seconds",
      tags: ["transform:parse_time", "parse_time:rfc3339", "type:timestamp"],
      spec: ptSpec("rfc3339", "0006", "2026-11-26T19:30:00.500+05:30", T_BASE + 500),
      input: textInput("ts=2026-11-26T19:30:00.500+05:30"),
      expected: match({ ts: okTs(T_BASE + 500) }),
    }),
    vec({
      id: "vec_tr_parse_time_rfc2822_utc_007",
      description: "parse_time format:rfc2822 parses email/HTTP date with +0000",
      tags: ["transform:parse_time", "parse_time:rfc2822", "type:timestamp"],
      spec: ptSpec("rfc2822", "0007", "Thu, 26 Nov 2026 14:00:00 +0000", T_BASE),
      input: textInput("ts=Thu, 26 Nov 2026 14:00:00 +0000"),
      expected: match({ ts: okTs(T_BASE) }),
    }),
    vec({
      id: "vec_tr_parse_time_rfc2822_offset_008",
      description: "parse_time format:rfc2822 adjusts -0500 offset to UTC",
      tags: ["transform:parse_time", "parse_time:rfc2822", "type:timestamp"],
      spec: ptSpec("rfc2822", "0008", "Thu, 26 Nov 2026 09:00:00 -0500", T_BASE),
      input: textInput("ts=Thu, 26 Nov 2026 09:00:00 -0500"),
      expected: match({ ts: okTs(T_BASE) }),
    }),
    vec({
      id: "vec_tr_parse_time_syslog_rfc5424_009",
      description: "parse_time format:syslog parses RFC 5424 ISO timestamp",
      tags: ["transform:parse_time", "parse_time:syslog", "type:timestamp"],
      spec: ptSpec("syslog", "0009", "2026-11-26T14:00:00Z", T_BASE),
      input: textInput("ts=2026-11-26T14:00:00Z"),
      expected: match({ ts: okTs(T_BASE) }),
    }),
    vec({
      id: "vec_tr_parse_time_syslog_rfc3164_ref_year_010",
      description: "parse_time format:syslog resolves yearless RFC 3164 using UTC year of reference_ts_ms",
      tags: ["transform:parse_time", "parse_time:syslog", "ambiguity:syslog_rfc3164_year"],
      spec: ptSpec("syslog", "0010", "Nov 26 14:00:00", T_BASE),
      input: textInput("ts=Nov 26 14:00:00"),
      expected: match({ ts: okTs(T_BASE) }),
    }),
    vec({
      id: "vec_tr_parse_time_apache_offset_011",
      description: "parse_time format:apache adjusts -0500 offset to UTC",
      tags: ["transform:parse_time", "parse_time:apache", "type:timestamp"],
      spec: ptSpec("apache", "0011", "26/Nov/2026:09:00:00 -0500", T_BASE),
      input: textInput("ts=26/Nov/2026:09:00:00 -0500"),
      expected: match({ ts: okTs(T_BASE) }),
    }),
    vec({
      id: "vec_tr_parse_time_unix_s_012",
      description: "parse_time format:unix_s converts integer epoch seconds to ms",
      tags: ["transform:parse_time", "parse_time:unix_s", "type:timestamp"],
      spec: ptSpec("unix_s", "0012", "1795701600", T_BASE),
      input: textInput("ts=1795701600"),
      expected: match({ ts: okTs(T_BASE) }),
    }),
    vec({
      id: "vec_tr_parse_time_unix_s_fractional_013",
      description: "parse_time format:unix_s converts fractional epoch seconds to ms",
      tags: ["transform:parse_time", "parse_time:unix_s", "type:timestamp"],
      spec: ptSpec("unix_s", "0013", "1795701600.25", T_BASE + 250),
      input: textInput("ts=1795701600.25"),
      expected: match({ ts: okTs(T_BASE + 250) }),
    }),
    vec({
      id: "vec_tr_parse_time_unix_ms_014",
      description: "parse_time format:unix_ms preserves epoch milliseconds",
      tags: ["transform:parse_time", "parse_time:unix_ms", "type:timestamp"],
      spec: ptSpec("unix_ms", "0014", "1795701600123", T_BASE + 123),
      input: textInput("ts=1795701600123"),
      expected: match({ ts: okTs(T_BASE + 123) }),
    }),
    vec({
      id: "vec_tr_parse_time_unix_us_015",
      description: "parse_time format:unix_us truncates epoch microseconds to ms",
      tags: ["transform:parse_time", "parse_time:unix_us", "type:timestamp"],
      spec: ptSpec("unix_us", "0015", "1795701600123456", T_BASE + 123),
      input: textInput("ts=1795701600123456"),
      expected: match({ ts: okTs(T_BASE + 123) }),
    }),
    vec({
      id: "vec_tr_parse_time_unix_ns_016",
      description: "parse_time format:unix_ns truncates epoch nanoseconds to ms",
      tags: ["transform:parse_time", "parse_time:unix_ns", "type:timestamp"],
      spec: ptSpec("unix_ns", "0016", "1795701600123456789", T_BASE + 123),
      input: textInput("ts=1795701600123456789"),
      expected: match({ ts: okTs(T_BASE + 123) }),
    }),
    vec({
      id: "vec_tr_parse_time_fail_invalid_calendar_date_017",
      description: "parse_time rejects impossible date 2026-02-30 with invalid_time parse_error",
      tags: ["transform:parse_time", "parse_error"],
      spec: ptSpec("iso8601", "0017", "2026-11-26T14:00:00Z", T_BASE),
      input: textInput("ts=2026-02-30T14:00:00Z"),
      expected: match({ ts: parseErr("invalid_time") }),
    }),
    vec({
      id: "vec_tr_parse_time_fail_format_mismatch_018",
      description: "parse_time format:iso8601 rejects Apache formatted string with invalid_time",
      tags: ["transform:parse_time", "parse_error"],
      spec: ptSpec("iso8601", "0018", "2026-11-26T14:00:00Z", T_BASE),
      input: textInput("ts=26/Nov/2026:14:00:00 +0000"),
      expected: match({ ts: parseErr("invalid_time") }),
    }),
    vec({
      id: "vec_tr_parse_time_unix_s_exact_decimal_019",
      description: "parse_time format:unix_s parses '1.001' via exact decimal arithmetic to 1001 ms (not binary64 1000)",
      tags: ["transform:parse_time", "parse_time:unix_s", "type:timestamp", "ambiguity:unix_s_exact_decimal"],
      spec: ptSpec("unix_s", "0019", "1.001", 1001),
      input: textInput("ts=1.001"),
      expected: match({ ts: okTs(1001) }),
    }),
    vec({
      id: "vec_tr_parse_time_unix_s_negative_subms_020",
      description: "parse_time format:unix_s truncates negative sub-millisecond fraction '-1.0019' toward zero to -1001 ms",
      tags: ["transform:parse_time", "parse_time:unix_s", "boundary:negative", "ambiguity:unix_s_exact_decimal", "ambiguity:subms_truncation"],
      spec: ptSpec("unix_s", "0020", "-1.0019", -1001),
      input: textInput("ts=-1.0019"),
      expected: match({ ts: okTs(-1001) }),
    }),
    vec({
      id: "vec_tr_parse_time_fail_offsetless_iso_021",
      description: "parse_time format:iso8601 rejects offset-less timestamp without Z or numeric offset",
      tags: ["transform:parse_time", "parse_time:iso8601", "parse_error", "ambiguity:offsetless_time"],
      spec: ptSpec("iso8601", "0021", "2026-11-26T14:00:00Z", T_BASE),
      input: textInput("ts=2026-11-26T14:00:00"),
      expected: match({ ts: parseErr("invalid_time") }),
    }),
    vec({
      id: "vec_tr_parse_time_iso8601_compact_offset_022",
      description: "parse_time format:iso8601 adjusts compact -0500 offset to UTC epoch ms",
      tags: ["transform:parse_time", "parse_time:iso8601", "type:timestamp", "time:compact_offset"],
      spec: ptSpec("iso8601", "0022", "2026-11-26T09:00:00-0500", T_BASE),
      input: textInput("ts=2026-11-26T09:00:00-0500"),
      expected: match({ ts: okTs(T_BASE) }),
    }),
    vec({
      id: "vec_tr_parse_time_unix_s_float_hole_exact_decimal_023",
      description: "float hole feeding direct parse_time(unix_s) preserves original decimal lexeme 1795701600.12399999 without binary64 rounding",
      tags: ["hole:float", "transform:parse_time", "parse_time:unix_s", "type:timestamp", "ambiguity:unix_s_exact_decimal", "ambiguity:subms_truncation"],
      spec: textSpec({
        template: "tpl_04PT0023",
        event: "test.transform.parse_time",
        segments: [{ lit: "ts=" }, { hole: "ts", class: "float" }],
        fields: [
          field({
            id: "fld_04PT0023",
            name: "ts",
            from: { hole: "ts" },
            type: "timestamp",
            transforms: [{ op: "parse_time", format: "unix_s" }],
          }),
        ],
        sampleLine: "ts=1795701600.12399999",
        sampleExpect: { ts: T_BASE + 123 },
      }),
      input: textInput("ts=1795701600.12399999"),
      expected: match({ ts: okTs(T_BASE + 123) }),
    }),
    vec({
      id: "vec_tr_parse_time_unix_s_float_hole_zero_padded_pos_exp_024",
      description: "float hole feeding direct parse_time(unix_s) handles bounded zero-padded positive exponent 1e+000000002",
      tags: ["hole:float", "transform:parse_time", "parse_time:unix_s", "type:timestamp", "ambiguity:unix_s_exact_decimal"],
      spec: textSpec({
        template: "tpl_04PT0024",
        event: "test.transform.parse_time",
        segments: [{ lit: "ts=" }, { hole: "ts", class: "float" }],
        fields: [
          field({
            id: "fld_04PT0024",
            name: "ts",
            from: { hole: "ts" },
            type: "timestamp",
            transforms: [{ op: "parse_time", format: "unix_s" }],
          }),
        ],
        sampleLine: "ts=1e+000000002",
        sampleExpect: { ts: 100000 },
      }),
      input: textInput("ts=1e+000000002"),
      expected: match({ ts: okTs(100000) }),
    }),
    vec({
      id: "vec_tr_parse_time_unix_s_float_hole_zero_padded_neg_exp_025",
      description: "float hole feeding direct parse_time(unix_s) handles bounded zero-padded negative exponent 1e-000000002",
      tags: ["hole:float", "transform:parse_time", "parse_time:unix_s", "type:timestamp", "ambiguity:unix_s_exact_decimal"],
      spec: textSpec({
        template: "tpl_04PT0025",
        event: "test.transform.parse_time",
        segments: [{ lit: "ts=" }, { hole: "ts", class: "float" }],
        fields: [
          field({
            id: "fld_04PT0025",
            name: "ts",
            from: { hole: "ts" },
            type: "timestamp",
            transforms: [{ op: "parse_time", format: "unix_s" }],
          }),
        ],
        sampleLine: "ts=1e-000000002",
        sampleExpect: { ts: 10 },
      }),
      input: textInput("ts=1e-000000002"),
      expected: match({ ts: okTs(10) }),
    }),
    vec({
      id: "vec_tr_parse_time_unix_s_float_hole_zero_padded_zero_exp_026",
      description: "float hole feeding direct parse_time(unix_s) handles bounded zero-padded zero exponent 1.25e000000000",
      tags: ["hole:float", "transform:parse_time", "parse_time:unix_s", "type:timestamp", "ambiguity:unix_s_exact_decimal"],
      spec: textSpec({
        template: "tpl_04PT0026",
        event: "test.transform.parse_time",
        segments: [{ lit: "ts=" }, { hole: "ts", class: "float" }],
        fields: [
          field({
            id: "fld_04PT0026",
            name: "ts",
            from: { hole: "ts" },
            type: "timestamp",
            transforms: [{ op: "parse_time", format: "unix_s" }],
          }),
        ],
        sampleLine: "ts=1.25e000000000",
        sampleExpect: { ts: 1250 },
      }),
      input: textInput("ts=1.25e000000000"),
      expected: match({ ts: okTs(1250) }),
    })
  );

  // ---- LOWER & ENUM_MAP (13 vectors) ----
  const lowerSpec = textSpec({
    template: "tpl_04LOWR001",
    event: "test.transform.lower",
    segments: [{ lit: "v=" }, { hole: "v", class: "rest" }],
    fields: [
      field({
        id: "fld_04LOW0001",
        name: "v",
        from: { hole: "v" },
        type: "string",
        transforms: [{ op: "lower" }],
      }),
    ],
    sampleLine: "v=Hello",
    sampleExpect: { v: "hello" },
  });

  const enumDefaultSpec = textSpec({
    template: "tpl_04ENUM001",
    event: "test.transform.enum_map",
    segments: [{ lit: "m=" }, { hole: "m", class: "word" }],
    fields: [
      field({
        id: "fld_04ENU0001",
        name: "method",
        from: { hole: "m" },
        type: "enum",
        semantic: "http.method",
        transforms: [{ op: "enum_map", map: { get: "GET", post: "POST" }, default: "OTHER" }],
      }),
    ],
    sampleLine: "m=get",
    sampleExpect: { method: "GET" },
  });

  const enumStrictSpec = textSpec({
    template: "tpl_04ENUM002",
    event: "test.transform.enum_map_strict",
    segments: [{ lit: "m=" }, { hole: "m", class: "word" }],
    fields: [
      field({
        id: "fld_04ENU0002",
        name: "method",
        from: { hole: "m" },
        type: "enum",
        semantic: "http.method",
        transforms: [{ op: "enum_map", map: { get: "GET", post: "POST" } }],
      }),
    ],
    sampleLine: "m=post",
    sampleExpect: { method: "POST" },
  });

  const lowerEnumSpec = textSpec({
    template: "tpl_04ENUM003",
    event: "test.transform.lower_enum",
    segments: [{ lit: "m=" }, { hole: "m", class: "word" }],
    fields: [
      field({
        id: "fld_04ENU0003",
        name: "method",
        from: { hole: "m" },
        type: "enum",
        semantic: "http.method",
        transforms: [
          { op: "lower" },
          { op: "enum_map", map: { get: "GET", post: "POST", delete: "DELETE" }, default: "OTHER" },
        ],
      }),
    ],
    sampleLine: "m=POST",
    sampleExpect: { method: "POST" },
  });

  const enumFromIntSpec = argsSpec({
    template: "tpl_04ENUM004",
    event: "test.transform.enum_args",
    strings: ["status=", ""],
    fields: [
      field({
        id: "fld_04ENU0004",
        name: "bucket",
        from: { arg: 0 },
        type: "enum",
        semantic: "http.status",
        transforms: [
          { op: "cast", to: "string" },
          { op: "enum_map", map: { "200": "ok", "404": "not_found", "500": "error" }, default: "other" },
        ],
      }),
    ],
    sampleArgs: [200],
    sampleExpect: { bucket: "ok" },
  });

  vectors.push(
    vec({
      id: "vec_tr_lower_ascii_mixed_001",
      description: "lower converts ASCII uppercase letters to lowercase",
      tags: ["transform:lower", "type:string"],
      spec: lowerSpec,
      input: textInput("v=Alice@Example.COM"),
      expected: match({ v: okStr("alice@example.com") }),
    }),
    vec({
      id: "vec_tr_lower_already_lower_digits_002",
      description: "lower leaves digits, punctuation, and lowercase ASCII unchanged",
      tags: ["transform:lower", "type:string"],
      spec: lowerSpec,
      input: textInput("v=v1.2.3-rc_0"),
      expected: match({ v: okStr("v1.2.3-rc_0") }),
    }),
    vec({
      id: "vec_tr_lower_empty_003",
      description: "lower handles empty string",
      tags: ["transform:lower", "boundary:empty"],
      spec: lowerSpec,
      input: textInput("v="),
      expected: match({ v: okStr("") }),
    }),
    vec({
      id: "vec_tr_lower_unicode_utf8_004",
      description: "lower folds Unicode UTF-8 uppercase characters (CAFÉ -> café)",
      tags: ["transform:lower", "unicode", "ambiguity:lower_unicode"],
      spec: lowerSpec,
      input: textInput("v=CAF\u00c9 \u00dcBER"),
      expected: match({ v: okStr("caf\u00e9 \u00fcber") }),
    }),
    vec({
      id: "vec_tr_enum_map_hit_005",
      description: "enum_map maps exact matching raw value to canonical enum label",
      tags: ["transform:enum_map", "type:enum"],
      spec: enumDefaultSpec,
      input: textInput("m=post"),
      expected: match({ method: okEnum("POST") }),
    }),
    vec({
      id: "vec_tr_enum_map_case_sensitive_miss_default_006",
      description: "enum_map is case-sensitive and falls back to default when unmapped",
      tags: ["transform:enum_map", "type:enum"],
      spec: enumDefaultSpec,
      input: textInput("m=POST"),
      expected: match({ method: okEnum("OTHER") }),
    }),
    vec({
      id: "vec_tr_enum_map_miss_no_default_error_007",
      description: "enum_map without default reports unmapped_enum parse_error on unknown key",
      tags: ["transform:enum_map", "parse_error", "ambiguity:enum_map_no_default"],
      spec: enumStrictSpec,
      input: textInput("m=patch"),
      expected: match({ method: parseErr("unmapped_enum") }),
    }),
    vec({
      id: "vec_tr_lower_then_enum_map_hit_008",
      description: "chained lower + enum_map normalizes case before lookup",
      tags: ["transform:lower", "transform:enum_map", "transform:chain", "type:enum"],
      spec: lowerEnumSpec,
      input: textInput("m=DeLeTe"),
      expected: match({ method: okEnum("DELETE") }),
    }),
    vec({
      id: "vec_tr_lower_then_enum_map_default_009",
      description: "chained lower + enum_map falls back to default on unknown value",
      tags: ["transform:lower", "transform:enum_map", "transform:chain", "type:enum"],
      spec: lowerEnumSpec,
      input: textInput("m=OPTIONS"),
      expected: match({ method: okEnum("OTHER") }),
    }),
    vec({
      id: "vec_tr_cast_then_enum_map_args_010",
      description: "chained cast(string) + enum_map maps integer arg to enum",
      tags: ["transform:cast", "transform:enum_map", "transform:chain", "type:enum"],
      spec: enumFromIntSpec,
      input: argsInput(["status=", ""], [404]),
      expected: match({ bucket: okEnum("not_found") }),
    }),
    vec({
      id: "vec_tr_cast_then_enum_map_args_default_011",
      description: "chained cast(string) + enum_map uses default for unmapped status code",
      tags: ["transform:cast", "transform:enum_map", "transform:chain", "type:enum"],
      spec: enumFromIntSpec,
      input: argsInput(["status=", ""], [418]),
      expected: match({ bucket: okEnum("other") }),
    }),
    vec({
      id: "vec_tr_lower_type_mismatch_on_int_obj_012",
      description: "lower on integer object value produces type_mismatch parse_error",
      tags: ["transform:lower", "parse_error"],
      spec: objectSpec({
        template: "tpl_04LOWR012",
        event: "test.transform.lower_err",
        shape: ["name"],
        fields: [
          field({
            id: "fld_04LOW0012",
            name: "name",
            from: { path: "name" },
            type: "string",
            transforms: [{ op: "lower" }],
          }),
        ],
        sampleObject: { name: "ALICE" },
        sampleExpect: { name: "alice" },
      }),
      input: objectInput({ name: 123 }),
      expected: match({ name: parseErr("type_mismatch") }),
    }),
    vec({
      id: "vec_tr_lower_locale_independent_root_013",
      description: "lower performs locale-independent root Unicode folding (İ -> i+U+0307, ASCII I -> i)",
      tags: ["transform:lower", "unicode", "ambiguity:lower_unicode"],
      spec: lowerSpec,
      input: textInput("v=\u0130STANBUL I"),
      expected: match({ v: okStr("i\u0307stanbul i") }),
    })
  );

  // ---- NUMERIC HOLE SEMANTICS PRESERVED OUTSIDE DIRECT parse_time(unix_s) ----
  const scaleIntOverflowSpec = textSpec({
    template: "tpl_04SCL0015",
    event: "test.transform.scale_int_overflow",
    segments: [{ lit: "amt=" }, { hole: "a", class: "int" }],
    fields: [
      field({
        id: "fld_04SCL0015",
        name: "usd",
        from: { hole: "a" },
        type: "float",
        transforms: [{ op: "scale", div: 100 }],
      }),
    ],
    sampleLine: "amt=1999",
    sampleExpect: { usd: 19.99 },
  });

  const floatHoleToIntSpec = textSpec({
    template: "tpl_04FLT0016",
    event: "test.transform.float_to_int",
    segments: [{ lit: "v=" }, { hole: "v", class: "float" }],
    fields: [
      field({
        id: "fld_04FLT0016",
        name: "v",
        from: { hole: "v" },
        type: "int",
      }),
    ],
    sampleLine: "v=12.0",
    sampleExpect: { v: 12 },
  });

  vectors.push(
    vec({
      id: "vec_tr_scale_int_hole_overflow_before_scale_015",
      description: "int hole enforces Int64 range before scale transform and rejects 2^63 with int_overflow",
      tags: ["hole:int", "transform:scale", "type:float", "parse_error", "boundary:int64_overflow"],
      spec: scaleIntOverflowSpec,
      input: textInput("amt=9223372036854775808"),
      expected: match({ usd: parseErr("int_overflow") }),
    }),
    vec({
      id: "vec_tr_float_hole_integral_to_int_016",
      description: "float hole with integral value 12.0 converts cleanly to int field",
      tags: ["hole:float", "type:int"],
      spec: floatHoleToIntSpec,
      input: textInput("v=12.0"),
      expected: match({ v: okInt("12") }),
    }),
    vec({
      id: "vec_tr_float_hole_fractional_to_int_error_017",
      description: "float hole with fractional value 12.5 fails conversion to int field with type_mismatch",
      tags: ["hole:float", "type:int", "parse_error"],
      spec: floatHoleToIntSpec,
      input: textInput("v=12.5"),
      expected: match({ v: parseErr("type_mismatch") }),
    })
  );

  // ---- OVERFLOWING INT HOLE LEXEME CONTROLS (STRING TARGET, LEADING CAST, STRING DROP) ----
  const intHoleToStringSpec = textSpec({
    template: "tpl_04INT0018",
    event: "test.transform.int_overflow_string",
    segments: [{ lit: "n=" }, { hole: "n", class: "int" }],
    fields: [
      field({
        id: "fld_04INT0018",
        name: "n",
        from: { hole: "n" },
        type: "string",
      }),
    ],
    sampleLine: "n=42",
    sampleExpect: { n: "42" },
  });

  const intHoleLeadingCastFloatSpec = textSpec({
    template: "tpl_04INT0019",
    event: "test.transform.int_overflow_cast_float",
    segments: [{ lit: "n=" }, { hole: "n", class: "int" }],
    fields: [
      field({
        id: "fld_04INT0019",
        name: "n",
        from: { hole: "n" },
        type: "float",
        transforms: [{ op: "cast", to: "float" }],
      }),
    ],
    sampleLine: "n=42",
    sampleExpect: { n: 42 },
  });

  const intHoleStringDropSpec = textSpec({
    template: "tpl_04INT0020",
    event: "test.transform.int_overflow_string_drop",
    segments: [{ lit: "n=" }, { hole: "n", class: "int" }],
    fields: [
      field({
        id: "fld_04INT0020",
        name: "n",
        from: { hole: "n" },
        type: "string",
        transforms: [{ op: "drop" }],
      }),
    ],
    sampleLine: "n=42",
    sampleExpect: { n: null },
  });

  vectors.push(
    vec({
      id: "vec_tr_int_hole_overflow_string_target_018",
      description: "int hole preserves overflowing int64 lexeme verbatim when field target type is string",
      tags: ["hole:int", "type:string", "boundary:int64_overflow"],
      spec: intHoleToStringSpec,
      input: textInput("n=9223372036854775808"),
      expected: match({ n: okStr("9223372036854775808") }),
    }),
    vec({
      id: "vec_tr_int_hole_overflow_leading_cast_float_019",
      description: "int hole with explicit leading cast(float) converts overflowing int64 lexeme 2^63 to binary64 float",
      tags: ["hole:int", "transform:cast", "cast:float", "type:float", "boundary:int64_overflow"],
      spec: intHoleLeadingCastFloatSpec,
      input: textInput("n=9223372036854775808"),
      expected: match({ n: okFloat(9223372036854775808) }),
    }),
    vec({
      id: "vec_tr_int_hole_overflow_string_drop_020",
      description: "int hole on string target with drop drops overflowing int64 lexeme cleanly without int_overflow",
      tags: ["hole:int", "type:string", "transform:drop", "dropped", "boundary:int64_overflow"],
      spec: intHoleStringDropSpec,
      input: textInput("n=9223372036854775808"),
      expected: match({ n: dropped() }),
    })
  );

  // ---- EXPLICIT NUMERIC CAST TO INT (NO TRUNCATION) ----
  // Use actual structured numbers or a preceding cast(float), not just a
  // decimal string passed directly to cast(int).
  const castNumericToIntField = (id, from, transforms = [{ op: "cast", to: "int" }]) =>
    field({ id, name: "v", from, type: "int", transforms });

  const castNumericObjectSpec = objectSpec({
    template: "tpl_04CAST009",
    event: "test.transform.cast",
    shape: ["value"],
    fields: [castNumericToIntField("fld_04CAST0009", { path: "value" })],
    sampleObject: { value: 12 },
    sampleExpect: { v: 12 },
  });
  const castNumericArgsSpec = argsSpec({
    template: "tpl_04CAST010",
    event: "test.transform.cast",
    strings: ["v=", ""],
    fields: [castNumericToIntField("fld_04CAST0010", { arg: 0 })],
    sampleArgs: [-12],
    sampleExpect: { v: -12 },
  });
  const castFloatThenIntSpec = textSpec({
    template: "tpl_04CAST011",
    event: "test.transform.cast",
    segments: [{ lit: "v=" }, { hole: "v", class: "float" }],
    fields: [
      castNumericToIntField("fld_04CAST0011", { hole: "v" }, [
        { op: "cast", to: "float" },
        { op: "cast", to: "int" },
      ]),
    ],
    sampleLine: "v=12.0",
    sampleExpect: { v: 12 },
  });

  for (const [source, spec, input, sourceTags] of [
    ["object", castNumericObjectSpec, (n) => objectInput({ value: n }), []],
    ["args", castNumericArgsSpec, (n) => argsInput(["v=", ""], [n]), []],
    ["float_chain", castFloatThenIntSpec, (n) => textInput(`v=${n.toFixed(1)}`), ["hole:float", "transform:chain"]],
  ]) {
    for (const [suffix, n, result] of [
      ["positive_fractional", 12.5, parseErr("cast_failed")],
      ["negative_fractional", -12.5, parseErr("cast_failed")],
      ["integral", 12, okInt("12")],
    ]) {
      vectors.push(vec({
        id: `vec_tr_cast_int_numeric_${source}_${suffix}`,
        description: `Explicit cast(int) on ${source} numeric value ${n} ${result.status === "ok" ? "preserves the exact integer" : "fails instead of truncating"}`,
        tags: ["transform:cast", "cast:int", "type:int", "boundary:integral_cast", ...sourceTags,
          ...(result.status === "parse_error" ? ["parse_error"] : [])],
        spec,
        input: input(n),
        expected: match({ v: result }),
      }));
    }
  }

  // ---- AGREED NUMERIC BOUNDARIES ----
  // These exercise the shared domain, not the unresolved choice of whether
  // scale operands or final timestamp milliseconds may exceed JS safe integers.
  vectors.push(
    vec({
      id: "vec_tr_scale_mul_max_safe_integer_operand",
      description: "scale multiplies once by the largest positive JS safe integer, with binary64 rounding",
      tags: ["transform:scale", "ieee754", "boundary:safe_integer"],
      spec: scaleMulSpec(Number.MAX_SAFE_INTEGER, "0017"),
      input: textInput("n=3"),
      expected: match({ v: okFloatHex("4357ffffffffffff") }),
    }),
    vec({
      id: "vec_tr_scale_div_min_safe_integer_operand",
      description: "scale divides once by the most negative JS safe integer",
      tags: ["transform:scale", "ieee754", "boundary:safe_integer", "boundary:negative"],
      spec: scaleDivSpec(Number.MIN_SAFE_INTEGER, "0018"),
      input: textInput("n=1"),
      expected: match({ v: okFloatHex("bca0000000000001") }),
    }),
    vec({
      id: "vec_tr_parse_time_unix_ns_max_int64",
      description: "parse_time(unix_ns) accepts the maximum Int64 input and truncates to integer milliseconds",
      tags: ["transform:parse_time", "parse_time:unix_ns", "type:timestamp", "boundary:int64"],
      spec: ptSpec("unix_ns", "0027", "1000000", 1),
      input: textInput("ts=9223372036854775807"),
      expected: match({ ts: okTs(9223372036854) }),
    }),
    vec({
      id: "vec_tr_parse_time_unix_ns_int64_overflow",
      description: "parse_time(unix_ns) rejects an input above Int64 even though division would give safe milliseconds",
      tags: ["transform:parse_time", "parse_time:unix_ns", "type:timestamp", "boundary:int64_overflow", "parse_error"],
      spec: ptSpec("unix_ns", "0027", "1000000", 1),
      input: textInput("ts=9223372036854775808"),
      expected: match({ ts: parseErr("invalid_time") }),
    }),
    vec({
      id: "vec_tr_parse_time_unix_ns_int64_underflow",
      description: "parse_time(unix_ns) rejects an input below Int64 even though division would give safe milliseconds",
      tags: ["transform:parse_time", "parse_time:unix_ns", "type:timestamp", "boundary:int64_overflow", "parse_error"],
      spec: ptSpec("unix_ns", "0027", "1000000", 1),
      input: textInput("ts=-9223372036854775809"),
      expected: match({ ts: parseErr("invalid_time") }),
    })
  );

  // Structured inputs distinguish booleans from numbers and numeric strings.
  // Keep explicit cast(int)'s boolean conversion as a paired control for the
  // rejection by cast(float), and keep implicit float separate from scale.
  for (const [source, suffix, from, makeSpec, input] of [
    ["object", "OBJ", { path: "value" }, (opts, sample) => objectSpec({
      ...opts, shape: ["value"], sampleObject: { value: sample },
    }), (value) => objectInput({ value })],
    ["args", "ARG", { arg: 0 }, (opts, sample) => argsSpec({
      ...opts, strings: ["v=", ""], sampleArgs: [sample],
    }), (value) => argsInput(["v=", ""], [value])],
  ]) {
    const castSpec = makeSpec({
      template: `tpl_04BOOL${suffix}`,
      event: "test.transform.cast_bool_numeric",
      fields: [
        field({ id: `fld_04BOOL${suffix}1`, name: "as_float", from, type: "float", transforms: [{ op: "cast", to: "float" }] }),
        field({ id: `fld_04BOOL${suffix}2`, name: "as_int", from, type: "int", transforms: [{ op: "cast", to: "int" }] }),
      ],
      sampleExpect: { as_float: 12, as_int: 12 },
    }, 12);
    for (const [label, value, expected] of [
      ["true", true, match({ as_float: parseErr("cast_failed"), as_int: okInt("1") })],
      ["false", false, match({ as_float: parseErr("cast_failed"), as_int: okInt("0") })],
      ["number_control", 12, match({ as_float: okFloat(12), as_int: okInt("12") })],
    ]) {
      vectors.push(vec({
        id: `vec_tr_cast_bool_numeric_${source}_${label}`,
        description: `${source} cast(float) rejects booleans while cast(int) accepts them; input ${label}`,
        tags: ["transform:cast", "cast:float", "cast:int", "boundary:bool_numeric_cast",
          ...(typeof value === "boolean" ? ["parse_error"] : ["ieee754"])],
        spec: castSpec,
        input: input(value),
        expected,
      }));
    }

    const scaleStringSpec = makeSpec({
      template: `tpl_04SCALE${suffix}`,
      event: "test.transform.scale_numeric_string",
      fields: [
        field({ id: `fld_04SCALE${suffix}1`, name: "divided", from, type: "float", transforms: [{ op: "scale", div: 100 }] }),
        field({ id: `fld_04SCALE${suffix}2`, name: "multiplied", from, type: "float", transforms: [{ op: "scale", mul: 3 }] }),
        field({ id: `fld_04SCALE${suffix}3`, name: "implicit", from, type: "float" }),
      ],
      sampleExpect: { divided: 19.99, multiplied: 5997, implicit: 1999 },
    }, 1999);
    const mismatch = () => parseErr("type_mismatch");
    for (const [label, value, divided, multiplied, implicit] of [
      ["integer_string", "1999", okFloatHex("4033fd70a3d70a3d"), okFloat(5997), mismatch()],
      ["signed_decimal_exponent_string", "-2.5E+2", okFloat(-2.5), okFloat(-750), mismatch()],
      ["nonnumeric_string", "not-a-number", mismatch(), mismatch(), mismatch()],
      ["empty_string", "", mismatch(), mismatch(), mismatch()],
      ["whitespace_string", " 1999 ", mismatch(), mismatch(), mismatch()],
      ["hex_string", "0x10", mismatch(), mismatch(), mismatch()],
      ["trailing_decimal_string", "1.", mismatch(), mismatch(), mismatch()],
      ["trailing_decimal_exponent_string", "1.e2", mismatch(), mismatch(), mismatch()],
      ["numeric_control", 1999, okFloatHex("4033fd70a3d70a3d"), okFloat(5997), okFloat(1999)],
    ]) {
      vectors.push(vec({
        id: `vec_tr_scale_strict_numeric_${source}_${label}`,
        description: `${source} scale accepts strict numeric strings but implicit float requires a number; input ${label}`,
        tags: ["transform:scale", "type:float", "boundary:strict_numeric_scale",
          ...(divided.status === "ok" ? ["ieee754"] : []),
          ...(implicit.status === "parse_error" ? ["parse_error"] : [])],
        spec: scaleStringSpec,
        input: input(value),
        expected: match({ divided, multiplied, implicit }),
      }));
    }
  }

  // One rest capture exercises direct final coercion as well as explicit cast
  // and both scale operators. Unlike a float hole, malformed text still matches.
  const decimalTextSpec = textSpec({
    template: "tpl_04DECTEXT",
    event: "test.transform.decimal_text",
    segments: [{ lit: "v=" }, { hole: "v", class: "rest" }],
    fields: [
      field({ id: "fld_04DECTEXT1", name: "direct", from: { hole: "v" }, type: "float" }),
      field({ id: "fld_04DECTEXT2", name: "cast", from: { hole: "v" }, type: "float", transforms: [{ op: "cast", to: "float" }] }),
      field({ id: "fld_04DECTEXT3", name: "multiplied", from: { hole: "v" }, type: "float", transforms: [{ op: "scale", mul: 2 }] }),
      field({ id: "fld_04DECTEXT4", name: "divided", from: { hole: "v" }, type: "float", transforms: [{ op: "scale", div: 2 }] }),
    ],
    sampleLine: "v=0.5",
    sampleExpect: { direct: 0.5, cast: 0.5, multiplied: 1, divided: 0.25 },
  });
  for (const [label, raw, value] of [
    ["unsigned", ".5", 0.5],
    ["negative", "-.5", -0.5],
    ["positive_exponent", "+.5E+2", 50],
    ["bare_dot", ".", null],
    ["missing_mantissa", ".e2", null],
    ["missing_exponent_digits", "-.5e+", null],
    ["trailing_decimal", "1.", null],
    ["space_padded", " .5", null],
    ["empty", "", null],
  ]) {
    const expected = value === null
      ? match({ direct: parseErr("cast_failed"), cast: parseErr("cast_failed"),
          multiplied: parseErr("type_mismatch"), divided: parseErr("type_mismatch") })
      : match({ direct: okFloat(value), cast: okFloat(value), multiplied: okFloat(value * 2),
          divided: okFloat(value / 2) });
    vectors.push(vec({
      id: `vec_tr_decimal_text_${label}`,
      description: `rest capture feeds direct float conversion, explicit cast and scale: ${label}`,
      tags: ["hole:rest", "type:float", "transform:cast", "cast:float", "transform:scale",
        "boundary:leading_dot", "boundary:float_text_diagnostic", value === null ? "parse_error" : "ieee754"],
      spec: decimalTextSpec,
      input: textInput(`v=${raw}`),
      expected,
    }));
  }

  // Structured strings may be cast or scaled explicitly but must not be
  // treated as numeric values merely because their field type is float.
  for (const [source, suffix, from, makeSpec, input] of [
    ["object", "OBJ", { path: "value" }, (opts) => objectSpec({
      ...opts, shape: ["value"], sampleObject: { value: 0.5 },
    }), (value) => objectInput({ value })],
    ["args", "ARG", { arg: 0 }, (opts) => argsSpec({
      ...opts, strings: ["v=", ""], sampleArgs: [0.5],
    }), (value) => argsInput(["v=", ""], [value])],
  ]) {
    const spec = makeSpec({
      template: `tpl_04DEC${suffix}`,
      event: "test.transform.decimal_structured",
      fields: [
        field({ id: `fld_04DEC${suffix}1`, name: "cast", from, type: "float", transforms: [{ op: "cast", to: "float" }] }),
        field({ id: `fld_04DEC${suffix}2`, name: "multiplied", from, type: "float", transforms: [{ op: "scale", mul: 2 }] }),
        field({ id: `fld_04DEC${suffix}3`, name: "divided", from, type: "float", transforms: [{ op: "scale", div: 2 }] }),
        field({ id: `fld_04DEC${suffix}4`, name: "implicit", from, type: "float" }),
      ],
      sampleExpect: { cast: 0.5, multiplied: 1, divided: 0.25, implicit: 0.5 },
    });
    for (const [label, raw, value] of [
      ["unsigned", ".5", 0.5],
      ["signed_exponent", "-.5E+2", -50],
      ["positive_exponent", "+.5e-2", 0.005],
      ["bare_dot", ".", null],
      ["missing_mantissa", ".e2", null],
      ["missing_exponent_digits", ".5e+", null],
    ]) {
      const mismatch = parseErr("type_mismatch");
      vectors.push(vec({
        id: `vec_tr_decimal_${source}_${label}`,
        description: `${source} numeric-string cast and scale with leading-dot grammar; implicit float still rejects strings: ${label}`,
        tags: ["transform:cast", "cast:float", "transform:scale", "type:float",
          "boundary:leading_dot", "boundary:strict_numeric_scale", "parse_error",
          ...(value === null ? [] : ["ieee754"])],
        spec,
        input: input(raw),
        expected: match({
          cast: value === null ? parseErr("cast_failed") : okFloat(value),
          multiplied: value === null ? mismatch : okFloat(value * 2),
          divided: value === null ? mismatch : okFloat(value / 2),
          implicit: mismatch,
        }),
      }));
    }
  }

  // Exact decimal unix_s uses the same leading-dot mantissa grammar without
  // passing through binary64.
  const unixLeadingDotRestSpec = ptSpec("unix_s", "0028", "0.5", 500);
  const unixLeadingDotFloatSpec = vectors.find(
    (v) => v.id === "vec_tr_parse_time_unix_s_float_hole_exact_decimal_023"
  ).spec;
  for (const [label, spec, raw, expected] of [
    ["rest_unsigned", unixLeadingDotRestSpec, ".5", okTs(500)],
    ["rest_signed_exponent", unixLeadingDotRestSpec, "+.5e-2", okTs(5)],
    ["float_exact_negative", unixLeadingDotFloatSpec, "-.00199999999999999999", okTs(-1)],
    ["rest_bare_dot", unixLeadingDotRestSpec, ".", parseErr("invalid_time")],
    ["rest_missing_mantissa", unixLeadingDotRestSpec, ".e2", parseErr("invalid_time")],
    ["rest_missing_exponent_digits", unixLeadingDotRestSpec, ".5e+", parseErr("invalid_time")],
    ["rest_trailing_decimal", unixLeadingDotRestSpec, "1.", parseErr("invalid_time")],
    ["rest_integer_part_control", unixLeadingDotRestSpec, "-0.00199999999999999999", okTs(-1)],
  ]) {
    vectors.push(vec({
      id: `vec_tr_parse_time_unix_s_leading_dot_${label}`,
      description: `Exact decimal unix_s mantissa grammar: ${label}`,
      tags: ["transform:parse_time", "parse_time:unix_s", "type:timestamp",
        "boundary:leading_dot", "ambiguity:unix_s_exact_decimal",
        ...(expected.status === "parse_error" ? ["parse_error"] : [])],
      spec,
      input: textInput(`ts=${raw}`),
      expected: match({ ts: expected }),
    }));
  }

  // unit, like scale, explicitly converts strict numeric strings. Exercise
  // all four ratio paths and integer finalization without allowing implicit
  // structured string-to-number coercion.
  for (const [source, suffix, from, makeSpec, input] of [
    ["object", "OBJ", { path: "value" }, (opts) => objectSpec({
      ...opts, shape: ["value"], sampleObject: { value: 4 },
    }), (value) => objectInput({ value })],
    ["args", "ARG", { arg: 0 }, (opts) => argsSpec({
      ...opts, strings: ["v=", ""], sampleArgs: [4],
    }), (value) => argsInput(["v=", ""], [value])],
  ]) {
    const unitField = (id, name, fromUnit, toUnit, type = "float") =>
      field({ id: `fld_04UNIT${suffix}${id}`, name, from, type,
        transforms: [{ op: "unit", from: fromUnit, to: toUnit }] });
    const spec = makeSpec({
      template: `tpl_04UNIT${suffix}`,
      event: "test.transform.unit_numeric_string",
      fields: [
        unitField(1, "identity", "ms", "ms"),
        unitField(2, "multiplied", "s", "ms"),
        unitField(3, "divided", "ms", "s"),
        unitField(4, "cross_base", "KiB", "KB"),
        unitField(5, "integer", "s", "ms", "int"),
        field({ id: `fld_04UNIT${suffix}6`, name: "implicit_float", from, type: "float" }),
        field({ id: `fld_04UNIT${suffix}7`, name: "implicit_int", from, type: "int" }),
      ],
      sampleExpect: { identity: 4, multiplied: 4000, divided: 4 / 1000,
        cross_base: (4 * 128) / 125, integer: 4000, implicit_float: 4, implicit_int: 4 },
    });
    for (const [label, raw, num] of [
      ["integer_string", "4", 4],
      ["leading_dot", ".5", 0.5],
      ["signed_exponent", "-.5E+2", -50],
      ["numeric_control", 4, 4],
      ["bare_dot", ".", null],
      ["trailing_decimal", "19.", null],
      ["missing_exponent_digits", ".5e+", null],
      ["whitespace", " .5", null],
      ["hex", "0x10", null],
      ["empty", "", null],
      ["boolean", true, null],
      ["array", [4], null],
    ]) {
      const mismatch = parseErr("type_mismatch");
      const valid = num !== null;
      const numeric = typeof raw === "number";
      vectors.push(vec({
        id: `vec_tr_unit_strict_numeric_${source}_${label}`,
        description: `${source} unit accepts only strict numeric strings, without implicit coercion: ${label}`,
        tags: ["transform:unit", "type:float", "type:int", "boundary:strict_numeric_unit",
          ...(valid ? ["ieee754"] : []), ...(numeric ? [] : ["parse_error"])],
        spec,
        input: input(raw),
        expected: match({
          identity: valid ? okFloat(num) : mismatch,
          multiplied: valid ? okFloat(num * 1000) : mismatch,
          divided: valid ? okFloat(num / 1000) : mismatch,
          cross_base: valid ? okFloat((num * 128) / 125) : mismatch,
          integer: valid ? okInt(num * 1000) : mismatch,
          implicit_float: numeric ? okFloat(raw) : mismatch,
          implicit_int: numeric ? okInt(raw) : mismatch,
        }),
      }));
    }
  }

  // Hosted differential reproducer fuzz_000117_numeric_ieee_int64
  // (also fuzz_000499_numeric_ieee_int64 and fuzz_000531_numeric_ieee_int64):
  // bounds-check the int hole before binary64 conversion, but do not lose -0.
  const zeroSpec = textSpec({
    template: "tpl_04INTZERO",
    event: "test.transform.int_zero",
    segments: [{ lit: "i=" }, { hole: "n", class: "int" }],
    fields: [
      field({ id: "fld_04ZERO0001", name: "integer", from: { hole: "n" }, type: "int" }),
      field({ id: "fld_04ZERO0002", name: "direct", from: { hole: "n" }, type: "float" }),
      field({ id: "fld_04ZERO0003", name: "scaled", from: { hole: "n" }, type: "float", transforms: [{ op: "scale", div: 10 }] }),
      field({ id: "fld_04ZERO0004", name: "negative_factor", from: { hole: "n" }, type: "float", transforms: [{ op: "scale", mul: -2 }] }),
      field({ id: "fld_04ZERO0005", name: "unit_identity", from: { hole: "n" }, type: "float", transforms: [{ op: "unit", from: "ms", to: "ms" }] }),
      field({ id: "fld_04ZERO0006", name: "unit_multiply", from: { hole: "n" }, type: "float", transforms: [{ op: "unit", from: "s", to: "ms" }] }),
      field({ id: "fld_04ZERO0007", name: "unit_divide", from: { hole: "n" }, type: "float", transforms: [{ op: "unit", from: "ms", to: "s" }] }),
      field({ id: "fld_04ZERO0008", name: "after_cast", from: { hole: "n" }, type: "float", transforms: [{ op: "cast", to: "int" }, { op: "cast", to: "float" }] }),
      field({ id: "fld_04ZERO0009", name: "scale_after_cast", from: { hole: "n" }, type: "float", transforms: [{ op: "cast", to: "int" }, { op: "scale", div: 10 }] }),
      field({ id: "fld_04ZERO0010", name: "unit_after_cast", from: { hole: "n" }, type: "float", transforms: [{ op: "cast", to: "int" }, { op: "unit", from: "s", to: "ms" }] }),
    ],
    sampleLine: "i=20",
    sampleExpect: { integer: 20, direct: 20, scaled: 2, negative_factor: -40,
      unit_identity: 20, unit_multiply: 20000, unit_divide: 0.02,
      after_cast: 20, scale_after_cast: 2, unit_after_cast: 20000 },
  });
  for (const [label, lexeme, zero] of [
    ["negative", "-0", -0],
    ["negative_padded", "-00", -0],
    ["positive", "+0", 0],
    ["overflow", "9223372036854775808", null],
  ]) {
    const expected = zero === null
      ? Object.fromEntries(zeroSpec.fields.map((f) => [f.name, parseErr("int_overflow")]))
      : { integer: okInt(0), direct: okFloat(zero), scaled: okFloat(zero),
          negative_factor: okFloat(-zero), unit_identity: okFloat(zero),
          unit_multiply: okFloat(zero), unit_divide: okFloat(zero),
          after_cast: okFloat(0), scale_after_cast: okFloat(0), unit_after_cast: okFloat(0) };
    vectors.push(vec({
      id: `vec_tr_int_hole_signed_zero_${label}`,
      description: `Integer hole binary64 conversions preserve signed zero only before an explicit int cast: ${lexeme} (fuzz_000117_numeric_ieee_int64)`,
      tags: ["hole:int", "type:int", "type:float", "transform:cast", "transform:scale",
        "transform:unit", "ieee754", "boundary:signed_zero", ...(zero === null ? ["parse_error"] : [])],
      spec: zeroSpec,
      input: textInput(`i=${lexeme}`),
      expected: match(expected),
    }));
  }

  // The original fuzz_000400_transforms_and_redaction case (whose minimized
  // receipt isolates the no-key hash failure) also maps an int hole as an enum.
  // Distinguish raw spellings instead of normalizing all three keys to 42.
  const rawEnumMap = { "42": "FORTY_TWO", "+42": "SIGNED", "042": "PADDED" };
  const intEnumSpec = textSpec({
    template: "tpl_04INTENUM",
    event: "test.transform.int_enum",
    segments: [{ lit: "raw=" }, { hole: "v", class: "int" }],
    fields: [
      field({ id: "fld_04ENUMINT1", name: "strict", from: { hole: "v" }, type: "enum", transforms: [{ op: "enum_map", map: rawEnumMap }] }),
      field({ id: "fld_04ENUMINT2", name: "fallback", from: { hole: "v" }, type: "enum", transforms: [{ op: "enum_map", map: { ok: "OK", err: "ERROR", café: "CAFE" }, default: "OTHER" }] }),
    ],
    sampleLine: "raw=42",
    sampleExpect: { strict: "FORTY_TWO", fallback: "OTHER" },
  });
  for (const [label, lexeme, mapped] of [
    ["plain", "42", "FORTY_TWO"],
    ["signed", "+42", "SIGNED"],
    ["padded", "042", "PADDED"],
    ["unmapped", "43", null],
    ["overflow", "9223372036854775808", null],
  ]) {
    const overflow = label === "overflow";
    vectors.push(vec({
      id: `vec_tr_enum_map_int_hole_${label}`,
      description: `Leading enum_map consults the exact integer-hole spelling after Int64 bounds: ${lexeme} (source fuzz_000400_transforms_and_redaction)`,
      tags: ["hole:int", "type:enum", "transform:enum_map", ...(mapped === null ? ["parse_error"] : [])],
      spec: intEnumSpec,
      input: textInput(`raw=${lexeme}`),
      expected: match({
        strict: overflow ? parseErr("int_overflow") : mapped === null ? parseErr("unmapped_enum") : okEnum(mapped),
        fallback: overflow ? parseErr("int_overflow") : okEnum("OTHER"),
      }),
    }));
  }

  return {
    suite: "04-transforms-core",
    description: "Golden conformance vectors covering cast, scale (IEEE-754 single-op bit patterns), unit (all time and byte units), parse_time (all 10 formats including exact decimal unix_s), lower (locale-independent UTF-8), and enum_map transforms.",
    vectors,
  };
}
