import {
  field,
  match,
  noMatch,
  okInt,
  okJson,
  okStr,
  parseErr,
  textInput,
  textSpec,
  vec,
} from "../lib/vector-builders.mjs";

export function buildSuite03() {
  const vectors = [];

  // ---- QUOTED (16 vectors) ----
  const quotedSpec = textSpec({
    template: "tpl_01HOLEQUOT1",
    event: "test.hole.quoted",
    segments: [{ lit: "msg=" }, { hole: "msg", class: "quoted" }],
    fields: [field({ id: "fld_01QUOT0001", name: "msg", from: { hole: "msg" }, type: "string", semantic: "text" })],
    sampleLine: 'msg="hello world"',
    sampleExpect: { msg: "hello world" },
  });

  const quotedNextLitSpec = textSpec({
    template: "tpl_01HOLEQUOT2",
    event: "test.hole.quoted_next_lit",
    segments: [
      { lit: "msg=" },
      { hole: "msg", class: "quoted" },
      { lit: " paid " },
      { hole: "amt", class: "int" },
    ],
    fields: [
      field({ id: "fld_01QUOT0002", name: "msg", from: { hole: "msg" }, type: "string", semantic: "text" }),
      field({ id: "fld_01QUOT0003", name: "amt", from: { hole: "amt" }, type: "int", semantic: "count" }),
    ],
    sampleLine: 'msg="ok" paid 10',
    sampleExpect: { msg: "ok", amt: 10 },
  });

  vectors.push(
    vec({
      id: "vec_hole_quoted_double_basic_001",
      description: "quoted hole extracts double-quoted string and strips outer quotes",
      tags: ["hole:quoted", "ambiguity:quoted_unquote"],
      spec: quotedSpec,
      input: textInput('msg="hello world"'),
      expected: match({ msg: okStr("hello world") }),
    }),
    vec({
      id: "vec_hole_quoted_double_empty_002",
      description: "quoted hole matches empty double-quoted string",
      tags: ["hole:quoted", "boundary:empty"],
      spec: quotedSpec,
      input: textInput('msg=""'),
      expected: match({ msg: okStr("") }),
    }),
    vec({
      id: "vec_hole_quoted_double_escaped_quote_003",
      description: "quoted hole unescapes backslash-double-quote inside double quotes",
      tags: ["hole:quoted", "ambiguity:quoted_unquote"],
      spec: quotedSpec,
      input: textInput('msg="say \\"hi\\""'),
      expected: match({ msg: okStr('say "hi"') }),
    }),
    vec({
      id: "vec_hole_quoted_double_escaped_backslash_004",
      description: "quoted hole handles escaped backslash before closing quote",
      tags: ["hole:quoted", "ambiguity:quoted_unquote"],
      spec: quotedSpec,
      input: textInput('msg="c:\\\\dir\\\\"'),
      expected: match({ msg: okStr("c:\\dir\\") }),
    }),
    vec({
      id: "vec_hole_quoted_double_escapes_nrt_005",
      description: "quoted hole unescapes \\n, \\r, and \\t sequences",
      tags: ["hole:quoted", "ambiguity:quoted_unquote"],
      spec: quotedSpec,
      input: textInput('msg="line1\\n\\tline2\\r"'),
      expected: match({ msg: okStr("line1\n\tline2\r") }),
    }),
    vec({
      id: "vec_hole_quoted_single_basic_006",
      description: "quoted hole matches single-quoted string",
      tags: ["hole:quoted", "ambiguity:quoted_unquote"],
      spec: quotedSpec,
      input: textInput("msg='hello world'"),
      expected: match({ msg: okStr("hello world") }),
    }),
    vec({
      id: "vec_hole_quoted_single_empty_007",
      description: "quoted hole matches empty single-quoted string",
      tags: ["hole:quoted", "boundary:empty"],
      spec: quotedSpec,
      input: textInput("msg=''"),
      expected: match({ msg: okStr("") }),
    }),
    vec({
      id: "vec_hole_quoted_single_escaped_apos_008",
      description: "quoted hole unescapes \\' inside single quotes",
      tags: ["hole:quoted", "ambiguity:quoted_unquote"],
      spec: quotedSpec,
      input: textInput("msg='it\\'s fine'"),
      expected: match({ msg: okStr("it's fine") }),
    }),
    vec({
      id: "vec_hole_quoted_mixed_quotes_inside_009",
      description: "double-quoted string contains literal single quote without escaping",
      tags: ["hole:quoted"],
      spec: quotedSpec,
      input: textInput('msg="it\'s ok"'),
      expected: match({ msg: okStr("it's ok") }),
    }),
    vec({
      id: "vec_hole_quoted_contains_next_literal_010",
      description: "quoted value containing the next literal does not prematurely terminate",
      tags: ["hole:quoted", "boundary:contains_next_lit"],
      spec: quotedNextLitSpec,
      input: textInput('msg="a paid b" paid 42'),
      expected: match({ msg: okStr("a paid b"), amt: okInt("42") }),
    }),
    vec({
      id: "vec_hole_quoted_unicode_and_nbsp_011",
      description: "quoted string preserves UTF-8 emoji, combining marks, and U+00A0",
      tags: ["hole:quoted", "unicode", "unicode:nbsp", "unicode:emoji"],
      spec: quotedSpec,
      input: textInput('msg="cafe\u0301\u00a0\u{1F680}"'),
      expected: match({ msg: okStr("cafe\u0301\u00a0\u{1F680}") }),
    }),
    vec({
      id: "vec_hole_quoted_reject_unclosed_double_012",
      description: "quoted hole rejects unclosed double quote",
      tags: ["hole:quoted", "no_match"],
      spec: quotedSpec,
      input: textInput('msg="hello'),
      expected: noMatch(),
    }),
    vec({
      id: "vec_hole_quoted_reject_unclosed_single_013",
      description: "quoted hole rejects unclosed single quote",
      tags: ["hole:quoted", "no_match"],
      spec: quotedSpec,
      input: textInput("msg='hello"),
      expected: noMatch(),
    }),
    vec({
      id: "vec_hole_quoted_reject_mismatched_quotes_014",
      description: "quoted hole rejects mismatched opening and closing quotes",
      tags: ["hole:quoted", "no_match"],
      spec: quotedSpec,
      input: textInput('msg="hello\''),
      expected: noMatch(),
    }),
    vec({
      id: "vec_hole_quoted_reject_unquoted_015",
      description: "quoted hole rejects unquoted word",
      tags: ["hole:quoted", "no_match"],
      spec: quotedSpec,
      input: textInput("msg=hello"),
      expected: noMatch(),
    }),
    vec({
      id: "vec_hole_quoted_reject_escaped_closing_quote_016",
      description: "quoted hole rejects string whose final quote is escaped",
      tags: ["hole:quoted", "no_match"],
      spec: quotedSpec,
      input: textInput('msg="hello\\"'),
      expected: noMatch(),
    })
  );

  // ---- JSON (20 vectors — ALL SQL-refused!) ----
  const jsonSpec = textSpec({
    template: "tpl_01HOLEJSON1",
    event: "test.hole.json",
    segments: [{ lit: "payload=" }, { hole: "data", class: "json" }],
    fields: [field({ id: "fld_01JSON0001", name: "data", from: { hole: "data" }, type: "json", semantic: "unknown" })],
    sampleLine: 'payload={"k":1}',
    sampleExpect: { data: { k: 1 } },
  });

  const jsonMidSpec = textSpec({
    template: "tpl_01HOLEJSON2",
    event: "test.hole.json_mid",
    segments: [{ lit: "payload=" }, { hole: "data", class: "json" }, { lit: " end" }],
    fields: [field({ id: "fld_01JSON0002", name: "data", from: { hole: "data" }, type: "json", semantic: "unknown" })],
    sampleLine: 'payload={"ok":true} end',
    sampleExpect: { data: { ok: true } },
  });

  const jsonTwoSpec = textSpec({
    template: "tpl_01HOLEJSON3",
    event: "test.hole.json_two",
    segments: [
      { lit: "req=" },
      { hole: "req", class: "json" },
      { lit: " res=" },
      { hole: "res", class: "json" },
    ],
    fields: [
      field({ id: "fld_01JSON0003", name: "req", from: { hole: "req" }, type: "json", semantic: "unknown" }),
      field({ id: "fld_01JSON0004", name: "res", from: { hole: "res" }, type: "json", semantic: "unknown" }),
    ],
    sampleLine: 'req={"a":1} res=[2,3]',
    sampleExpect: { req: { a: 1 }, res: [2, 3] },
  });

  const jsonAsStrSpec = textSpec({
    template: "tpl_01HOLEJSON4",
    event: "test.hole.json_str",
    segments: [{ lit: "raw=" }, { hole: "raw", class: "json" }],
    fields: [field({ id: "fld_01JSON0005", name: "raw", from: { hole: "raw" }, type: "string", semantic: "text" })],
    sampleLine: 'raw={"a":1}',
    sampleExpect: { raw: '{"a":1}' },
  });

  vectors.push(
    vec({
      id: "vec_hole_json_flat_object_001",
      description: "json hole parses flat JSON object (SQL compiler must refuse)",
      tags: ["hole:json", "type:json"],
      spec: jsonSpec,
      input: textInput('payload={"k":1,"s":"v"}'),
      expected: match({ data: okJson({ k: 1, s: "v" }) }),
    }),
    vec({
      id: "vec_hole_json_empty_object_002",
      description: "json hole parses empty JSON object {}",
      tags: ["hole:json", "type:json", "boundary:empty"],
      spec: jsonSpec,
      input: textInput("payload={}"),
      expected: match({ data: okJson({}) }),
    }),
    vec({
      id: "vec_hole_json_empty_array_003",
      description: "json hole parses empty JSON array []",
      tags: ["hole:json", "type:json", "boundary:empty"],
      spec: jsonSpec,
      input: textInput("payload=[]"),
      expected: match({ data: okJson([]) }),
    }),
    vec({
      id: "vec_hole_json_nested_mixed_004",
      description: "json hole balances nested objects and arrays",
      tags: ["hole:json", "type:json"],
      spec: jsonSpec,
      input: textInput('payload={"a":{"b":[1,2,{"c":true}]},"d":null}'),
      expected: match({ data: okJson({ a: { b: [1, 2, { c: true }] }, d: null }) }),
    }),
    vec({
      id: "vec_hole_json_top_level_array_005",
      description: "json hole parses top-level heterogeneous JSON array",
      tags: ["hole:json", "type:json"],
      spec: jsonSpec,
      input: textInput('payload=[1,"two",{"three":3},false,null]'),
      expected: match({ data: okJson([1, "two", { three: 3 }, false, null]) }),
    }),
    vec({
      id: "vec_hole_json_braces_inside_string_006",
      description: "json hole ignores braces, brackets, and escaped quotes inside string literals",
      tags: ["hole:json", "type:json", "boundary:escaped_delimiters"],
      spec: jsonSpec,
      input: textInput('payload={"text":"} ] \\" \\\\ { ["}'),
      expected: match({ data: okJson({ text: '} ] " \\ { [' }) }),
    }),
    vec({
      id: "vec_hole_json_deep_nesting_007",
      description: "json hole balances 5-level nested JSON object",
      tags: ["hole:json", "type:json"],
      spec: jsonSpec,
      input: textInput('payload={"l1":{"l2":{"l3":{"l4":{"l5":42}}}}}'),
      expected: match({ data: okJson({ l1: { l2: { l3: { l4: { l5: 42 } } } } }) }),
    }),
    vec({
      id: "vec_hole_json_contains_next_literal_008",
      description: "json hole containing the next literal inside a JSON string does not stop early",
      tags: ["hole:json", "type:json", "boundary:contains_next_lit"],
      spec: jsonMidSpec,
      input: textInput('payload={"msg":" end "} end'),
      expected: match({ data: okJson({ msg: " end " }) }),
    }),
    vec({
      id: "vec_hole_json_unicode_and_escapes_009",
      description: "json hole decodes \\u00e9 and preserves UTF-8 emoji inside JSON strings",
      tags: ["hole:json", "type:json", "unicode", "unicode:emoji"],
      spec: jsonSpec,
      input: textInput('payload={"label":"caf\\u00e9","icon":"\u{1F680}"}'),
      expected: match({ data: okJson({ label: "caf\u00e9", icon: "\u{1F680}" }) }),
    }),
    vec({
      id: "vec_hole_json_numbers_bools_null_010",
      description: "json hole preserves negative ints, floats, booleans, and null",
      tags: ["hole:json", "type:json"],
      spec: jsonSpec,
      input: textInput('payload={"neg":-5,"flt":1.25,"t":true,"f":false,"n":null}'),
      expected: match({ data: okJson({ neg: -5, flt: 1.25, t: true, f: false, n: null }) }),
    }),
    vec({
      id: "vec_hole_json_two_holes_011",
      description: "two json holes in one text spec parse independently",
      tags: ["hole:json", "type:json"],
      spec: jsonTwoSpec,
      input: textInput('req={"id":1,"tags":["a","b"]} res=[{"ok":true}]'),
      expected: match({ req: okJson({ id: 1, tags: ["a", "b"] }), res: okJson([{ ok: true }]) }),
    }),
    vec({
      id: "vec_hole_json_as_string_field_012",
      description: "json hole bound to string field stores exact raw JSON slice",
      tags: ["hole:json", "type:string"],
      spec: jsonAsStrSpec,
      input: textInput('raw={"b":2, "a":1}'),
      expected: match({ raw: okStr('{"b":2, "a":1}') }),
    }),
    vec({
      id: "vec_hole_json_reject_unclosed_object_013",
      description: "json hole rejects unclosed JSON object (still tagged sql:refuse)",
      tags: ["hole:json", "no_match"],
      spec: jsonSpec,
      input: textInput('payload={"a":1'),
      expected: noMatch(),
    }),
    vec({
      id: "vec_hole_json_reject_unclosed_array_014",
      description: "json hole rejects unclosed JSON array",
      tags: ["hole:json", "no_match"],
      spec: jsonSpec,
      input: textInput("payload=[1,2"),
      expected: noMatch(),
    }),
    vec({
      id: "vec_hole_json_reject_extra_closing_brace_015",
      description: "json hole stops at balanced brace so extra trailing brace fails match",
      tags: ["hole:json", "no_match"],
      spec: jsonSpec,
      input: textInput('payload={"a":1}}'),
      expected: noMatch(),
    }),
    vec({
      id: "vec_hole_json_reject_unquoted_key_016",
      description: "json hole rejects invalid JSON with unquoted key",
      tags: ["hole:json", "no_match"],
      spec: jsonSpec,
      input: textInput("payload={a:1}"),
      expected: noMatch(),
    }),
    vec({
      id: "vec_hole_json_reject_trailing_comma_017",
      description: "json hole rejects invalid JSON with trailing comma",
      tags: ["hole:json", "no_match"],
      spec: jsonSpec,
      input: textInput('payload={"a":1,}'),
      expected: noMatch(),
    }),
    vec({
      id: "vec_hole_json_reject_bare_string_018",
      description: "json hole accepts only balanced JSON object or array, not bare string",
      tags: ["hole:json", "no_match"],
      spec: jsonSpec,
      input: textInput('payload="hello"'),
      expected: noMatch(),
    }),
    vec({
      id: "vec_hole_json_reject_bare_number_019",
      description: "json hole accepts only balanced JSON object or array, not bare number",
      tags: ["hole:json", "no_match"],
      spec: jsonSpec,
      input: textInput("payload=123"),
      expected: noMatch(),
    }),
    vec({
      id: "vec_hole_json_reject_empty_020",
      description: "json hole rejects empty value",
      tags: ["hole:json", "no_match", "boundary:empty"],
      spec: jsonSpec,
      input: textInput("payload="),
      expected: noMatch(),
    })
  );

  // ---- UNTIL (19 vectors — before every kind of literal!) ----
  const untilChar = (delim, tplSuffix) =>
    textSpec({
      template: `tpl_01UNTIL${tplSuffix}`,
      event: "test.hole.until",
      segments: [
        { lit: "k=" },
        { hole: "v", class: "until" },
        { lit: delim },
        { hole: "tail", class: "rest" },
      ],
      fields: [
        field({ id: "fld_01UNT00001", name: "v", from: { hole: "v" }, type: "string", semantic: "text" }),
        field({ id: "fld_01UNT00002", name: "tail", from: { hole: "tail" }, type: "string", semantic: "text" }),
      ],
      sampleLine: `k=abc${delim}xyz`,
      sampleExpect: { v: "abc", tail: "xyz" },
    });

  vectors.push(
    vec({
      id: "vec_hole_until_comma_001",
      description: "until hole stops at single-char comma literal",
      tags: ["hole:until", "until:single_char"],
      spec: untilChar(",", "001"),
      input: textInput("k=hello world,next=1"),
      expected: match({ v: okStr("hello world"), tail: okStr("next=1") }),
    }),
    vec({
      id: "vec_hole_until_semicolon_002",
      description: "until hole stops at single-char semicolon literal",
      tags: ["hole:until", "until:single_char"],
      spec: untilChar(";", "002"),
      input: textInput("k=part one;part two"),
      expected: match({ v: okStr("part one"), tail: okStr("part two") }),
    }),
    vec({
      id: "vec_hole_until_pipe_003",
      description: "until hole stops at regex-special pipe literal |",
      tags: ["hole:until", "until:regex_meta"],
      spec: untilChar("|", "003"),
      input: textInput("k=alpha beta|gamma"),
      expected: match({ v: okStr("alpha beta"), tail: okStr("gamma") }),
    }),
    vec({
      id: "vec_hole_until_close_paren_004",
      description: "until hole stops at regex-special closing parenthesis )",
      tags: ["hole:until", "until:regex_meta"],
      spec: untilChar(")", "004"),
      input: textInput("k=inner text) after"),
      expected: match({ v: okStr("inner text"), tail: okStr(" after") }),
    }),
    vec({
      id: "vec_hole_until_close_bracket_005",
      description: "until hole stops at regex-special closing bracket ]",
      tags: ["hole:until", "until:regex_meta"],
      spec: untilChar("]", "005"),
      input: textInput("k=tag value] rest"),
      expected: match({ v: okStr("tag value"), tail: okStr(" rest") }),
    }),
    vec({
      id: "vec_hole_until_colon_006",
      description: "until hole stops at single-char colon literal",
      tags: ["hole:until", "until:single_char"],
      spec: untilChar(":", "006"),
      input: textInput("k=host name:8080"),
      expected: match({ v: okStr("host name"), tail: okStr("8080") }),
    }),
    vec({
      id: "vec_hole_until_multichar_arrow_007",
      description: "until hole stops at multi-char literal ' -> '",
      tags: ["hole:until", "until:multi_char"],
      spec: untilChar(" -> ", "007"),
      input: textInput("k=state-a -> state-b"),
      expected: match({ v: okStr("state-a"), tail: okStr("state-b") }),
    }),
    vec({
      id: "vec_hole_until_multichar_word_008",
      description: "until hole stops at multi-char word literal ' completed'",
      tags: ["hole:until", "until:multi_char"],
      spec: untilChar(" completed", "008"),
      input: textInput("k=job 42 completed in 5s"),
      expected: match({ v: okStr("job 42"), tail: okStr(" in 5s") }),
    }),
    vec({
      id: "vec_hole_until_regex_metachars_bracket_009",
      description: "until hole escapes RE2 metacharacters in literal [end]",
      tags: ["hole:until", "until:regex_meta"],
      spec: untilChar("[end]", "009"),
      input: textInput("k=payload e n d [end] done"),
      expected: match({ v: okStr("payload e n d "), tail: okStr(" done") }),
    }),
    vec({
      id: "vec_hole_until_regex_metachars_quantifiers_010",
      description: "until hole escapes RE2 metacharacters $. * + ? in literal",
      tags: ["hole:until", "until:regex_meta"],
      spec: untilChar("$.*+?", "010"),
      input: textInput("k=not-matched-by-dot$.*+?ok"),
      expected: match({ v: okStr("not-matched-by-dot"), tail: okStr("ok") }),
    }),
    vec({
      id: "vec_hole_until_regex_metachars_backslash_011",
      description: "until hole escapes literal backslash \\done",
      tags: ["hole:until", "until:regex_meta"],
      spec: untilChar("\\done", "011"),
      input: textInput("k=path\\to\\file\\done!"),
      expected: match({ v: okStr("path\\to\\file"), tail: okStr("!") }),
    }),
    vec({
      id: "vec_hole_until_utf8_arrow_012",
      description: "until hole stops at multi-byte UTF-8 literal ' → '",
      tags: ["hole:until", "until:unicode", "unicode"],
      spec: untilChar(" \u2192 ", "012"),
      input: textInput("k=Tokyo \u2192 Osaka"),
      expected: match({ v: okStr("Tokyo"), tail: okStr("Osaka") }),
    }),
    vec({
      id: "vec_hole_until_emoji_delim_013",
      description: "until hole stops at 4-byte UTF-8 emoji literal ' 🚀 '",
      tags: ["hole:until", "until:unicode", "unicode:emoji"],
      spec: untilChar(" \u{1F680} ", "013"),
      input: textInput("k=deploy v2 \u{1F680} prod"),
      expected: match({ v: okStr("deploy v2"), tail: okStr("prod") }),
    }),
    vec({
      id: "vec_hole_until_empty_match_014",
      description: "until hole matches empty string when followed immediately by literal",
      tags: ["hole:until", "boundary:empty"],
      spec: untilChar(";", "014"),
      input: textInput("k=;after"),
      expected: match({ v: okStr(""), tail: okStr("after") }),
    }),
    vec({
      id: "vec_hole_until_leftmost_non_greedy_015",
      description: "until hole stops at first (leftmost) occurrence when delimiter repeats",
      tags: ["hole:until", "boundary:leftmost"],
      spec: untilChar(",", "015"),
      input: textInput("k=foo,bar,baz"),
      expected: match({ v: okStr("foo"), tail: okStr("bar,baz") }),
    }),
    vec({
      id: "vec_hole_until_spaces_tabs_unicode_016",
      description: "until hole captures spaces, tabs, U+00A0, U+3000, and emoji",
      tags: ["hole:until", "unicode:nbsp", "unicode:ideographic_space", "unicode:emoji"],
      spec: untilChar(";", "016"),
      input: textInput("k=a b\tc\u00a0d\u3000\u{1F680};end"),
      expected: match({ v: okStr("a b\tc\u00a0d\u3000\u{1F680}"), tail: okStr("end") }),
    }),
    vec({
      id: "vec_hole_until_chained_three_017",
      description: "three chained until holes separated by distinct bracket literals",
      tags: ["hole:until"],
      spec: textSpec({
        template: "tpl_01UNTIL017",
        event: "test.hole.until_chain",
        segments: [
          { lit: "[" },
          { hole: "a", class: "until" },
          { lit: "] [" },
          { hole: "b", class: "until" },
          { lit: "] [" },
          { hole: "c", class: "until" },
          { lit: "]" },
        ],
        fields: [
          field({ id: "fld_01UNT00011", name: "a", from: { hole: "a" }, type: "string", semantic: "text" }),
          field({ id: "fld_01UNT00012", name: "b", from: { hole: "b" }, type: "string", semantic: "text" }),
          field({ id: "fld_01UNT00013", name: "c", from: { hole: "c" }, type: "string", semantic: "text" }),
        ],
        sampleLine: "[one] [two words] [three]",
        sampleExpect: { a: "one", b: "two words", c: "three" },
      }),
      input: textInput("[svc-a] [region us-east] [status ok]"),
      expected: match({ a: okStr("svc-a"), b: okStr("region us-east"), c: okStr("status ok") }),
    }),
    vec({
      id: "vec_hole_until_reject_missing_delim_018",
      description: "until hole fails to match when following literal never appears",
      tags: ["hole:until", "no_match"],
      spec: untilChar(" -> ", "018"),
      input: textInput("k=state-a without arrow"),
      expected: noMatch(),
    }),
    vec({
      id: "vec_hole_until_reject_partial_delim_019",
      description: "until hole fails to match when following multi-char literal is truncated",
      tags: ["hole:until", "no_match"],
      spec: untilChar(" -> ", "019"),
      input: textInput("k=state-a ->"),
      expected: noMatch(),
    })
  );

  // ---- REST (10 vectors) ----
  const restSpec = textSpec({
    template: "tpl_01HOLEREST1",
    event: "test.hole.rest",
    segments: [{ lit: "note=" }, { hole: "note", class: "rest" }],
    fields: [field({ id: "fld_01REST0001", name: "note", from: { hole: "note" }, type: "string", semantic: "text" })],
    sampleLine: "note=hello world",
    sampleExpect: { note: "hello world" },
  });

  const restSoloSpec = textSpec({
    template: "tpl_01HOLEREST2",
    event: "test.hole.rest_solo",
    segments: [{ hole: "raw", class: "rest" }],
    fields: [field({ id: "fld_01REST0002", name: "raw", from: { hole: "raw" }, type: "string", semantic: "text" })],
    sampleLine: "anything goes",
    sampleExpect: { raw: "anything goes" },
  });

  const restIntSpec = textSpec({
    template: "tpl_01HOLEREST3",
    event: "test.hole.rest_int",
    segments: [{ lit: "val=" }, { hole: "v", class: "rest" }],
    fields: [field({ id: "fld_01REST0003", name: "v", from: { hole: "v" }, type: "int", semantic: "count" })],
    sampleLine: "val=42",
    sampleExpect: { v: 42 },
  });

  vectors.push(
    vec({
      id: "vec_hole_rest_basic_001",
      description: "rest hole captures multi-word tail to end of line",
      tags: ["hole:rest", "type:string"],
      spec: restSpec,
      input: textInput("note=hello world 123"),
      expected: match({ note: okStr("hello world 123") }),
    }),
    vec({
      id: "vec_hole_rest_empty_002",
      description: "rest hole matches empty string when preceding literal ends the line",
      tags: ["hole:rest", "boundary:empty"],
      spec: restSpec,
      input: textInput("note="),
      expected: match({ note: okStr("") }),
    }),
    vec({
      id: "vec_hole_rest_preserves_padding_003",
      description: "rest hole preserves leading and trailing whitespace",
      tags: ["hole:rest", "whitespace"],
      spec: restSpec,
      input: textInput("note=  padded \t "),
      expected: match({ note: okStr("  padded \t ") }),
    }),
    vec({
      id: "vec_hole_rest_punctuation_and_json_004",
      description: "rest hole consumes quotes, brackets, and JSON text verbatim",
      tags: ["hole:rest", "type:string"],
      spec: restSpec,
      input: textInput('note="quoted" {"a":[1,2]} ; |'),
      expected: match({ note: okStr('"quoted" {"a":[1,2]} ; |') }),
    }),
    vec({
      id: "vec_hole_rest_multiline_newlines_005",
      description: "rest hole consumes embedded LF and CRLF newlines in stack trace body",
      tags: ["hole:rest", "boundary:multiline"],
      spec: restSpec,
      input: textInput("note=Error: boom\n  at foo (a.ts:1)\r\n  at bar (b.ts:2)"),
      expected: match({ note: okStr("Error: boom\n  at foo (a.ts:1)\r\n  at bar (b.ts:2)") }),
    }),
    vec({
      id: "vec_hole_rest_unicode_006",
      description: "rest hole preserves U+00A0, U+3000, combining marks, and ZWJ emoji",
      tags: ["hole:rest", "unicode:nbsp", "unicode:ideographic_space", "unicode:combining", "unicode:emoji"],
      spec: restSpec,
      input: textInput("note=cafe\u0301\u00a0\u3000\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}"),
      expected: match({ note: okStr("cafe\u0301\u00a0\u3000\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}") }),
    }),
    vec({
      id: "vec_hole_rest_solo_empty_line_007",
      description: "solo rest hole matches empty line",
      tags: ["hole:rest", "boundary:empty"],
      spec: restSoloSpec,
      input: textInput(""),
      expected: match({ raw: okStr("") }),
    }),
    vec({
      id: "vec_hole_rest_int_valid_008",
      description: "rest hole bound to int field parses valid integer tail",
      tags: ["hole:rest", "type:int"],
      spec: restIntSpec,
      input: textInput("val=-99"),
      expected: match({ v: okInt("-99") }),
    }),
    vec({
      id: "vec_hole_rest_int_parse_error_009",
      description: "rest hole bound to int field matches line and produces parse_error on non-integer tail",
      tags: ["hole:rest", "parse_error"],
      spec: restIntSpec,
      input: textInput("val=not an int"),
      expected: match({ v: parseErr("cast_failed") }),
    }),
    vec({
      id: "vec_hole_rest_reject_prefix_mismatch_010",
      description: "rest hole fails to match when preceding literal does not match",
      tags: ["hole:rest", "no_match"],
      spec: restSpec,
      input: textInput("other=hello"),
      expected: noMatch(),
    })
  );

  // Quotes accept the existing escape repertoire, not arbitrary backslash
  // sequences. Invalid escape syntax prevents the entire record matching.
  vectors.push(
    vec({
      id: "vec_hole_quoted_double_escaped_apos",
      description: "double-quoted hole accepts an escaped apostrophe as well as a literal apostrophe",
      tags: ["hole:quoted", "boundary:strict_quoted_escape", "ambiguity:quoted_unquote"],
      spec: quotedSpec,
      input: textInput("msg=\"it\\'s fine\""),
      expected: match({ msg: okStr("it's fine") }),
    }),
    vec({
      id: "vec_hole_quoted_valid_json_escapes",
      description: "quoted hole preserves valid slash, backspace, form feed, and four-digit Unicode escapes",
      tags: ["hole:quoted", "boundary:strict_quoted_escape", "ambiguity:quoted_unquote"],
      spec: quotedSpec,
      input: textInput('msg="\\/\\b\\f\\u00e9\\u4E2D"'),
      expected: match({ msg: okStr("/\b\fé中") }),
    }),
    vec({
      id: "vec_hole_quoted_single_valid_mixed_escapes",
      description: "single-quoted hole accepts escaped double quote, apostrophe, and Unicode together",
      tags: ["hole:quoted", "boundary:strict_quoted_escape", "ambiguity:quoted_unquote"],
      spec: quotedSpec,
      input: textInput("msg='\\\"it\\'s\\u0021\\\"'"),
      expected: match({ msg: okStr("\"it's!\"") }),
    }),
    vec({
      id: "vec_hole_quoted_double_reject_unknown_escape",
      description: "balanced double-quoted hole rejects an unknown backslash escape",
      tags: ["hole:quoted", "boundary:strict_quoted_escape", "no_match"],
      spec: quotedSpec,
      input: textInput('msg="bad\\q"'),
      expected: noMatch(),
    }),
    vec({
      id: "vec_hole_quoted_single_reject_unknown_escape",
      description: "balanced single-quoted hole rejects an unknown backslash escape",
      tags: ["hole:quoted", "boundary:strict_quoted_escape", "no_match"],
      spec: quotedSpec,
      input: textInput("msg='bad\\q'"),
      expected: noMatch(),
    }),
    vec({
      id: "vec_hole_quoted_double_reject_nonhex_unicode",
      description: "quoted hole rejects a Unicode escape containing a nonhex character",
      tags: ["hole:quoted", "boundary:strict_quoted_escape", "no_match"],
      spec: quotedSpec,
      input: textInput('msg="bad\\u12G4"'),
      expected: noMatch(),
    }),
    vec({
      id: "vec_hole_quoted_single_reject_short_unicode",
      description: "quoted hole rejects a Unicode escape with fewer than four hex digits",
      tags: ["hole:quoted", "boundary:strict_quoted_escape", "no_match"],
      spec: quotedSpec,
      input: textInput("msg='bad\\u123'"),
      expected: noMatch(),
    }),
    vec({
      id: "vec_hole_quoted_reject_unknown_escape_before_literal",
      description: "invalid quoted escape prevents matching even with a valid following literal and int hole",
      tags: ["hole:quoted", "boundary:strict_quoted_escape", "no_match"],
      spec: quotedNextLitSpec,
      input: textInput('msg="bad\\q" paid 42'),
      expected: noMatch(),
    })
  );

  // Test escaped UTF-16 code units, rather than placing invalid Unicode
  // scalars in the JSON transport envelope itself. Both quote styles must
  // reject raw C0 controls and preserve their escaped counterparts.
  for (const [style, quote] of [["double", '"'], ["single", "'"]]) {
    for (const [label, body, decoded] of [
      ["valid_pairs", "\\uD83d\\uDE00\\uD800\\udc00\\uDBFF\\uDFFF", "😀\u{10000}\u{10FFFF}"],
      ["escaped_controls_and_apos", "\\u0000\\n\\r\\t\\b\\f\\u001f\\'", "\u0000\n\r\t\b\f\u001f'"],
      ["raw_unicode", "😀é", "😀é"],
      ["lone_high", "\\uD800", null],
      ["lone_low", "\\uDFFF", null],
      ["reversed_pair", "\\uDC00\\uD800", null],
      ["high_then_high", "\\uD800\\uDBFF", null],
      ["high_then_bmp", "\\uD800\\u0041", null],
      ["separated_pair", "\\uD800x\\uDC00", null],
      ["malformed_low", "\\uD800\\uDC0G", null],
      ["raw_lf", "a\nb", null],
      ["raw_tab", "a\tb", null],
      ["raw_nul", "a\u0000b", null],
      ["raw_other_control", "a\u001fb", null],
    ]) {
      vectors.push(vec({
        id: `vec_hole_quoted_${style}_unicode_${label}`,
        description: `${style}-quoted hole: ${label.replaceAll("_", " ")}`,
        tags: ["hole:quoted", "boundary:strict_quoted_escape", "boundary:quoted_unicode",
          decoded === null ? "no_match" : "ambiguity:quoted_unquote"],
        spec: quotedSpec,
        input: textInput(`msg=${quote}${body}${quote}`),
        expected: decoded === null ? noMatch() : match({ msg: okStr(decoded) }),
      }));
    }
  }
  vectors.push(vec({
    id: "vec_hole_quoted_reject_lone_high_before_literal",
    description: "unpaired escaped high surrogate prevents matching before a valid literal and int hole",
    tags: ["hole:quoted", "boundary:strict_quoted_escape", "boundary:quoted_unicode", "no_match"],
    spec: quotedNextLitSpec,
    input: textInput('msg="\\uD800" paid 42'),
    expected: noMatch(),
  }));

  return {
    suite: "03-holes-quoted-json-until-rest",
    description: "Golden conformance vectors covering quoted, json (with SQL refusal tags), until (before all literal kinds), and rest hole classes.",
    vectors,
  };
}
