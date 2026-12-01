/**
 * Cross-runtime conformance fixture and vector runner (section 17).
 *
 * Accepts:
 *   1. Golden vector suites (`spec/vectors/vector.schema.json`: `{ schema_version: 1, suite, context, vectors }`)
 *   2. Generic JSON vector payloads (`VectorCase[]`, `{ vectors: VectorCase[] }`, `{ cases: VectorCase[] }`)
 *   3. NDJSON vector streams (one `VectorCase` JSON object per non-empty line)
 *   4. Standalone `ParserSpec` JSON files (expanding each entry in `spec.tests[]`)
 *
 * Pure TypeScript with zero Node built-ins; filesystem I/O lives in `cli.ts`.
 */

import type {
  ByteSpan,
  CanonicalResult,
  HashKeys,
  MatchKind,
  ParseResult,
  ParserField,
  ParserSpec,
  RecordInput,
  RuntimeOptions,
  VectorExpectedResult,
  VectorFieldResult,
  VectorSqlExpectation,
} from "./types.js";
import {
  checkFieldExpectations,
  compareCanonicalResults,
  compareVectorResults,
  stringifyVectorJson,
  toCanonicalResult,
  toVectorResult,
  type ExpectedFieldSpec,
} from "./canonical.js";
import {
  compileFixtureParser,
  needsExactFixtureInt,
  type FixtureParser,
  type FixtureNumberLexeme,
} from "./evaluate.js";
import { parseExactJsonInteger } from "./json-integer.js";
import { isPlainObject } from "./matchers.js";
import { fromHex, hasOwn, toSafeIntOrBigInt } from "./utf8.js";

export interface VectorExpectation {
  readonly matched: boolean;
  readonly spans?: Readonly<Record<string, ByteSpan>>;
  readonly fields?: Readonly<Record<string, ExpectedFieldSpec>>;
  /** Optional full canonical result for direct cross-runtime diffing. */
  readonly canonical?: CanonicalResult;
  /** Exact `spec/vectors/vector.schema.json` `ExpectedResult` envelope. */
  readonly vectorExpected?: VectorExpectedResult;
}

export interface VectorCase {
  readonly id: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly sql?: VectorSqlExpectation;
  readonly spec: ParserSpec;
  /**
   * Fixture input, including discriminated VectorInput and legacy wrappers.
   * Wrap a raw object with envelope-shaped keys in an explicit object envelope.
   */
  readonly input: RecordInput;
  readonly options?: RuntimeOptions;
  readonly expect?: VectorExpectation;
}

export interface CaseCheckOutcome {
  readonly id: string;
  readonly passed: boolean;
  readonly diffs: readonly string[];
}

export interface VectorResultEntry {
  readonly id: string;
  readonly result: VectorExpectedResult;
}

export interface RunnerReport {
  readonly runtime: "runtime-ts";
  readonly total: number;
  readonly checked: number;
  readonly passed: number;
  readonly failed: number;
  readonly results: readonly CanonicalResult[];
  readonly vectorResults: readonly VectorResultEntry[];
  readonly checks: readonly CaseCheckOutcome[];
}

function parseKeySpec(raw: unknown): Uint8Array | string | undefined {
  if (typeof raw === "string") {
    return raw;
  }
  if (raw instanceof Uint8Array) {
    return raw;
  }
  if (isPlainObject(raw) && typeof raw["hex"] === "string") {
    const bytes = fromHex(raw["hex"]);
    if (bytes === null) {
      throw new Error(`Invalid hex key: ${raw["hex"]}`);
    }
    return bytes;
  }
  return undefined;
}

function extractOptionsFromRaw(
  raw: Readonly<Record<string, unknown>>,
): RuntimeOptions | undefined {
  const ctxObj = isPlainObject(raw["context"]) ? raw["context"] : undefined;
  const optsObj = isPlainObject(raw["options"]) ? raw["options"] : undefined;

  const hashRaw =
    raw["hashKeys"] ??
    raw["hash_keys"] ??
    raw["hmac_keys"] ??
    raw["keys"] ??
    (ctxObj !== undefined
      ? (ctxObj["hmac_keys"] ?? ctxObj["hashKeys"] ?? ctxObj["hash_keys"])
      : undefined) ??
    (optsObj !== undefined
      ? (optsObj["hashKeys"] ?? optsObj["hash_keys"] ?? optsObj["hmac_keys"])
      : undefined);

  let hashKeys: HashKeys | undefined;
  if (isPlainObject(hashRaw)) {
    const edgeKey = parseKeySpec(
      hashRaw["edgeKey"] ?? hashRaw["edge_key"] ?? hashRaw["k_edge"] ?? hashRaw["edge"],
    );
    const serverKey = parseKeySpec(
      hashRaw["serverKey"] ?? hashRaw["server_key"] ?? hashRaw["k_server"] ?? hashRaw["server"],
    );
    const edgeHex =
      typeof hashRaw["edge_key_hex"] === "string"
        ? (fromHex(hashRaw["edge_key_hex"]) ?? undefined)
        : typeof hashRaw["k_edge_hex"] === "string"
          ? (fromHex(hashRaw["k_edge_hex"]) ?? undefined)
          : undefined;
    const serverHex =
      typeof hashRaw["server_key_hex"] === "string"
        ? (fromHex(hashRaw["server_key_hex"]) ?? undefined)
        : typeof hashRaw["k_server_hex"] === "string"
          ? (fromHex(hashRaw["k_server_hex"]) ?? undefined)
          : undefined;

    const resolvedEdge = edgeHex ?? edgeKey;
    const resolvedServer = serverHex ?? serverKey;
    if (resolvedEdge !== undefined || resolvedServer !== undefined) {
      hashKeys = {
        ...(resolvedEdge !== undefined ? { edgeKey: resolvedEdge } : {}),
        ...(resolvedServer !== undefined ? { serverKey: resolvedServer } : {}),
      };
    }
  }

  const refYearRaw =
    raw["referenceYear"] ??
    raw["reference_year"] ??
    (optsObj !== undefined ? (optsObj["referenceYear"] ?? optsObj["reference_year"]) : undefined);
  const referenceYear =
    typeof refYearRaw === "number" && Number.isInteger(refYearRaw)
      ? refYearRaw
      : undefined;

  const refTsRaw =
    raw["referenceTsMs"] ??
    raw["reference_ts_ms"] ??
    (ctxObj !== undefined ? (ctxObj["reference_ts_ms"] ?? ctxObj["referenceTsMs"]) : undefined) ??
    (optsObj !== undefined ? (optsObj["referenceTsMs"] ?? optsObj["reference_ts_ms"]) : undefined);
  const referenceTsMs =
    typeof refTsRaw === "number" && Number.isFinite(refTsRaw)
      ? refTsRaw
      : undefined;

  if (hashKeys === undefined && referenceYear === undefined && referenceTsMs === undefined) {
    return undefined;
  }
  return {
    ...(hashKeys !== undefined ? { hashKeys } : {}),
    ...(referenceYear !== undefined ? { referenceYear } : {}),
    ...(referenceTsMs !== undefined ? { referenceTsMs } : {}),
  };
}

function extractRecordInput(raw: Readonly<Record<string, unknown>>): RecordInput {
  if ("input" in raw && raw["input"] !== undefined) {
    const inp = raw["input"];
    if (typeof inp === "string" || Array.isArray(inp)) {
      return inp;
    }
    if (isPlainObject(inp)) {
      return inp;
    }
  }
  if (typeof raw["line"] === "string") {
    return { line: raw["line"] };
  }
  if (isPlainObject(raw["object"])) {
    return { object: raw["object"] };
  }
  if (Array.isArray(raw["args"])) {
    const strings = Array.isArray(raw["strings"])
      ? (raw["strings"] as readonly string[])
      : undefined;
    return strings !== undefined ? { strings, args: raw["args"] } : { args: raw["args"] };
  }
  throw new Error("Vector case is missing input (`input`, `line`, `object`, or `args`)");
}

/**
 * Unwrap fixture inputs exactly once, independently of the parser's object
 * shape. Preserve the legacy untagged { object: payload } fixture shorthand.
 * Direct parser calls do not use this decoder.
 */
function parseFixtureInput(
  parser: FixtureParser,
  input: RecordInput,
  options: RuntimeOptions,
): ParseResult {
  let kind: MatchKind | undefined;
  let record = input;
  if (isPlainObject(input)) {
    const envelope: Readonly<Record<string, unknown>> = input;
    const keys = Object.keys(envelope);
    if (
      keys.length === 2 &&
      hasOwn(envelope, "kind") &&
      envelope["kind"] === "text" &&
      hasOwn(envelope, "line") &&
      typeof envelope["line"] === "string"
    ) {
      kind = "text";
      record = envelope["line"];
    } else if (
      keys.length === 2 &&
      hasOwn(envelope, "kind") &&
      envelope["kind"] === "object" &&
      hasOwn(envelope, "object") &&
      isPlainObject(envelope["object"])
    ) {
      kind = "object";
      record = envelope["object"];
    } else if (
      keys.length === 3 &&
      hasOwn(envelope, "kind") &&
      envelope["kind"] === "args" &&
      hasOwn(envelope, "strings") &&
      Array.isArray(envelope["strings"]) &&
      hasOwn(envelope, "args") &&
      Array.isArray(envelope["args"])
    ) {
      kind = "args";
      record = { strings: envelope["strings"] as readonly string[], args: envelope["args"] };
    } else if (
      keys.length === 1 &&
      hasOwn(envelope, "object") &&
      isPlainObject(envelope["object"])
    ) {
      kind = "object";
      record = envelope["object"];
    }
  }
  if (kind !== undefined && kind !== parser.spec.match.kind) {
    return {
      matched: false,
      template: parser.spec.template,
      event: parser.spec.event,
      version: parser.spec.version,
    };
  }
  return parser.parse(record, options, fixtureNumberLexeme());
}

function isVectorFieldResultShape(v: unknown): v is VectorFieldResult {
  if (!isPlainObject(v)) return false;
  const status = v["status"];
  if (status === "ok") {
    const type = v["type"];
    if (typeof type !== "string") return false;
    // CanonicalFieldResult uses `value_hex` for float and `utf8_hex` for string/enum;
    // `spec/vectors/vector.schema.json` uses `{ status: "ok", type, value }` only.
    if ("value_hex" in v || "utf8_hex" in v) return false;
    return "value" in v;
  }
  if (status === "redacted") {
    return typeof v["token"] === "string" && !("type" in v);
  }
  if (status === "dropped" || status === "missing") {
    return !("type" in v);
  }
  if (status === "parse_error") {
    return typeof v["code"] === "string" && !("type" in v);
  }
  return false;
}

function isCanonicalFieldResultShape(v: unknown): boolean {
  if (!isPlainObject(v)) return false;
  const status = v["status"];
  const type = v["type"];
  if (typeof status !== "string" || typeof type !== "string") return false;
  if (status === "ok") {
    if (type === "float") return typeof v["value_hex"] === "string";
    if (type === "string" || type === "enum") return typeof v["utf8_hex"] === "string";
    return "value" in v;
  }
  return status === "redacted" || status === "dropped" || status === "missing" || status === "error";
}

function extractExpectation(raw: Readonly<Record<string, unknown>>): VectorExpectation | undefined {
  const hasExpectedKey = "expected" in raw && raw["expected"] !== undefined && raw["expected"] !== null;
  const exp = raw["expect"] ?? raw["expected"];
  if (exp === undefined || exp === null) {
    return undefined;
  }
  if (!isPlainObject(exp)) {
    throw new Error("Vector case `expect` must be an object");
  }

  if (typeof exp["matched"] === "boolean") {
    const matched = exp["matched"];
    if (!matched) {
      return {
        matched: false,
        ...(hasExpectedKey ? { vectorExpected: { matched: false } } : {}),
      };
    }
    const spans = isPlainObject(exp["spans"])
      ? (exp["spans"] as Readonly<Record<string, ByteSpan>>)
      : undefined;
    const fields = isPlainObject(exp["fields"])
      ? (exp["fields"] as Readonly<Record<string, unknown>>)
      : undefined;

    if (fields !== undefined) {
      const vals = Object.values(fields);

      // Exact `spec/vectors/vector.schema.json` ExpectedMatch envelope
      const isVectorEnvelope =
        spans === undefined &&
        ((vals.length > 0 && vals.every((v) => isVectorFieldResultShape(v))) ||
          (vals.length === 0 && hasExpectedKey));

      if (isVectorEnvelope) {
        return {
          matched: true,
          vectorExpected: {
            matched: true,
            fields: fields as Readonly<Record<string, VectorFieldResult>>,
          },
        };
      }

      // Detailed `CanonicalResult` format
      if (vals.length > 0 && vals.every((v) => isCanonicalFieldResultShape(v))) {
        return {
          matched: true,
          canonical: {
            id: typeof raw["id"] === "string" ? raw["id"] : "case",
            matched: true,
            spans: spans ?? {},
            fields: fields as unknown as Extract<CanonicalResult, { matched: true }>["fields"],
          },
          ...(spans !== undefined ? { spans } : {}),
        };
      }
    }

    return {
      matched: true,
      ...(spans !== undefined ? { spans } : {}),
      ...(fields !== undefined
        ? { fields: fields as Readonly<Record<string, ExpectedFieldSpec>> }
        : {}),
    };
  }

  // Plain field expectation map (as in `ParserSpec.tests[].expect`)
  return {
    matched: true,
    fields: exp as Readonly<Record<string, ExpectedFieldSpec>>,
  };
}

function extractSqlExpectation(raw: Readonly<Record<string, unknown>>): VectorSqlExpectation | undefined {
  const sql = raw["sql"];
  if (!isPlainObject(sql) || typeof sql["supported"] !== "boolean") {
    return undefined;
  }
  if (sql["supported"]) {
    return { supported: true };
  }
  return {
    supported: false,
    refusal_code: typeof sql["refusal_code"] === "string" ? sql["refusal_code"] : "unsupported",
    reason: typeof sql["reason"] === "string" ? sql["reason"] : "",
  };
}

function normalizeVectorCase(raw: unknown, index: number, prefix: string): VectorCase {
  if (!isPlainObject(raw)) {
    throw new Error(`Vector case at index ${index} must be an object`);
  }
  if (!isPlainObject(raw["spec"])) {
    throw new Error(`Vector case at index ${index} is missing a "spec" object`);
  }
  const id =
    typeof raw["id"] === "string" && raw["id"].length > 0 ? raw["id"] : `${prefix}#${index}`;
  const description = typeof raw["description"] === "string" ? raw["description"] : undefined;
  const tags = Array.isArray(raw["tags"])
    ? (raw["tags"].filter((t): t is string => typeof t === "string") as readonly string[])
    : undefined;
  const sql = extractSqlExpectation(raw);
  const spec = raw["spec"] as unknown as ParserSpec;
  const input = extractRecordInput(raw);
  const options = extractOptionsFromRaw(raw);
  const expect = extractExpectation(raw);

  return {
    id,
    ...(description !== undefined ? { description } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(sql !== undefined ? { sql } : {}),
    spec,
    input,
    ...(options !== undefined ? { options } : {}),
    ...(expect !== undefined ? { expect } : {}),
  };
}

function expandParserSpecToCases(spec: ParserSpec, prefix: string): VectorCase[] {
  return spec.tests.map((t, idx) => {
    const id = `${spec.template}:v${spec.version}:test#${idx}`;
    let input: RecordInput;
    if ("line" in t) {
      input = { line: t.line };
    } else if ("object" in t) {
      input = { object: t.object };
    } else {
      input = { args: t.args };
    }
    return {
      id: prefix ? `${prefix}:${id}` : id,
      ...(t.description !== undefined ? { description: t.description } : {}),
      spec,
      input,
      expect: {
        matched: true,
        fields: t.expect,
      },
    };
  });
}

function isParserSpecObject(val: unknown): val is ParserSpec {
  return (
    isPlainObject(val) &&
    val["spec_version"] === 1 &&
    typeof val["template"] === "string" &&
    isPlainObject(val["match"]) &&
    Array.isArray(val["fields"]) &&
    Array.isArray(val["tests"])
  );
}

/**
 * Parses a JSON or NDJSON fixture/vector payload (including `spec/vectors/vector.schema.json`
 * suites) into normalized `VectorCase[]`.
 */
function isJsonWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

function isJsonNumberStart(code: number): boolean {
  return (code >= 0x30 && code <= 0x39) || code === 0x2d;
}

function setJsonProp(obj: Record<string, unknown>, key: string, val: unknown): void {
  if (key === "__proto__") {
    Object.defineProperty(obj, key, {
      value: val,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  } else {
    obj[key] = val;
  }
}

interface JsonSpan {
  readonly start: number;
  readonly end: number;
}

function skipJsonWs(raw: string, pos: number): number {
  const len = raw.length;
  while (pos < len && isJsonWhitespace(raw.charCodeAt(pos))) {
    pos++;
  }
  return pos;
}

function scanJsonStringEnd(raw: string, start: number): number {
  const len = raw.length;
  let pos = start + 1;
  while (pos < len) {
    const ch = raw.charCodeAt(pos++);
    if (ch === 0x5c) {
      pos++;
    } else if (ch === 0x22) {
      return pos;
    }
  }
  throw new SyntaxError("Unterminated JSON string");
}

function decodeJsonString(raw: string, start: number, end: number): string {
  const backslash = raw.indexOf("\\", start + 1);
  if (backslash === -1 || backslash >= end - 1) {
    return raw.slice(start + 1, end - 1);
  }
  return JSON.parse(raw.slice(start, end)) as string;
}

/**
 * Iteratively scans to the end of any valid RFC 8259 JSON value starting at `start`.
 * Uses O(1) JS stack frames and O(1) auxiliary memory regardless of nesting depth.
 */
function scanJsonValueEnd(raw: string, start: number): number {
  const len = raw.length;
  let pos = start;
  const first = raw.charCodeAt(pos);
  if (first === 0x22) {
    return scanJsonStringEnd(raw, pos);
  }
  if (first !== 0x7b && first !== 0x5b) {
    while (pos < len) {
      const c = raw.charCodeAt(pos);
      if (isJsonWhitespace(c) || c === 0x2c || c === 0x5d || c === 0x7d) {
        break;
      }
      pos++;
    }
    return pos;
  }
  let depth = 0;
  while (pos < len) {
    const ch = raw.charCodeAt(pos);
    if (ch === 0x22) {
      pos = scanJsonStringEnd(raw, pos);
      continue;
    }
    if (ch === 0x7b || ch === 0x5b) {
      depth++;
    } else if (ch === 0x7d || ch === 0x5d) {
      depth--;
      if (depth === 0) {
        return pos + 1;
      }
    }
    pos++;
  }
  throw new SyntaxError("Unterminated JSON container");
}

/**
 * Scans immediate members of a valid JSON object starting at `objStart`, returning
 * the raw value span of the last occurrence of each key (matching `JSON.parse`
 * duplicate-key semantics) without recursing into nested values.
 */
function scanJsonObjectMemberSpans(raw: string, objStart: number): Map<string, JsonSpan> {
  const members = new Map<string, JsonSpan>();
  const len = raw.length;
  let pos = skipJsonWs(raw, objStart + 1);
  if (pos < len && raw.charCodeAt(pos) === 0x7d) {
    return members;
  }
  while (pos < len) {
    const keyEnd = scanJsonStringEnd(raw, pos);
    const key = decodeJsonString(raw, pos, keyEnd);
    pos = skipJsonWs(raw, keyEnd);
    pos++; // colon
    pos = skipJsonWs(raw, pos);
    const valStart = pos;
    const valEnd = scanJsonValueEnd(raw, valStart);
    members.set(key, { start: valStart, end: valEnd });
    pos = skipJsonWs(raw, valEnd);
    if (pos < len && raw.charCodeAt(pos) === 0x2c) {
      pos = skipJsonWs(raw, pos + 1);
      continue;
    }
    break;
  }
  return members;
}

/**
 * Scans immediate elements of a valid JSON array starting at `arrStart` without
 * recursing into nested values.
 */
function scanJsonArrayElementSpans(raw: string, arrStart: number): JsonSpan[] {
  const elems: JsonSpan[] = [];
  const len = raw.length;
  let pos = skipJsonWs(raw, arrStart + 1);
  if (pos < len && raw.charCodeAt(pos) === 0x5d) {
    return elems;
  }
  while (pos < len) {
    const elemStart = pos;
    const elemEnd = scanJsonValueEnd(raw, elemStart);
    elems.push({ start: elemStart, end: elemEnd });
    pos = skipJsonWs(raw, elemEnd);
    if (pos < len && raw.charCodeAt(pos) === 0x2c) {
      pos = skipJsonWs(raw, pos + 1);
      continue;
    }
    break;
  }
  return elems;
}

// Keep JSON.parse's ordinary values (including -0 and rounded JSON numbers)
// intact. Only the fixture runner can resolve source tokens for a bound field.
// Containers retain their identities through fixture normalization and unwrapping.
interface FixtureSourceSpan {
  readonly raw: string;
  readonly span: JsonSpan;
}

const fixtureSources = new WeakMap<object, FixtureSourceSpan>();

function rememberContainer(raw: string, value: unknown, span: JsonSpan | undefined): void {
  if (span !== undefined && (isPlainObject(value) || Array.isArray(value))) {
    fixtureSources.set(value, { raw, span });
  }
}

function rememberFixtureInput(
  raw: string,
  item: Readonly<Record<string, unknown>>,
  members: ReadonlyMap<string, JsonSpan>,
): void {
  // Legacy top-level object/args and standalone tests wrap the existing
  // container. Discriminated envelopes likewise keep their payload identity.
  rememberContainer(raw, item["object"], members.get("object"));
  rememberContainer(raw, item["args"], members.get("args"));
  const input = item["input"];
  const inputSpan = members.get("input");
  rememberContainer(raw, input, inputSpan);
  if (inputSpan !== undefined && isPlainObject(input)) {
    const inputMembers = scanJsonObjectMemberSpans(raw, inputSpan.start);
    rememberContainer(raw, input["object"], inputMembers.get("object"));
    rememberContainer(raw, input["args"], inputMembers.get("args"));
  }
}

function hasExactFixtureFields(spec: unknown): boolean {
  if (!isPlainObject(spec) || !Array.isArray(spec["fields"])) return false;
  return spec["fields"].some((f: unknown) =>
    isPlainObject(f) &&
    isPlainObject(f["from"]) &&
    ("path" in f["from"] || "arg" in f["from"]) &&
    needsExactFixtureInt(f as unknown as ParserField),
  );
}

/** Resolve only the selected path/arg, sharing scans of common ancestors. */
function fixtureNumberLexeme(): FixtureNumberLexeme {
  const objectSpans = new Map<number, Map<string, JsonSpan>>();
  const arraySpans = new Map<number, JsonSpan[]>();
  return (record, path, value) => {
    const source = fixtureSources.get(record);
    if (source === undefined) return undefined;
    const { raw } = source;
    let span: JsonSpan | undefined = source.span;
    if (typeof path === "number") {
      if (raw.charCodeAt(span.start) !== 0x5b) return undefined;
      let elements = arraySpans.get(span.start);
      if (elements === undefined) {
        elements = scanJsonArrayElementSpans(raw, span.start);
        arraySpans.set(span.start, elements);
      }
      span = elements[path];
    } else {
      for (const key of path) {
        if (span === undefined || raw.charCodeAt(span.start) !== 0x7b) return undefined;
        let members = objectSpans.get(span.start);
        if (members === undefined) {
          members = scanJsonObjectMemberSpans(raw, span.start);
          objectSpans.set(span.start, members);
        }
        span = members.get(key);
      }
    }
    if (span === undefined || !isJsonNumberStart(raw.charCodeAt(span.start))) return undefined;
    const lexeme = raw.slice(span.start, span.end);
    // Ignore source data if a caller changed the represented numeric value.
    return Object.is(Number(lexeme), value) ? lexeme : undefined;
  };
}

function applyExactIntegerLexeme(
  obj: Record<string, unknown>,
  key: string,
  rawLexeme: string,
  type: "int" | "timestamp",
): void {
  const exact = parseExactJsonInteger(rawLexeme, type === "int" ? 19 : 25);
  if (exact.kind === "int") {
    // Preserve a plain integer expectation's existing negative-zero representation.
    if (type === "int" && exact.value === 0n && Object.is(obj[key], -0)) return;
    setJsonProp(obj, key, toSafeIntOrBigInt(exact.value));
  } else if (exact.kind === "huge_int") {
    setJsonProp(obj, key, exact.negative ? -(10n ** 30n) : 10n ** 30n);
  } else {
    const num = obj[key];
    setJsonProp(
      obj,
      key,
      typeof num === "number" && Number.isInteger(num) ? Number.NaN : num,
    );
  }
}

function collectIntegerFieldTypes(spec: unknown): ReadonlyMap<string, "int" | "timestamp"> | null {
  if (!isPlainObject(spec) || !Array.isArray(spec["fields"])) {
    return null;
  }
  let names: Map<string, "int" | "timestamp"> | null = null;
  for (let i = 0; i < spec["fields"].length; i++) {
    const f = spec["fields"][i];
    if (isPlainObject(f) && (f["type"] === "int" || f["type"] === "timestamp") && typeof f["name"] === "string") {
      if (names === null) {
        names = new Map();
      }
      names.set(f["name"], f["type"]);
    }
  }
  return names;
}

function hasNumericIntegerExpectation(
  expectObj: Record<string, unknown>,
  integerFields: ReadonlyMap<string, "int" | "timestamp">,
): boolean {
  for (const fieldName of integerFields.keys()) {
    if (hasOwn(expectObj, fieldName) && typeof expectObj[fieldName] === "number") {
      return true;
    }
  }
  return false;
}

/**
 * Preserve numeric source spans for fixture-bound Int64 conversions, and
 * exact integer expectations in plain maps (plus vector timestamp numbers).
 * Structured input and ordinary JSON expectations otherwise use JSON.parse
 * unchanged. Span scans are iterative and use last-wins member semantics,
 * including escaped keys. Pure ES2022 (no reviver context.source).
 */
function parseJsonWithExactIntegers(raw: string): unknown {
  const fast: unknown = JSON.parse(raw);
  if (!raw.includes("timestamp") && !raw.includes("int") && !raw.includes("\\u")) {
    return fast;
  }

  function patchPlainExpectMap(
    expectObj: Record<string, unknown>,
    objStart: number,
    integerFields: ReadonlyMap<string, "int" | "timestamp">,
  ): void {
    if (!hasNumericIntegerExpectation(expectObj, integerFields)) return;
    if (raw.charCodeAt(objStart) !== 0x7b) return;
    const expMembers = scanJsonObjectMemberSpans(raw, objStart);
    for (const [fieldName, valSpan] of expMembers) {
      const type = integerFields.get(fieldName);
      if (type === undefined) continue;
      if (!hasOwn(expectObj, fieldName) || typeof expectObj[fieldName] !== "number") continue;
      if (!isJsonNumberStart(raw.charCodeAt(valSpan.start))) continue;
      applyExactIntegerLexeme(expectObj, fieldName, raw.slice(valSpan.start, valSpan.end), type);
    }
  }

  function patchParserSpec(specObj: Record<string, unknown>, objStart: number): void {
    const integerFields = collectIntegerFieldTypes(specObj);
    const needInputSpans = hasExactFixtureFields(specObj);
    if (integerFields === null && !needInputSpans) return;
    const tests = specObj["tests"];
    if (!Array.isArray(tests) || tests.length === 0) return;

    const anyExpectationCandidate = integerFields !== null && tests.some(
      (t: unknown) => isPlainObject(t) && isPlainObject(t["expect"]) &&
        hasNumericIntegerExpectation(t["expect"], integerFields),
    );
    if (!needInputSpans && !anyExpectationCandidate) return;
    if (raw.charCodeAt(objStart) !== 0x7b) return;

    const specMembers = scanJsonObjectMemberSpans(raw, objStart);
    const testsSpan = specMembers.get("tests");
    if (testsSpan === undefined || raw.charCodeAt(testsSpan.start) !== 0x5b) return;

    const testSpans = scanJsonArrayElementSpans(raw, testsSpan.start);
    for (let i = 0; i < tests.length && i < testSpans.length; i++) {
      const t = tests[i];
      if (!isPlainObject(t)) continue;
      const exp = t["expect"];
      const needExpectPatch = integerFields !== null && isPlainObject(exp) &&
        hasNumericIntegerExpectation(exp, integerFields);
      if (!needInputSpans && !needExpectPatch) continue;
      const tSpan = testSpans[i]!;
      if (raw.charCodeAt(tSpan.start) !== 0x7b) continue;
      const tMembers = scanJsonObjectMemberSpans(raw, tSpan.start);
      if (needInputSpans) rememberFixtureInput(raw, t, tMembers);
      const expSpan = tMembers.get("expect");
      if (needExpectPatch && expSpan !== undefined) {
        patchPlainExpectMap(exp, expSpan.start, integerFields);
      }
    }
  }

  function patchVectorCase(caseVal: unknown, caseStart: number): void {
    if (!isPlainObject(caseVal)) return;
    if (raw.charCodeAt(caseStart) !== 0x7b) return;

    const expKey =
      caseVal["expect"] !== undefined && caseVal["expect"] !== null
        ? "expect"
        : caseVal["expected"] !== undefined && caseVal["expected"] !== null
          ? "expected"
          : undefined;
    const specVal = caseVal["spec"];
    const specIsParserSpec = isParserSpecObject(specVal);
    const integerFields = collectIntegerFieldTypes(specVal);

    const exp = expKey !== undefined ? caseVal[expKey] : undefined;
    const hasPlainExp = isPlainObject(exp);

    let expMode: "none" | "vector_envelope" | "matched_plain_fields" | "plain_expect" = "none";
    if (hasPlainExp) {
      if (typeof exp["matched"] === "boolean") {
        if (exp["matched"] && isPlainObject(exp["fields"])) {
          const spans = isPlainObject(exp["spans"]) ? exp["spans"] : undefined;
          const fields = exp["fields"];
          const vals = Object.values(fields);
          const isVectorEnvelope =
            spans === undefined &&
            vals.length > 0 &&
            vals.every((v) => isVectorFieldResultShape(v));
          if (isVectorEnvelope) {
            const hasNumericTimestampField = vals.some(
              (v) =>
                isPlainObject(v) &&
                v["status"] === "ok" &&
                v["type"] === "timestamp" &&
                typeof v["value"] === "number" &&
                Object.keys(v).length === 3,
            );
            if (hasNumericTimestampField) {
              expMode = "vector_envelope";
            }
          } else if (
            !(vals.length > 0 && vals.every((v) => isCanonicalFieldResultShape(v))) &&
            integerFields !== null &&
            hasNumericIntegerExpectation(fields, integerFields)
          ) {
            expMode = "matched_plain_fields";
          }
        }
      } else if (integerFields !== null && hasNumericIntegerExpectation(exp, integerFields)) {
        expMode = "plain_expect";
      }
    }

    const needInputSpans = hasExactFixtureFields(specVal);
    const needSpecPatch =
      specIsParserSpec && (integerFields !== null || needInputSpans) && specVal.tests.length > 0;
    if (!needInputSpans && !needSpecPatch && expMode === "none") return;

    const caseMembers = scanJsonObjectMemberSpans(raw, caseStart);
    if (needInputSpans) rememberFixtureInput(raw, caseVal, caseMembers);
    if (needSpecPatch) {
      const specSpan = caseMembers.get("spec");
      if (specSpan !== undefined && isPlainObject(specVal)) {
        patchParserSpec(specVal, specSpan.start);
      }
    }

    if (expMode === "none" || expKey === undefined || !hasPlainExp) return;
    const expSpan = caseMembers.get(expKey);
    if (expSpan === undefined || raw.charCodeAt(expSpan.start) !== 0x7b) return;

    if (expMode === "plain_expect") {
      patchPlainExpectMap(exp, expSpan.start, integerFields!);
      return;
    }

    const expMembers = scanJsonObjectMemberSpans(raw, expSpan.start);
    const fieldsSpan = expMembers.get("fields");
    if (fieldsSpan === undefined || raw.charCodeAt(fieldsSpan.start) !== 0x7b) return;
    const fieldsObj = exp["fields"] as Record<string, unknown>;

    if (expMode === "matched_plain_fields") {
      patchPlainExpectMap(fieldsObj, fieldsSpan.start, integerFields!);
      return;
    }

    const fieldMembers = scanJsonObjectMemberSpans(raw, fieldsSpan.start);
    for (const [fieldName, fieldSpan] of fieldMembers) {
      if (!hasOwn(fieldsObj, fieldName)) continue;
      const fieldVal = fieldsObj[fieldName];
      if (
        !isPlainObject(fieldVal) ||
        fieldVal["status"] !== "ok" ||
        fieldVal["type"] !== "timestamp" ||
        typeof fieldVal["value"] !== "number" ||
        Object.keys(fieldVal).length !== 3
      ) {
        continue;
      }
      if (raw.charCodeAt(fieldSpan.start) !== 0x7b) continue;
      const entryMembers = scanJsonObjectMemberSpans(raw, fieldSpan.start);
      const valSpan = entryMembers.get("value");
      if (valSpan === undefined || !isJsonNumberStart(raw.charCodeAt(valSpan.start))) {
        continue;
      }
      applyExactIntegerLexeme(fieldVal, "value", raw.slice(valSpan.start, valSpan.end), "timestamp");
    }
  }

  const rootStart = skipJsonWs(raw, 0);
  if (Array.isArray(fast)) {
    if (raw.charCodeAt(rootStart) === 0x5b) {
      const elemSpans = scanJsonArrayElementSpans(raw, rootStart);
      for (let i = 0; i < fast.length && i < elemSpans.length; i++) {
        patchVectorCase(fast[i], elemSpans[i]!.start);
      }
    }
    return fast;
  }

  if (!isPlainObject(fast)) {
    return fast;
  }

  if (isParserSpecObject(fast)) {
    patchParserSpec(fast, rootStart);
    return fast;
  }

  const listKey = Array.isArray(fast["vectors"])
    ? "vectors"
    : Array.isArray(fast["cases"])
      ? "cases"
      : undefined;
  if (listKey !== undefined) {
    const list = fast[listKey] as unknown[];
    if (raw.charCodeAt(rootStart) === 0x7b) {
      const rootMembers = scanJsonObjectMemberSpans(raw, rootStart);
      const listSpan = rootMembers.get(listKey);
      if (listSpan !== undefined && raw.charCodeAt(listSpan.start) === 0x5b) {
        const elemSpans = scanJsonArrayElementSpans(raw, listSpan.start);
        for (let i = 0; i < list.length && i < elemSpans.length; i++) {
          patchVectorCase(list[i], elemSpans[i]!.start);
        }
      }
    }
    return fast;
  }

  patchVectorCase(fast, rootStart);
  return fast;
}

export function parseFixturePayload(rawText: string, sourceName = "fixture"): VectorCase[] {
  const trimmed = rawText.trim();
  if (trimmed.length === 0) {
    return [];
  }

  // Try standard JSON first
  try {
    const parsed: unknown = parseJsonWithExactIntegers(trimmed);
    if (Array.isArray(parsed)) {
      return parsed.map((item, idx) => normalizeVectorCase(item, idx, sourceName));
    }
    if (isParserSpecObject(parsed)) {
      return expandParserSpecToCases(parsed, sourceName);
    }
    if (isPlainObject(parsed)) {
      const list = Array.isArray(parsed["vectors"])
        ? parsed["vectors"]
        : Array.isArray(parsed["cases"])
          ? parsed["cases"]
          : undefined;
      if (list !== undefined) {
        const suiteOpts = extractOptionsFromRaw(parsed);
        const suitePrefix =
          typeof parsed["suite"] === "string" && parsed["suite"].length > 0
            ? parsed["suite"]
            : sourceName;
        return list.map((item, idx) => {
          const c = normalizeVectorCase(item, idx, suitePrefix);
          if (suiteOpts === undefined) return c;
          return {
            ...c,
            options: mergeOptions(suiteOpts, c.options),
          };
        });
      }
      return [normalizeVectorCase(parsed, 0, sourceName)];
    }
    throw new Error(`Unsupported JSON fixture root in ${sourceName}`);
  } catch (jsonErr) {
    // Fall back to NDJSON (one JSON case per non-empty line)
    const lines = trimmed.split("\n");
    if (lines.length <= 1) {
      throw jsonErr;
    }
    const cases: VectorCase[] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!.trim();
      if (line.length === 0) continue;
      const item: unknown = parseJsonWithExactIntegers(line);
      if (isParserSpecObject(item)) {
        cases.push(...expandParserSpecToCases(item, `${sourceName}:L${i + 1}`));
      } else {
        cases.push(normalizeVectorCase(item, cases.length, sourceName));
      }
    }
    return cases;
  }
}

function mergeOptions(
  base?: RuntimeOptions,
  override?: RuntimeOptions,
): RuntimeOptions {
  if (base === undefined) return override ?? {};
  if (override === undefined) return base;
  const edgeKey = override.hashKeys?.edgeKey ?? base.hashKeys?.edgeKey;
  const serverKey = override.hashKeys?.serverKey ?? base.hashKeys?.serverKey;
  const hashMode = override.hashMode ?? base.hashMode;
  const referenceYear = override.referenceYear ?? base.referenceYear;
  const referenceTsMs = override.referenceTsMs ?? base.referenceTsMs;
  return {
    ...(edgeKey !== undefined || serverKey !== undefined
      ? {
          hashKeys: {
            ...(edgeKey !== undefined ? { edgeKey } : {}),
            ...(serverKey !== undefined ? { serverKey } : {}),
          },
        }
      : {}),
    ...(hashMode !== undefined ? { hashMode } : {}),
    ...(referenceYear !== undefined ? { referenceYear } : {}),
    ...(referenceTsMs !== undefined ? { referenceTsMs } : {}),
  };
}

export interface RunVectorCasesOptions {
  /** Also enforce diagnostic `parse_error.code` equality when checking golden vectors. */
  readonly checkErrorCode?: boolean;
}

/**
 * Executes a list of `VectorCase` items and returns section 17 canonical results
 * along with expectation verification outcomes.
 */
export function runVectorCases(
  cases: readonly VectorCase[],
  defaultOptions?: RuntimeOptions,
  runOptions: RunVectorCasesOptions = {},
): RunnerReport {
  const compilerCache = new WeakMap<ParserSpec, FixtureParser>();
  const results: CanonicalResult[] = [];
  const vectorResults: VectorResultEntry[] = [];
  const checks: CaseCheckOutcome[] = [];
  let passed = 0;
  let failed = 0;

  for (let i = 0; i < cases.length; i++) {
    const c = cases[i]!;
    let parser = compilerCache.get(c.spec);
    if (parser === undefined) {
      parser = compileFixtureParser(c.spec);
      compilerCache.set(c.spec, parser);
    }

    const opts = mergeOptions(defaultOptions, c.options);
    const parseRes = parseFixtureInput(parser, c.input, opts);
    const canonical = toCanonicalResult(c.id, parseRes);
    const vecRes = toVectorResult(parseRes);
    results.push(canonical);
    vectorResults.push({ id: c.id, result: vecRes });

    if (c.expect !== undefined) {
      let diffs: string[] = [];
      if (c.expect.vectorExpected !== undefined) {
        diffs = compareVectorResults(vecRes, c.expect.vectorExpected, {
          ...(runOptions.checkErrorCode !== undefined
            ? { checkErrorCode: runOptions.checkErrorCode }
            : {}),
        });
      } else if (c.expect.canonical !== undefined) {
        diffs = compareCanonicalResults(
          canonical,
          c.expect.canonical,
          c.expect.spans !== undefined,
        );
      } else if (!c.expect.matched) {
        if (canonical.matched) {
          diffs = ["expected matched=false, but record matched"];
        }
      } else {
        if (!canonical.matched) {
          diffs = ["expected matched=true, but got matched=false"];
        } else {
          if (c.expect.spans !== undefined) {
            for (const [k, expSpan] of Object.entries(c.expect.spans)) {
              const actSpan = canonical.spans[k];
              if (
                actSpan === undefined ||
                actSpan.start !== expSpan.start ||
                actSpan.end !== expSpan.end
              ) {
                diffs.push(
                  `span "${k}": mismatch (actual=${JSON.stringify(actSpan)}, expected=${JSON.stringify(expSpan)})`,
                );
              }
            }
          }
          if (c.expect.fields !== undefined) {
            diffs.push(...checkFieldExpectations(c.spec, parseRes, c.expect.fields));
          }
        }
      }

      if (diffs.length === 0) {
        passed++;
        checks.push({ id: c.id, passed: true, diffs: [] });
      } else {
        failed++;
        checks.push({ id: c.id, passed: false, diffs });
      }
    }
  }

  return {
    runtime: "runtime-ts",
    total: cases.length,
    checked: checks.length,
    passed,
    failed,
    results,
    vectorResults,
    checks,
  };
}

/**
 * Formats canonical results as either pretty JSON or NDJSON for cross-runtime diffing.
 */
export function formatCanonicalResults(
  results: readonly CanonicalResult[],
  format: "json" | "ndjson" = "json",
): string {
  if (format === "ndjson") {
    return results.map((r) => JSON.stringify(r)).join("\n") + (results.length > 0 ? "\n" : "");
  }
  return JSON.stringify(results, null, 2) + "\n";
}

/**
 * Formats section 17 golden vector results (`spec/vectors/vector.schema.json` `ExpectedResult`)
 * keyed by vector `id`.
 */
export function formatVectorResults(
  entries: readonly VectorResultEntry[],
  format: "json" | "ndjson" = "json",
): string {
  const flat = entries.map((e) => ({ id: e.id, ...e.result }));
  if (format === "ndjson") {
    return (
      flat.map((r) => stringifyVectorJson(r, false)).join("\n") +
      (flat.length > 0 ? "\n" : "")
    );
  }
  return stringifyVectorJson(flat, true) + "\n";
}
