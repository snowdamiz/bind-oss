// Local schema-valid probes, deliberately kept outside the shared golden corpus.
// The expectations are declared here, independently of either implementation.
const cast = (to) => ({ op: "cast", to });
const err = (code) => ({ status: "parse_error", code });
const ok = (type, value) => ({ status: "ok", type, value });

export function jsonSourceKindProbes(suite) {
  const vectors = [];
  const nonnumeric = [
    ["true", true, true],
    ["false", false, false],
    ["quotedone", '"1"', "1"],
    ["quotedzero", '"0"', "0"],
    ["quotedbool", '"true"', "true"],
    ["quotednull", '"null"', "null"],
    ["quotedjson", '"[1]"', "[1]"],
    ["quotedepoch", '"2026-12-02T00:00:00Z"', "2026-12-02T00:00:00Z"],
    ["quotedip", '"192.0.2.1"', "192.0.2.1"],
    ["null", "null", null],
    ["array", [1], [1]],
    ["object", { n: 1 }, { n: 1 }],
  ];
  // All of these operations receive an explicit JSON value, not the original
  // structured string/bool. The field may end in a different declared type.
  const routes = [
    ["int_text", "string", [cast("int"), cast("string")], err("cast_failed")],
    ["int", "int", [cast("int")], err("cast_failed")],
    ["int_drop", "string", [cast("int"), { op: "drop" }], err("cast_failed")],
    ["float", "float", [cast("float")], err("cast_failed")],
    ["bool", "bool", [cast("bool")], err("cast_failed")],
    ["scale", "float", [{ op: "scale", mul: 2 }], err("type_mismatch")],
    ["unit", "float", [{ op: "unit", from: "s", to: "ms" }], err("type_mismatch")],
    ...["unix_s", "unix_ms", "unix_us", "unix_ns", "iso8601"].map((format) =>
      ["time_" + format, "timestamp", [{ op: "parse_time", format }], err("invalid_time")]),
    ["repeated_int", "int", [cast("json"), cast("int")], err("cast_failed")],
    ["implicit_int", "int", [], err("type_mismatch")],
    ["implicit_float", "float", [], err("type_mismatch")],
    ["implicit_bool", "bool", [], err("type_mismatch")],
    ["implicit_str", "string", [], err("type_mismatch")],
    ["implicit_enum", "enum", [], err("type_mismatch")],
    ["lower_then_int", "int", [{ op: "lower" }, cast("int")], err("type_mismatch")],
    ["enum_then_int", "int", [{ op: "enum_map", map: { "1": "1" }, default: "1" }, cast("int")], err("type_mismatch")],
    ["ip", "string", [{ op: "mask", mode: "ip_prefix" }], err("invalid_ip")],
    ["repeat_json", "json", [cast("json")], null],
    ["encoded", "string", [cast("string")], null],
  ];
  const direct = [
    ["boolint", true, "string", [cast("int"), cast("string")], ok("string", "1"), "1"],
    ["falseint", false, "int", [cast("int")], ok("int", "0"), 0],
    ["textint", "1", "int", [cast("int")], ok("int", "1"), 1],
    ["textfloat", "1", "float", [cast("float")], ok("float", "3ff0000000000000"), 1],
    ["textbool", "true", "bool", [cast("bool")], ok("bool", true), true],
    ["textscale", "1", "float", [{ op: "scale", mul: 2 }], ok("float", "4000000000000000"), 2],
    ["textunit", "1", "float", [{ op: "unit", from: "s", to: "ms" }], ok("float", "408f400000000000"), 1000],
    ["texttime", "1", "timestamp", [{ op: "parse_time", format: "unix_s" }], ok("timestamp", 1000), 1000],
    ["jsonint", "1", "int", [cast("json"), cast("int")], ok("int", "1"), 1],
    ["jsonbool", "1", "bool", [cast("json"), cast("bool")], ok("bool", true), true],
    ["jsontwiceint", "1", "int", [cast("json"), cast("json"), cast("int")], ok("int", "1"), 1],
  ];

  for (const kind of ["object", "args"]) {
    const base = suite.vectors.find((v) => v.id === `vec_structured_json_${kind}_above_safe`);
    const sample = (v) => kind === "object" ? { object: { payload: { v } } } : { args: ["label", v] };
    const input = (v) => ({ ...base.input, ...sample(v) });
    const decl = (name, type, transforms, i) => ({
      ...base.spec.fields[0], id: "fld_jsonkind" + i, name, type, transforms,
    });
    const fields = routes.map(([name, type, tail], i) => decl(name, type, [cast("json"), ...tail], i));
    // A null binding is missing even for routes that cannot succeed on JSON;
    // the meaningful direct and numeric JSON positive controls follow below.
    const spec = { ...base.spec, fields, tests: [{
      ...sample(null), expect: Object.fromEntries(fields.map((f) => [f.name, null])),
    }] };
    for (const [name, value, parsed] of nonnumeric) {
      const expected = Object.fromEntries(routes.map(([field, , , result]) => [field,
        result ?? (field === "repeat_json" ? ok("json", parsed) : ok("string", JSON.stringify(parsed))),
      ]));
      vectors.push({ ...base, description: "JSON source-kind conversion boundary probe",
        id: `vec_json_kind_${kind}_${name}`, spec, input: input(value),
        expected: { matched: true, fields: expected } });
    }

    for (const [name, value, type, transforms, result, embedded] of direct) {
      const fields = [decl("value", type, transforms, 0)];
      const spec = { ...base.spec, fields, tests: [{ ...sample(value), expect: { value: embedded } }] };
      vectors.push({ ...base, description: "JSON source-kind conversion boundary probe",
        id: `vec_json_kind_${kind}_${name}`, spec, input: input(value),
        expected: { matched: true, fields: { value: result } } });
    }
  }
  // A parsed JSON string from a text hole must not re-enter the raw-hole
  // implicit numeric grammar either. Use a numeric positive embedded sample.
  const base = suite.vectors.find((v) => v.id === "vec_structured_json_object_above_safe");
  const numericSample = {
    int_text: "1", int: 1, int_drop: null, float: 1, bool: true, scale: 2, unit: 1000,
    time_unix_s: 1000, time_unix_ms: 1, time_unix_us: 0, time_unix_ns: 0,
    repeated_int: 1, implicit_int: 1, implicit_float: 1, repeat_json: 1, encoded: "1",
  };
  const textRoutes = routes.filter(([name]) => Object.hasOwn(numericSample, name));
  const fields = textRoutes.map(([name, type, tail], i) => ({
    ...base.spec.fields[0], id: "fld_jsonkindtext" + i, name, type, from: { hole: "v" },
    transforms: [cast("json"), ...tail],
  }));
  const spec = { ...base.spec, fields,
    match: { kind: "text", segments: [{ lit: "v=" }, { hole: "v", class: "rest" }] },
    tests: [{ line: "v=1", expect: numericSample }],
  };
  for (const [name, value, parsed] of nonnumeric) {
    const expected = Object.fromEntries(textRoutes.map(([field, , , result]) => [field,
      result ?? (field === "repeat_json" ? ok("json", parsed) : ok("string", JSON.stringify(parsed))),
    ]));
    const line = "v=" + (typeof value === "string" ? value : JSON.stringify(value));
    vectors.push({ ...base, description: "A parsed JSON hole value retains its source kind",
      id: `vec_json_kind_text_${name}`, spec,
      tags: ["boundary:structured_json_number", "transform:cast", "match:text"],
      input: { kind: "text", line },
      expected: { matched: true, fields: expected } });
  }
  // A validated JSON-class hole is still a raw lexeme until conversion.
  // Preserve the original raw-string golden and explicitly exercise parsing
  // followed by repeat-json and serialization without reparsing a JSON value.
  const containerFields = [
    ["raw", "string", []],
    ["implicit", "json", []],
    ["parsed", "json", [cast("json"), cast("json")]],
    ["serialized", "string", [cast("json"), cast("string")]],
  ].map(([name, type, transforms], i) => ({
    ...base.spec.fields[0], id: "fld_jsonkindcontainer" + i, name, type, from: { hole: "v" }, transforms,
  }));
  const containerSpec = { ...base.spec, fields: containerFields,
    match: { kind: "text", segments: [{ lit: "v=" }, { hole: "v", class: "json" }] },
    tests: [{ line: 'v={"n":1}', expect: { raw: '{"n":1}', implicit: { n: 1 }, parsed: { n: 1 }, serialized: '{"n":1}' } }],
  };
  vectors.push({ ...base, description: "A JSON-class text hole begins as a raw capture",
    id: "vec_json_kind_text_container", spec: containerSpec,
    tags: ["hole:json", "transform:cast", "sql:refuse", "sql:refuse:json_hole"],
    sql: { supported: false, refusal_code: "unsupported_json_hole", reason: "The SQL compiler does not support JSON-class text holes." },
    input: { kind: "text", line: 'v={"n":1, "m":2}' },
    expected: { matched: true, fields: {
      raw: ok("string", '{"n":1, "m":2}'),
      implicit: ok("json", { n: 1, m: 2 }),
      parsed: ok("json", { n: 1, m: 2 }),
      serialized: ok("string", '{"n":1,"m":2}'),
    } },
  });
  return { ...suite, vectors };
}
