# `@bind/runtime-ts`

Dependency-free, hand-written TypeScript parser runtime for Bind `ParserSpec` artifacts.

## Design invariants

- **Zero runtime dependencies**: Core modules (`src/index.ts` and everything it exports) use only standard ES2022 globals (`Uint8Array`, `DataView`, `BigInt`, `TextEncoder`, `TextDecoder`) with zero external packages and zero Node built-ins.
- **Deterministic hand-written UTF-8 byte scanners**: Zero `RegExp` usage. All 11 hole classes (`word`, `int`, `float`, `uuid`, `hex`, `ip`, `time`, `quoted`, `json`, `until`, `rest`) scan UTF-8 bytes directly in guaranteed linear time `O(n + m)` using KMP literal search and an iterative RFC 8259 JSON scanner.
- **Quoted holes**: Single and double quotes support the JSON escape repertoire plus escaped apostrophes. Unknown escapes, unescaped control characters, malformed hexadecimal Unicode escapes, and unpaired escaped surrogates fail the match before decoding.
- **UTF-8 byte bounds**: Every matched hole reports exact `[start, end)` UTF-8 byte offsets so body span rewriting and cross-runtime comparison agree across Mesh, ClickHouse SQL, TypeScript, and Swift—even with multi-byte Unicode, combining marks, emoji, `U+00A0`, and `U+3000`.
- **All 3 match kinds**: `text`, `object` (required key-path `shape` + optional `message` text sub-pattern), and `args` (SDK template literal parts + positional arguments).
- **All 9 transforms & fail-closed redaction**: `cast`, `scale` (single IEEE 754 binary64 op), `unit` (time & SI/IEC bytes), `parse_time` (all 10 formats to exact Int64 ms), `lower`, `enum_map`, `hash` (pure-TS two-key HMAC-SHA256 pseudonymization, fail-closed when keys are absent; default `hashMode: "hosted"`, explicit `hashMode: "edge"` / `"gateway"` for edge-only inner tokens), `mask` (`token` and `ip_prefix` `/24` IPv4 & `/48` RFC 5952 IPv6), and `drop`.

## Node.js support

- **Installed runtime consumers**: Built artifacts (`dist/`), root export (`@bind/runtime-ts`), runner subpath (`@bind/runtime-ts/runner`), and CLI (`bind-runtime-ts-runner`) have zero runtime dependencies and support **Node.js `>=20.0.0`** (`engines.node`). `prepack` runs `npm run build` so `npm pack` always ships compiled `dist/` files.
- **Development & test suite**: Running `npm ci` / `npm test` installs `vitest@5.1.2`, whose engine requirement is **Node.js `^22.12.0 || ^24.0.0 || >=26.0.0`** (with transitive `vite`/`rolldown` requiring `^20.19.0 || >=22.12.0`). Installing devDependencies with `--engine-strict` fails on Node 20.0; use Node 22.12+ (or 24+) for local development and running Vitest.

## Numeric-domain and vector timestamp precision notes

- `toVectorFieldResult` returns a JS `number` for safe integer timestamps (`±(2^53 - 1)`) and preserves exact `bigint` for non-safe Int64 millisecond values; `formatVectorResults` / `stringifyVectorJson` serialize `bigint` timestamps as exact unquoted RFC 8259 JSON integers (Node 20 compatible, no `JSON.rawJSON`), and `parseFixturePayload` + `compareVectorResults` preserve exact Int64 equality under `--check`.
- External JS consumers parsing `vector` / `vector-ndjson` output with plain `JSON.parse()` will still round JSON integers outside `±(2^53 - 1)` to IEEE-754 doubles; use `--format ndjson` (canonical decimal string timestamps) or a BigInt-capable JSON parser when consuming non-safe Int64 timestamps across runtimes.
- Explicit numeric `cast` to `int` requires a finite, integral value within signed Int64. Fractional numbers (including intermediate results of `scale` or `unit`) yield `cast_failed`, not truncation. Direct JS number conversion remains exact for its represented binary64 value; direct BigInt inputs remain supported.
- For JSON/NDJSON fixtures (including standalone `ParserSpec.tests[]`), the runner privately retains original number tokens for `from.path` and `from.arg`. An implicit `int` field without transforms or a leading explicit `cast(int)` converts the exact decimal/exponent token, rejects fractional values (even when binary64 would round to an integer), and checks signed Int64 bounds before proceeding. Subsequent binary64 operations still use their represented results. Plain numeric `int` test expectations are compared exactly as well; vector-envelope int expectations remain canonical decimal strings. Ordinary decoded inputs, typed sibling string/bool/float/timestamp fields, and direct calls with already-decoded JS numbers are unchanged; the fixture runner does not implicitly opt all fields into the lossless public input API.
- **Local T2.1.6 JSON precision candidate (not a published domain decision):** JSON field extraction from decoded fixture objects/args, a text JSON hole or explicit `cast(json)` retains the original decimal value, including nested numbers. A finite JS number stays a number when its decimal text round-trips to the same JSON numeric value and, for an integral value, its represented integer also agrees, including some integers outside the safe-integer range (for example, `9007199254740992`). Otherwise integral tokens of up to 19 decimal digits use `bigint` (including one past signed Int64), and remaining tokens use a validated `ExactJsonNumber`. The 19-digit threshold is a representation choice, not a JSON number range restriction. No typed Int64, scale-operand or timestamp domain is changed.
- Public `JsonValue` now includes `bigint` and `ExactJsonNumber` recursively, and the exported `PipelineValue` union includes a `decimal` variant. This widens the public result/input representation: consumers narrowing these types or using native JSON serialization must handle the added cases. `parseExactJson(raw)` decodes raw JSON for callers opting into lossless numeric values outside the fixture runner. It preserves decimal round-trip identity, not every original spelling. A plain JS `number` cannot recover a lost token; typed numeric operations on such a number continue to use its represented value. Direct BigInt semantics remain unchanged. For a direct `ExactJsonNumber` scalar, `cast(string)` and scalar hash use its canonical decimal text, `cast(bool)` requires the exact value zero or one, and Int64 conversions check exact integrality and bounds. Binary64 conversion occurs at float/arithmetic operations that require it; epoch conversion uses the existing signed-Int64 and decimal-seconds rules. These are representation/conversion details, not agreement on a new cross-runtime numeric domain. A JSON-to-string cast chain serializes exact JSON numbers as numeric text. Converting a JSON numeric scalar to Int64 (including in an intermediate cast before a string or drop) checks its integrality and range at conversion; out-of-range integers report `int_overflow`, and nonintegral explicit casts report `cast_failed`. Explicit float conversion uses binary64, and casts to bool require zero or one. JSON objects and arrays are not implicitly unwrapped as numbers.
- Serialize JSON results with `stringifyVectorJson` or `formatVectorResults`; both write exact values as **unquoted JSON numbers**, never strings or wrapper objects. Native `JSON.stringify` still works on ordinary-number-only results, but throws on `bigint` or `ExactJsonNumber` rather than silently rounding. `canonicalizeJson` compares equivalent decimal/exponent spellings exactly with sorted object keys, distinguishing adjacent wide numbers and numeric strings. Native `JSON.parse` on the resulting wire text can still lose precision; use `parseExactJson` or a lossless JSON decoder. This candidate does not settle the full cross-runtime accepted JSON number domain or #45's scale and timestamp decisions.
- Explicit `cast` accepts booleans for `int` (0 or 1), but not for `float` (`cast_failed`). `scale` and `unit` also accept strictly parsed numeric strings using their defined arithmetic; this does not permit implicit conversion of structured strings to numeric fields.
- **Remaining cross-runtime domain gaps:** this runtime currently requires nonzero **safe** integer `scale` factors (`±(2^53 - 1)`), whereas the spec schema describes nonzero integers without a safe-integer bound, the spec reference evaluates the factor as a JS number without that additional check, and Mesh accepts Int64 factors. For example, a multiplier of `9007199254740992` is rejected here even though it is exactly representable in binary64. The allowed factor domain and diagnostic for unsupported factors need a shared contract before widening or narrowing it.
- Exact timestamp results from decimal strings or BigInt inputs can span the full signed Int64 millisecond range here; the spec reference currently requires safe integer millisecond results. For instance, `parse_time(unix_ms)` on `"9007199254740993"` produces an exact timestamp here but is outside the reference's accepted range. Furthermore, numeric timestamp **inputs** in JSON/NDJSON fixtures without a leading `cast(int)` are still read through `JSON.parse()`: timestamp **expectations** receive lossless lexeme handling. A timestamp input literal of `9007199254740993` rounds to `9007199254740992` before evaluation. Pass exact Unix values as decimal strings with the appropriate `parse_time` transform, or BigInt values to the direct runtime API, when precision beyond the JS safe range matters. The shared input/result domain and representation require cross-runtime agreement; these behaviors are unchanged.

## Usage

```ts
import {
  compileParser,
  parseRecord,
  toCanonicalResult,
  toVectorResult,
} from "@bind/runtime-ts";

const parser = compileParser(spec);
const result = parser.parse("order ord_8f2a paid 1999 in 212ms", {
  hashKeys: { edgeKey: "...", serverKey: "..." },
  referenceTsMs: 1795651200000,
});
const canonical = toCanonicalResult("case-1", result);
const vectorResult = toVectorResult(result);
```

For an object-matching spec, pass the **actual object record** directly to
`compileParser(spec).parse(record)` or `parseRecord(spec, record)`. All keys,
including `kind` and `object`, are data:

```ts
const objectResult = parseRecord(objectSpec, {
  kind: "object",
  object: { id: "record-42" },
});
```

This matches the record above, not its nested `object` property. Previously the
evaluator guessed whether the record was an envelope based on the required
shape; it could silently unwrap valid records. Direct calls that previously
passed a fixture wrapper such as `{ kind: "object", object: payload }` or
`{ object: payload }` should now pass `payload` itself. Existing direct text
and args input forms (strings / `{ line }`, argument arrays / `{ args, strings? }`,
including their discriminated equivalents) remain supported.

## Cross-runtime conformance fixture runner

The CLI reads `spec/vectors/suites/*.json` conformance suites (matching `spec/vectors/vector.schema.json`), JSON/NDJSON vector suites, or standalone `ParserSpec` JSON files, and emits either canonical results or exact conformance vector results:

`runVectorCases` and the CLI decode discriminated `VectorInput` envelopes at
the fixture boundary, independent of the matcher's required shape, and reject
a fixture kind that does not match the spec. The legacy fixture shorthand
`{ object: payload }` and standalone `spec.tests[].object` remain supported.
Only the outer envelope is removed; nested records are never reinterpreted.
When passing an envelope-shaped record to the runner, put it inside an
explicit `{ kind: "object", object: record }` envelope to distinguish the
record from the fixture encoding.

```bash
npm run build
node dist/cli.js --format vector-ndjson --check --strict-error-codes ../spec/vectors/suites/*.json
node dist/cli.js --input ../spec/fixtures/valid/parser-spec-section5-text.json --check
node dist/cli.js --input vectors.jsonl --output results.jsonl --format ndjson --check
```

## Development

```bash
npm run typecheck
npm test
npm run test:vectors
```
