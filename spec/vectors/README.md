# Bind Parser Conformance Golden Vectors (`spec/vectors/`)

Self-contained, deterministic golden conformance vectors for Bind's four parser runtimes (Mesh loader runtime, TypeScript `runtime-ts`, ClickHouse SQL compiler, and Swift runtime).

## Layout

| File | Purpose |
| --- | --- |
| [`vector.schema.json`](./vector.schema.json) | Draft 2020-12 JSON Schema validating every golden vector suite and transitively validating every embedded `ParserSpec` against `https://schemas.bind.dev/v1/parser-spec.schema.json`. |
| [`manifest.json`](./manifest.json) | Suite index, vector counts (total, SQL-supported, SQL-refused), default deterministic execution context (`hmac_keys`, `reference_ts_ms`), and SHA-256 checksums for every suite file. |
| [`suites/01-holes-word-int-float.json`](./suites/01-holes-word-int-float.json) | `word` (explicit and omitted default), `int` (int64 bounds, signs, overflow), and `float` (scientific notation, IEEE-754 hex, overflow, NaN/Inf rejection), plus overlapping-literal boundary cases. |
| [`suites/02-holes-uuid-hex-ip-time.json`](./suites/02-holes-uuid-hex-ip-time.json) | `uuid`, `hex`, `ip` (IPv4 & IPv6), and `time` (ISO 8601, Apache, syslog) hole lexers, including overlapping-literal boundary cases and offset-less timestamp rejection. |
| [`suites/03-holes-quoted-json-until-rest.json`](./suites/03-holes-quoted-json-until-rest.json) | `quoted` (single/double, escapes, next-literal inside), `json` (all SQL-refused), `until` (single-char, multi-char, regex metacharacters, Unicode, empty, leftmost), and `rest` (empty, multiline, Unicode). |
| [`suites/04-transforms-core.json`](./suites/04-transforms-core.json) | `cast` (all 5 targets), `scale` (single-op IEEE-754 double bit patterns), `unit` (all 7 time units and all 9 byte units), `parse_time` (all 10 formats including exact decimal `unix_s`), `lower` (locale-independent UTF-8), and `enum_map`. |
| [`suites/05-transforms-privacy-and-redaction.json`](./suites/05-transforms-privacy-and-redaction.json) | `hash`, `mask` (`token` and `ip_prefix` IPv4 `/24` & IPv6 `/48`), `drop`, pre-scrubbed redaction tokens (`<card>`, `<secret:jwt>`, `<email:9f2c41d07a3b55e1>`) across all 11 hole classes and all 7 field types, neutral unknown angle-bracket strings (`<nil>`, `<b>bold`), and explicit `pii` metadata placement. |
| [`suites/06-matchers-object-and-args.json`](./suites/06-matchers-object-and-args.json) | `object` matcher (pure, nested paths, optional/missing paths, `message` sub-pattern, SQL-refused `message` `json` holes, SQL-supported `from.path` `json` fields) and `args` matcher (empty strings, arity/strings mismatches, typed args, nulls, transforms, redaction tokens). |
| [`suites/07-boundaries-unicode-adjacent-large.json`](./suites/07-boundaries-unicode-adjacent-large.json) | Canonical `order.paid` example, zero-field static text, regex metacharacter literals, adjacent holes (including non-backtracking overlap cases), UTF-8 non-ASCII cases (`U+00A0`, `U+3000`, combining marks, emoji, ZWJ clusters), exact 65,536-byte (64 KiB) records, and multi-field isolation. |
| [`suites/08-structured-int64.json`](./suites/08-structured-int64.json) | Exact numeric JSON source conversion for structured implicit Int64 and leading `cast(int)` fields, integer test expectations, last-wins duplicate object members, and binary64 conversion boundaries. |
| [`suites/09-json-scalar-consumers.json`](./suites/09-json-scalar-consumers.json) | Exact numeric bool conversion, scalar-only JSON hash dispatch, canonical finite binary64 hash preimages, and tag identity across repeated casts/hash, non-string finalization and drop. |
| [`suites/10-float-text-and-json-spelling.json`](./suites/10-float-text-and-json-spelling.json) | Exact shortest-decimal midpoint witnesses, adjacent binary64 values, signed/subnormal controls, wire numeric spelling, explicit Int64 hash and reduced binary64 unit conversion. |

## Canonical Result Encoding

Every vector's `expected` result is either:
- `{ "matched": false }`, or
- `{ "matched": true, "fields": { "<field_name>": <FieldResult> } }` containing exactly one entry per declared field in `spec.fields`.

`<FieldResult>` uses five discriminated `status` variants:

| `status` | Shape | Semantics |
| --- | --- | --- |
| `ok` | `{ "status": "ok", "type": "<FieldType>", "value": <canonical> }` | Typed value extracted and transformed cleanly. |
| `redacted` | `{ "status": "redacted", "token": "<kind[:tag]>" }` | No value stored; masked by a known redaction token, a pseudonym token in a non-`string` field, or `mask(mode: "token")`. |
| `dropped` | `{ "status": "dropped" }` | Discarded by `{ "op": "drop" }`. |
| `missing` | `{ "status": "missing" }` | Absent optional object key path or `null` value in `object` / `args` input (transforms short-circuit). |
| `parse_error` | `{ "status": "parse_error", "code": "<reason>" }` | Record matched the template, but parsing/casting/transforming this field failed (`int_overflow`, `float_overflow`, `cast_failed`, `invalid_time`, `unmapped_enum`, `invalid_ip`, `type_mismatch`, `invalid_json`). Comparers enforce `status === "parse_error"`; `code` is diagnostic. |

Canonical value encoding for `status: "ok"`:
- **`string` / `enum`**: exact UTF-8 bytes (no Unicode NFC/NFD normalization).
- **`int`**: signed 64-bit integer encoded as a canonical base-10 decimal string (`"-9223372036854775808"` .. `"9223372036854775807"`).
- **`float`**: finite IEEE 754 binary64 big-endian bit pattern as 16 lowercase hex characters (e.g. `1999 / 100` = `"4033fd70a3d70a3d"`, distinct from `1999 * 0.01` = `"4033fd70a3d70a3e"`).
- **`bool`**: JSON boolean (`true` or `false`).
- **`timestamp`**: integer milliseconds since Unix epoch (`1970-01-01T00:00:00.000Z`), matching `events.ts` (`DateTime64(3)`).
- **`json`**: parsed JSON value compared structurally.

## Object Input & Numeric Cast Semantics

- An object vector's `input: { "kind": "object", "object": { ... } }` is a transport envelope, not the record body. Match required paths and extract fields relative to `input.object` exactly once, just as embedded `spec.tests[].object` is the body. Top-level body keys named `kind` or `object` are ordinary keys, even if the whole body resembles a text, args, or object envelope. The outer discriminator cannot satisfy a missing required body key, and nested objects cannot be implicitly unwrapped. See the `boundary:object_envelope` vectors in suite 06.
- An explicit `cast` to `int` of a numeric value requires an integral value in signed Int64 range. A fractional number is a field-level `parse_error`, not a truncated integer or a record non-match. This applies to object paths, args, and intermediate numeric values from preceding transforms. Suite 04's `boundary:integral_cast` cases include both signs of fractional inputs and integral controls; this rule does not change the grammar of a direct string-to-int cast.
- For structured **numeric JSON source tokens** bound by `from.path` or `from.arg`, a field with type `int` and no transforms (including an empty transform list), or a field whose **first transform** is `cast(int)`, checks the original decimal token for exact mathematical integrality and signed Int64 range before any binary64 conversion. This covers integers, decimals with an integral value and signed/padded exponents (e.g. `9223372036854775807.0` and `9.223372036854775807e18` both represent Int64 max). Nonintegral tokens, including nonzero values that would underflow to binary64 zero, yield `type_mismatch` for implicit int and `cast_failed` for leading cast; integral out-of-range tokens yield `int_overflow`. Exact integer zero has no sign. For a leading `cast(int)`, the exact value enters the normal transform pipeline even when the final field is not `int`. Structured strings retain their existing strict cast grammar.
- A direct float field or a leading `cast(float)` instead observes the binary64 value (including negative zero); any later int conversion operates on that represented value. This also holds after an explicit binary64 transform such as `scale` with a safe identity factor, including when applied after an exact leading `cast(int)`. There is no recovery of the original integer after conversion to binary64. A caller supplying an already-decoded number without its source token likewise cannot recover lost precision.
- Suite 08's `boundary:structured_int64` and `boundary:int64_binary64_conversion` cases emit actual unquoted JSON number tokens rather than rounded JS numbers. The reference indexes numeric member/array-element lexemes separately from ordinary decoded values when reading suite files, using the last occurrence of duplicate decoded object keys. It also compares numeric `spec.tests[].expect` values for declared `int` fields exactly, while canonical vector results continue to encode Int64 as decimal strings. Typed Int64 checks remain distinct from JSON value representation. The unpublished T2.1.6 candidate adds ten `boundary:structured_json_number` vectors covering five retained args disagreement forms and their corresponding object-path cases at the JS safe-integer edge and signed Int64 limits, including decimal-form integral tokens and one past Int64. Six subsequent chain controls cover representable and non-round-trippable integers and a fractional value that rounds to one, for both structured bindings: `cast(json) → cast(string)` retains the numeric text, while `cast(float)` consumes binary64. The reference compares JSON numeric tokens as exact decimal values rather than rounded doubles. This does not choose the full cross-runtime JSON domain, scale operand range, or timestamp domain.
- Explicit `cast(float)` rejects boolean input with a field-level `parse_error`, while explicit `cast(int)` retains the boolean conversion (`true` → 1, `false` → 0). Suite 04 pairs these results for both args and object paths (`boundary:bool_numeric_cast`).
- The signed decimal/exponent grammar for a complete float lexeme is `[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?`. At least one mantissa digit is required; the whole part may be omitted (e.g. `.5`, `-.5`, `+.5E+2`). A decimal point must be followed by at least one digit, and an exponent marker by an optional sign and at least one digit. Float scanning, `cast(float)`, `scale` and `unit` numeric-string conversion and final float conversion from captured text use this grammar. For conversions the entire string must conform: nonnumeric, empty, space-padded, hexadecimal, bare-dot, incomplete-exponent and trailing-decimal strings produce field-level `parse_error`.
- `cast(float)`, `scale` and `unit` accept a structured string in an args or object field when it conforms to this grammar, but an implicit numeric field on a structured string without a transform yields `parse_error: "type_mismatch"`. In contrast, malformed text captured by a nonnumeric hole and bound directly to a float field without transforms yields `parse_error: "cast_failed"` (as does a failed explicit `cast(float)`); a malformed float **hole lexeme** itself does not match the record. Suite 04's `boundary:strict_numeric_scale` and `boundary:float_text_diagnostic` cases distinguish these paths and pair multiply and divide with implicit-float controls. Its 24 `boundary:strict_numeric_unit` controls exercise identity, multiplication, division, reduced cross-base ratios and integer finalization for args and object paths, with numeric, malformed and nonnumeric controls. The staged TypeScript unit transform now accepts these strings using its existing strict float conversion; no implicit coercion or unrelated arithmetic path was changed.
- Exact decimal `parse_time(format: "unix_s")` uses the same complete decimal grammar, truncating sub-millisecond values toward zero without binary64 rounding. The `vec_tr_parse_time_unix_s_leading_dot_*` vectors include acceptance of leading-dot seconds (e.g. `.5` → 500 ms), an exact negative sub-millisecond truncation control, and malformed lexeme rejection. The staged TypeScript `parseExactDecimalSecondsToMs`, Mesh `decimal_integer` truncation path, and SQL `bps_unix_decimal` now accept leading-dot seconds without altering their exact arithmetic. The dependency-free TypeScript source-run vector checks pass; compiled Mesh and ClickHouse conformance checks remain to be run. No change to the timestamp result domain is implied.

### JSON scalar consumer boundaries

- Once a value is tagged as JSON by `cast(json)`, an implicit bool field (or explicit bool cast) accepts numeric zero and one only when the number is exactly zero or one. A JSON boolean, string, array, object or null does not enter this numeric conversion. Direct structured booleans retain their ordinary typed-bool semantics; direct numeric values still require an explicit bool cast. A leading `cast(bool)` on a structured fixture uses the original numeric token, when available, instead of accepting a fraction that rounded to zero or one. A subsequent explicit binary64 conversion consumes the represented number, not the original token.
- Hash accepts JSON-tagged booleans as `true`/`false` and JSON-tagged numbers as canonical finite binary64 text (for example `4.2e1` hashes `42`, `-0.0` hashes `0`, and `1e21` hashes `1e+21`). JSON-tagged strings, arrays, objects and null fail with `type_mismatch`; hash does not implicitly unquote or serialize them. A direct JSON number fixture uses the same finite binary64 hash convention, while ordinary typed text and an explicit Int64 cast keep their own preimages. Explicit `cast(string)` remains a separate operation. A valid JSON token overflowing binary64 fails the numeric hash lane with `type_mismatch`, without changing direct JS-number invalid-input handling.
- Suite 09 uses authored hash preimages and independent HMAC expectations, and pins exact bool failures even where hash's binary64 representation rounds to zero or one. It includes repeated JSON casts, tag-preserving string transforms and repeated hash, non-string redaction, terminal drop and missing-value controls. Neither the previous eight suite files nor their expectations are changed.

### Binary64 text and exact JSON source spelling

- Numeric hash preimages and explicit float-to-string casts use the incumbent binary64 shortest-decimal convention: the nearest shortest decimal, ties away from zero, fixed notation for powers -6 through 20, signed scientific notation otherwise, and zero spelled `0`. For binary64 bits `430c6bf526340002` (exact value `1000000000000000.25`), the spelling is `1000000000000000.3`, not JavaScript's even-tie `1000000000000000.2`. Negative values select the corresponding negative spelling. The runtime and reference each test an exact dyadic/decimal midpoint before incrementing a lower-even shortest coefficient; no approximate distance or tolerance is used.
- Source numeric spelling is retained separately from exact decimal comparison and binary64 conversion. Explicit JSON-to-string casts preserve numeric tokens such as `1.00`, `-0.0`, `4.2e1`, `1e-6`, and `1e21`, including within nested JSON values. Direct numeric fixture string casts also retain the original token. Canonical vector JSON output and exact JSON equality are unchanged. The public parsed-number API still returns native numbers or BigInts where exact; already-decoded programmatic numbers cannot recover discarded source spelling.
- The numeric `ExactJsonNumber` wrapper hashes the same finite binary64 representation as a direct numeric fixture. A typed string continues to hash its literal bytes; explicit Int64 and typed BigInt hash their exact integer decimal. JSON-tagged numbers take the binary64 hash lane even when their internal exact representation is a BigInt. Explicit string casts serialize their source spelling, not the float hash preimage.
- The reduced `unit` ratio is evaluated on binary64 regardless of the final field type. After an exact Int64 cast of `9007199254740993`, multiplying seconds by 1000 observes the represented binary64 integer and yields `9007199254740992000`, not an exact BigInt product. This is the existing reduced arithmetic contract, not a new factor or timestamp domain.
- Suite 10 appends independently authored preimages, exact source spelling and bit patterns for midpoint, adjacent, signed, notation and subnormal cases, plus typed-int and unit controls. Earlier vectors remain unchanged.


### Open cross-runtime domain decisions (P2 follow-up)

Sections 5 and 17 of the Bind plan require one binary64 operation for `scale` with a nonzero integer operand and exact integer-millisecond timestamp comparison, but do not define a common maximum operand or timestamp range. The following are **proposals, not new validation rules**:

| Domain | Existing mismatch | Proposed resolution |
| --- | --- | --- |
| `scale.mul` / `scale.div` | `schemas/common.schema.json` permits nonzero JSON integers without a range limit; the reference in `scripts/validate-vectors.mjs` applies JS double arithmetic without a factor range check. TypeScript's `transforms.ts` rejects factors outside `Number.isSafeInteger`; Mesh's `parser_runtime/transform.mpl` decodes an exact Int64 then converts to double, and the SQL compiler's `scale_expr` checks an Int64 and reads the factor as a double. For example, `9007199254740992` (2^53) is exactly representable but unsafe as a JSON number in the general case; TS rejects it, while reference, Mesh and SQL accept it. The JSON literals `9007199254740992` and `9007199254740993` also collapse to the same JS number. | Agree on the portable nonzero safe-integer subset `[-9007199254740991, 9007199254740991]` for v1 operands, rejecting out-of-range **specs** consistently at compile/publish/validation boundaries. This preserves the TS number API and prevents loss of operand identity before rounding for the one IEEE-754 operation. It would narrow the currently accepted schema/Mesh/SQL domain: approve the contract and assess existing specs first. Alternatively, retaining all Int64 factors requires lossless lexeme decoding and a TS representation that can carry them. |
| Timestamp result range | The reference's `parseUnixDecimalToMs`, `parseUnixIntDivToMs`, and timestamp finalization require JS safe integer milliseconds; the TS `time.ts` parser and Mesh `parser_runtime/transform.mpl` produce Int64 milliseconds, as does the SQL `time_sql.mpl` path. TS's `canonical.ts` already serializes unsafe integer millisecond results exactly using BigInt. For `parse_time(unix_ms)` of the text `"9007199254740993"`, the reference rejects it, but the Int64 runtime paths retain `9007199254740993`. Plain `JSON.parse` cannot preserve that result. | Preserve signed Int64 millisecond precision at the parser/conformance boundary, matching the existing runtime paths and integer JSON wire shape, by adding lossless timestamp lexeme parsing and exact comparison/serialization to the reference and consumers (including embedded `spec.tests[].expect`). Confirm this domain and distinguish it explicitly from the supported `DateTime64(3)` storage range before adopting it; the loader must handle out-of-storage-range values without lossy conversion. If the desired domain is instead the actual persisted time range, agree on that range and enforce it uniformly. |

Related timestamp coercion follow-up: the reference's final timestamp conversion requires an explicit timestamp-producing transform, while TS, Mesh and SQL also support direct integral numeric timestamp fields (e.g. an object path containing epoch milliseconds). Decide whether to permit that direct form and align the reference and runtimes in the same contract change.

The TypeScript runtime uses its existing integral timestamp conversion after
`cast(json)` when the tagged value is numeric; an exact fraction still fails
with `type_mismatch` and an integer overflow with `int_overflow`. Explicit Unix
time parsing continues to use `invalid_time`. This is tested in the runtime
for ordinary in-domain epochs, not by changing the independent reference's
implicit-timestamp rule or selecting a new result/storage domain. No shared
golden vector chooses an implicit JSON numeric timestamp result here.

Other source-kind re-entry gaps need separate cross-runtime agreement:

- Generated JSON decimal spelling after a typed float is converted back to JSON is distinct from an original JSON source token. The representation of a newly generated JSON number, including its later explicit string conversion or timestamp re-entry, still needs cross-runtime agreement. The source-spelling and binary64 hash/float-string fixes do not choose that policy.
- Finalization after an explicit Int64 or binary64 transform is distinct
  from finalization of a JSON-tagged number. The runtimes differ on final
  bool from typed int/float and final timestamp from float; timestamp
  result re-entry to int, float, JSON, arithmetic and another Unix
  conversion also differs. Typed string re-entry after transforms and
  enum-map result identity (including cast(json) and fallback behavior
  on nontext) still require separate agreement. No broad cast lattice or
  enum policy is chosen by the scalar consumer change.

The shared boundary cases added here exercise only the existing common semantics: scale at both signed safe-integer endpoints (exact binary64 results), and `unix_ns` at positive Int64 maximum and one-past-Int64 on either side (reject overflow before dividing). No vectors yet choose a winner for unsafe scale operands or unsafe timestamp results, and neither schema has been tightened. The follow-up should test the endpoints, one-past endpoints, precision-colliding JSON literals, and storage-range behavior across all applicable runtimes before changing validation or encoding.

## Text Scanner & Hole Boundary Semantics

Text matching (`match.kind: "text"` and `object` `match.message`) runs linearly from start to end of the UTF-8 byte string with **no backtracking** and full-line anchoring (the final segment must end at the exact end of the input):

- **Literals (`lit`)**: matched as exact UTF-8 byte sequences. Regex metacharacters are matched literally.
- **ASCII whitespace**: only `0x20` (space), `0x09` (`\t`), `0x0A` (`\n`), and `0x0D` (`\r`) count as whitespace. Non-ASCII spaces such as `U+00A0` (NO-BREAK SPACE) and `U+3000` (IDEOGRAPHIC SPACE) are ordinary non-whitespace bytes.
- **Variable-width scalar classes (`word`, `int`, `float`, `hex`, `ip`)**:
  - When **immediately followed by a literal segment**, the hole's scan window is bounded at the **leftmost occurrence** of that following literal starting at the current cursor. The hole must match a non-empty valid lexeme inside that window and consume all bytes up to the following literal. There is **no backtracking** to a later occurrence of the literal:
    - Example (`word` + `",id="`): `"tok=ord_8f2a,id=42"` captures `"ord_8f2a"`, while `"tok=a,id=b,id=42"` stops at the first `",id="` and fails to match the trailing `int`.
    - Example (`int` + `"0"`): `"n=120"` captures `12`, while `"n=1020"` stops at the first `"0"` and fails to match.
    - Example (`hex` + `"f"`): `"h=deadbeef"` captures `"deadbee"`, while `"h=afbf"` stops at the first `"f"` and fails to match.
    - Example (`float` + `"e1"` / `".0"`): `"v=1.5e1"` captures `1.5`, `"v=42.0"` captures `42`, while `"v=4.0.0"` stops at the first `".0"` and fails to match.
    - Example (`ip` + `":8080"` / `".1"`): `"addr=2001:db8::1:8080"` captures `"2001:db8::1"` and `"addr=10.20.30.40.1"` captures `"10.20.30.40"`, while `"addr=2001:8080::1:8080"` and `"addr=10.1.2.3.1"` fail without backtracking.
  - When **not followed by a literal** (end of line or directly followed by another hole), the lexer scans maximally according to its own class grammar with **no backtracking** across adjacent holes:
    - Example (`int` + `word`): `"t=212ms"` splits into `212` and `"ms"`, while `"t=212345"` consumes all digits in `int` leaving nothing for `word` (`matched: false`).
    - Example (`float` + `word`): `"sz=1.5ex"` splits into `1.5` and `"ex"` (since `ex` is not a valid exponent), while `"sz=1.5e2"` consumes `1.5e2` in `float` leaving nothing for `word` (`matched: false`).
  - Float holes accept leading-dot mantissas with the same optional sign and exponent as integer-part mantissas (e.g. `-.5e2`). A decimal point must be followed by at least one digit to be part of a float lexeme. For example, a terminal float hole rejects `1.` and `1.e2`; a float bounded by a following literal rejects a scan window ending in a bare decimal point. In an adjacent `float` + `word` pattern, `sz=1.GB` still matches with float `1` and word `".GB"`. The point is not consumed by the float, and the next hole must accept the remaining input. Suites 01 and 07 pin these cases under `boundary:trailing_decimal`.
- **Self-delimited & fixed-syntax classes (`uuid`, `time`, `quoted`, `json`)**:
  - Lex strictly by their own grammar and are **not** truncated by a following literal:
    - `uuid`: fixed 36-character `8-4-4-4-12` hex format (so `uuid` followed by `"f"` matches `"550e8400-e29b-41d4-a716-446655440000f"`).
    - `time`: matches a complete ISO 8601/RFC 3339 timestamp with explicit offset (`Z`, `±HH:MM`, or compact `±HHMM`), Apache access-log timestamp (`DD/Mon/YYYY:HH:MM:SS ±HHMM`), or RFC 3164 syslog timestamp (`Mon DD HH:MM:SS`). A following literal such as `"Z"`, `":ok"`, or `"00"` is matched immediately after the full timestamp lexeme.
    - `quoted`: balanced single- or double-quoted string with backslash escapes (`\\`, `\"`, `\'`, `\/`, `\n`, `\r`, `\t`, `\b`, `\f`, `\uXXXX` with four hex digits), stripping outer quotes and unescaping. Unknown backslash escapes, malformed Unicode escape syntax, and literal unescaped control characters U+0000–U+001F are non-matches. An escaped high surrogate (`\uD800`–`\uDBFF`) must be immediately followed by an escaped low surrogate (`\uDC00`–`\uDFFF`); lone, reversed, separated or malformed pairs are non-matches. Valid pairs decode to their Unicode scalar (e.g. `\uD83D\uDE00` → 😀), and escaped controls, including `\u0000` and `\n`, and escaped apostrophes remain valid in both quote styles. An occurrence of the following literal inside quotes does not terminate the hole.
    - `json`: balanced JSON object (`{...}`) or array (`[...]`) parsed as valid JSON. An occurrence of the following literal inside JSON strings does not terminate the hole.
- **`until` and `rest`**:
  - `until`: requires an immediately following literal segment; captures everything up to the leftmost occurrence of that literal (may be empty).
  - `rest`: must be the final segment; captures all remaining bytes to the end of the line (may be empty).

## Known Redaction Tokens & Neutral Angle-Bracket Text

Pre-scrubbed replacement tokens emitted by upstream edge/ingest redaction take the form `<kind>` or `<kind:tag>`, where `kind` belongs to the closed redaction kind catalog:

`secret`, `private_key`, `jwt`, `auth_header`, `vendor_token`, `kv_secret`, `url_credentials`, `high_entropy`, `card`, `us_ssn`, `email`, `phone`, `ip`, `long_digits`, `name`, `address`, `free_text`, `pseudonymous_id`, `hash`, `redacted`.

- **Final pseudonym token**: `<kind:16-lowercase-hex>` (final hosted keyed HMAC tag).
- **Unexpected inner edge token**: `<[a-z][a-z0-9_]*:~[0-9a-f]{64}>` (inner edge HMAC tag emitted in SDK edge mode before gateway outer-HMAC upgrade across all schema-valid `hash.kind` labels, including custom labels such as `user` in addition to the closed redaction catalog). In hosted conformance evaluation, well-formed inner edge tokens are classified across the whole input **without altering normal literal boundaries**:
  - For `text` and `object.message` inputs, find all disjoint well-formed `<[a-z][a-z0-9_]*:~[0-9a-f]{64}>` byte spans in the full text line; any non-empty hole capture whose source span overlaps any such span (for example when `until` stops at the token-closing `>`, when a token is split across `until` `:` or `word` `:` and `rest`, when a leading literal consumes `<`, or when an inner tag is embedded in `rest`), as well as any `quoted` capture whose decoded value contains a well-formed inner edge token, any `json` hole whose raw JSON string literals or parsed value contain a well-formed inner edge token (including duplicate object members dropped by `JSON.parse`), and any `cast(json)` string or value whose raw JSON string literals or parsed value contain a well-formed inner edge token, short-circuits transforms and fails closed as `{ "status": "redacted", "token": "<redacted>" }`. Unaffected sibling holes and normal literal boundaries remain unchanged.
  - For structured `object` paths and `args` values, any string or nested JSON value containing a well-formed inner edge token (inspected iteratively without unbounded call-stack recursion) short-circuits transforms and fails closed as `{ "status": "redacted", "token": "<redacted>" }`.
  - Incoming final pseudonyms (`<known_kind:16-lowercase-hex>`) and normal mask markers (`<known_kind>`, `<known_kind:descriptor>`) remain strictly limited to the closed redaction catalog above, so non-inner unknown angle forms such as `<nil>`, `<b>bold`, `<user>`, or `<user:9f2c41d07a3b55e1>` stay ordinary literal text.
  - Hosted conformance therefore never exposes plaintext or the 64-hex inner digest in `value` or `token`/detail, while separate explicit SDK edge-mode implementations remain free to emit and handle inner edge tokens in edge-only flows.
- **Mask marker token**: `<kind>` or `<kind:descriptor>` for any known kind whose tag is neither a 16-hex final pseudonym nor a `~64-hex` inner edge tag (e.g. `<card>`, `<secret:jwt>`, `<name>`).
- **Unknown angle-bracket text**: strings whose angle-bracket name is NOT in the known kind catalog (such as `<nil>` or `<b>bold`) are **ordinary literal text**, never redaction tokens. A `word` hole captures `<nil>` and `<b>bold` verbatim as `status: "ok", type: "string"`; typed holes such as `int` reject `<nil>` (`matched: false`).
- **Word-boundary and overlapping-literal rule for recognized tokens**: in a `word` hole, a leading recognized token (closed-catalog token or schema-valid inner edge token) is taken intact when an immediately following literal is present **only if that literal immediately follows the full token** (e.g. `v=<email:9f2c41d07a3b55e1>:200`, `v=<secret:jwt>:200`, `user=<user:~64-hex>:ok`); when no literal immediately follows, it is taken intact only if bounded by ASCII whitespace or end of line. Otherwise the hole falls through to ordinary literal-bounded word scanning so valid `word` + literal + `rest` splits (such as `user=<user:~64-hex>` on `user={u:word}:{r:rest}`) are preserved and overlapping spans fail closed as `<redacted>`.
- **Quoted capture token classification**: after a `quoted` hole strips its outer quotes and unescapes backslash sequences, the unescaped value is classified with the exact same recognized incoming token rules as `until`, `rest`, `object` paths, and `args` (e.g. `user="<card>"` redacts as `<card>`, `user="<email:9f2c41d07a3b55e1>"` preserves the final pseudonym on `string` fields and redacts on non-`string` fields, `user="<email:~64-hex>"` redacts as `<redacted>`, and `user="<nil>"` stays an ordinary string).
- **Field & transform behavior for pre-scrubbed tokens vs newly generated tags**:
  - Any hole class matches a recognized incoming redaction token (closed-catalog final/mask token or schema-valid inner edge token) occupying that hole (for `rest`, only when the token spans the entire remaining line).
  - Unexpected inner edge tokens (`<kind:~64-lowercase-hex>`) always short-circuit transforms and yield `{ "status": "redacted", "token": "<redacted>" }` in hosted conformance.
  - Mask tokens always short-circuit transforms and yield `{ "status": "redacted", "token": "<...>" }`.
  - Incoming final pseudonym tokens (`<kind:16-lowercase-hex>`) short-circuit transforms and yield `{ "status": "ok", "type": "string", "value": "<kind:tag>" }` on `string` fields (preserved unchanged without double-hashing, masking, or dropping) and `{ "status": "redacted", "token": "<kind:tag>" }` on non-`string` fields.
  - A tag newly generated by a `hash` transform within the current pipeline (including custom `kind` labels outside the incoming redaction catalog) carries its generated-tag identity through identity-preserving string transforms (`cast` to `string`, `lower`), skips double-hashing on a subsequent `hash` transform, finalizes as `{ "status": "redacted", "token": "<kind:tag>" }` when the declared field type is not `string`, and still allows later explicit `drop` or `mask` transforms to apply. `hash` string-coercion supports scalar values (`string`, `int`, finite `float`, `bool`, `timestamp`) and rejects structured JSON objects/arrays and JSON `null` with `parse_error` (`type_mismatch`).

## SQL Compiler Refusal Contract

Every vector carries an explicit `sql` contract object and matching tags:
- **Supported** (all `text` specs without a `json` hole, all `object` specs whose optional `message` sub-pattern has no `json` hole, and all `args` specs — including `type: "json"` fields read via `from.path` or `from.arg`):
  ```json
  "sql": { "supported": true }
  ```
- **Refused** (any `text` spec or `object` `message` sub-pattern containing a `class: "json"` hole, because balanced JSON text scanning is not supported by the ClickHouse SQL compiler):
  ```json
  "sql": {
    "supported": false,
    "refusal_code": "unsupported_json_hole",
    "reason": "Specs containing a text json hole are refused by the ClickHouse SQL compiler because balanced JSON text scanning is not supported in SQL compilation."
  }
  ```
  Refused vectors also carry both `"sql:refuse"` and `"sql:refuse:json_hole"` in `tags`.

## Deterministic Execution Context

Each suite (and optionally individual vectors) provides a deterministic `context`:
- `hmac_keys`: `{ "edge": "bind-conformance-edge-key-v1", "server": "bind-conformance-server-key-v1" }` for keyed nested `HMAC-SHA256` in `hash` transforms.
- `reference_ts_ms`: `1795701600000` (`2026-11-26T14:00:00.000Z`) for resolving yearless RFC 3164 `syslog` timestamps in `parse_time`.

## Verification

```bash
npm --prefix spec run validate:vectors
npm --prefix spec run check:vectors
npm --prefix spec test
```

Regenerating vectors (`npm --prefix spec run build:vectors`), checking determinism (`--check`), and validating (`validate:vectors`) all fail if any extra unlisted file is present in `spec/vectors/suites/`.

## Pinned Semantics & Tagged Ambiguities

Vectors whose semantics resolve a subtle or potentially ambiguous edge of the contract carry an `ambiguity:*` tag so runtime authors and reviewers can track them directly:

- `ambiguity:scanner_hole_boundary`: variable-width scalar holes (`word`, `int`, `float`, `hex`, `ip`) bound at the leftmost occurrence of an immediately following literal and never backtrack; adjacent holes scan maximally without backtracking; self-delimited/fixed-syntax holes (`uuid`, `time`, `quoted`, `json`) lex strictly by their own grammar.
- `ambiguity:prescrubbed_token_transforms`: a field that already holds a pre-scrubbed pseudonym token (`<email:9f2c41d07a3b55e1>`) short-circuits all declared transforms on `string` fields (including `hash`, `mask`, `lower`, and `drop`) and is stored unchanged. Note that this favors preserving already-tokenized values over re-applying a `drop` transform; callers that want a field dropped unconditionally even after upstream tokenization must enforce that at ingestion policy level.
- `ambiguity:pii_default_transform_placement`: pure `ParserSpec` runtimes execute only the transforms explicitly listed in `field.transforms` (reading `field.pii` only as the fallback `kind` for `{ "op": "hash" }`). Setting `pii: "email"` without `transforms` leaves the field value raw rather than silently injecting a hidden runtime default, because default redaction policies are materialized into explicit `field.transforms` upstream so per-project overrides remain representable in the declarative spec.
- `ambiguity:offsetless_time`: ISO 8601 timestamps without an explicit timezone suffix (`Z` or `±HH:MM`, e.g. `2026-11-26T14:00:00`) are rejected by both the `time` hole (`matched: false`) and `parse_time` (`parse_error: "invalid_time"`). Requiring an explicit offset avoids host-local timezone drift across runtimes.
- `ambiguity:quoted_token_classification`: a `quoted` hole classifies its unescaped string content using the exact recognized incoming token rules after stripping quotes and unescaping.
- `ambiguity:hosted_inner_edge_token`: in hosted conformance evaluation, well-formed inner edge tokens across all schema-valid `hash.kind` labels (`<[a-z][a-z0-9_]*:~[0-9a-f]{64}>`, including custom labels such as `user`) are classified across the whole input (byte-span overlap on text/`object.message` holes plus decoded value scan on `quoted`/`json`/structured values) and fail closed as `{ "status": "redacted", "token": "<redacted>" }` without altering normal literal boundaries or spilling any part of the 64-hex inner digest in `value` or `token`, while closed-catalog final pseudonym and normal mask rules remain unchanged.
- `ambiguity:generated_tag_identity`: a tag newly generated by `hash` in the current transform pipeline carries its generated-tag identity across custom labels, identity-preserving transforms (`cast` to `string`, `lower`), repeated `hash`, and non-`string` finalization (`status: "redacted"`), while keeping later explicit `drop` and `mask` transforms active.
- `ambiguity:unix_s_exact_decimal`: `parse_time(format: "unix_s")` parses fractional epoch seconds using exact base-10 decimal arithmetic truncating sub-millisecond digits toward zero (`"1.001"` → `1001`, `"-1.0019"` → `-1001`), never IEEE-754 `seconds * 1000.0` (which would drift `"1.001"` to `1000`). Direct `float` holes feeding `parse_time(format: "unix_s")` preserve their original decimal lexeme (so `1795701600.12399999` truncates to `1795701600123` rather than rounding through binary64 to `1795701600124`) and handle bounded zero-padded exponents (`1e+000000002`, `1e-000000002`, `1.25e000000000`) accurately, while all other numeric hole paths preserve authored initial numeric semantics: `int` holes enforce Int64 before `scale` and on non-`string` non-leading-`cast` targets, while preserving overflowing `int` lexemes for `string` targets (including `string` + `drop`) and explicit leading `cast` (such as `cast(float)`), alongside integral `float`-to-`int` conversion and `cast(int)` → `hash` pipelines.
- `ambiguity:lower_unicode`: `lower` performs locale-independent Unicode root-locale lowercasing (`CAFÉ` → `café`, `İSTANBUL I` → `i\u0307stanbul i`; ASCII `I` always folds to `i`, never Turkish dotless `ı`). Context-sensitive Unicode SpecialCasing (such as Greek final sigma `Σ` → `ς` vs `σ`) is not required by the simple per-codepoint `lowerUTF8` baseline and is intentionally excluded from conformance pinning.
- `ambiguity:mask_token_storage`: `mask(mode: "token")` yields `status: "redacted"` (`null` in `spec.tests[].expect`) rather than storing a literal string token.
- `ambiguity:hmac_inner_encoding` / `ambiguity:hash_default_kind`: outer `HMAC-SHA256(k_server, inner)` hashes the 32 raw bytes of `HMAC-SHA256(k_edge, UTF8(value))`; omitted `hash.kind` defaults to `field.pii` (when non-`none`) or `"hash"`.
- `ambiguity:quoted_unquote`: `quoted` strips outer quotes and decodes the escape repertoire described above. Suite 03's `boundary:strict_quoted_escape` and `boundary:quoted_unicode` cases check valid escapes and surrogate pairs in both quote styles and reject invalid escape syntax, unpaired surrogates, and unescaped C0 controls.
- `ambiguity:syslog_rfc3164_year`: yearless RFC 3164 syslog timestamps resolve year in UTC from `context.reference_ts_ms`.
- `ambiguity:object_subset_shape`: single-spec `object` evaluation treats `match.shape` as required key paths (extra unreferenced keys permitted).
- `ambiguity:enum_map_no_default`: unmapped value in `enum_map` without `default` yields `parse_error` (`unmapped_enum`).
- `ambiguity:subms_truncation`: `parse_time` truncates sub-millisecond fractional digits toward zero to integer milliseconds.
- `ambiguity:unit_cross_base`: cross-base byte conversions (`KiB -> KB`) reduce `gcd(from, to)` and apply `(val * mul) / div` in binary64.

The shared suite bounds extreme exponents to ±999999 so independent Decimal-based
transport runners can represent the lexemes without rounding. Larger textual
exponents remain covered by focused JavaScript numeric-decoder controls. Native
Mesh/SQL tests separately exercise raw duplicate-member JSON before a Python
transport can collapse the members.
