/**
 * High-level ParserSpec compilation and record evaluation across all three match
 * kinds (`text`, `object`, `args`), returning typed fields, UTF-8 byte spans,
 * and structured parse errors.
 */

import type {
  ArgsInput,
  ByteSpan,
  ExtractedField,
  ExtractedFieldError,
  HoleCapture,
  ParserField,
  ParserSpec,
  ParseResult,
  RecordInput,
  RuntimeOptions,
} from "./types.js";
import {
  compileArgsMatch,
  compileObjectMatch,
  compileTextSegments,
  isPlainObject,
  lookupObjectPath,
  matchCompiledArgs,
  matchCompiledObject,
  matchCompiledText,
  type CompiledArgsPattern,
  type CompiledObjectPattern,
  type CompiledTextPattern,
} from "./matchers.js";
import {
  containsInnerEdgeTokenString,
  findInnerEdgeTokenSpansBytes,
  jsonTextContainsInnerEdgeToken,
  parseInnerEdgeTokenString,
  spanOverlapsAny,
} from "./redaction.js";
import { resolveReferenceYear } from "./time.js";
import { evaluateFieldValue, type TransformOutcome } from "./transforms.js";
import { encodeUtf8, hasOwn, INT64_MAX, INT64_MIN } from "./utf8.js";
import { ExactJsonNumber, exactJsonValue, numberSource } from "./json-number.js";
import { parseExactJsonInteger } from "./json-integer.js";

interface CompiledField {
  readonly spec: ParserField;
  readonly pathSegments?: readonly string[];
}

export interface CompiledParser {
  readonly spec: ParserSpec;
  /** Object inputs are actual records; decode fixture envelopes at the runner boundary. */
  parse(input: RecordInput, options?: RuntimeOptions): ParseResult;
}

/** Internal fixture-runner hook; the public parse API has no lexeme parameter. */
export type FixtureNumberLexeme = (
  record: Readonly<Record<string, unknown>> | readonly unknown[],
  path: readonly string[] | number,
  value: number,
) => string | undefined;

/** Resolve the numeric token of a bound value from its owning JSON container. */
export const boundNumberSource: FixtureNumberLexeme = (record, path, value) => {
  if (typeof path === "number") return numberSource(record, path, value);
  let owner: unknown = record;
  for (let i = 0; i < path.length; i++) {
    if (!isPlainObject(owner)) return undefined;
    const key = path[i]!;
    if (!hasOwn(owner, key)) return undefined;
    if (i === path.length - 1) return numberSource(owner, key, value);
    owner = owner[key];
  }
  return undefined;
};

export interface FixtureParser extends CompiledParser {
  parse(input: RecordInput, options?: RuntimeOptions, numberLexeme?: FixtureNumberLexeme): ParseResult;
}

export function needsExactFixtureInt(field: ParserField): boolean {
  const first = field.transforms?.[0];
  return first === undefined
    ? field.type === "int"
    : first.op === "cast" && first.to === "int";
}

function evaluateBoundFieldValue(
  value: unknown,
  field: ParserField,
  options: RuntimeOptions,
  record: Readonly<Record<string, unknown>> | readonly unknown[],
  path: readonly string[] | number,
  numberLexeme?: FixtureNumberLexeme,
): TransformOutcome {
  if (numberLexeme !== undefined && typeof value === "number" && needsExactFixtureInt(field)) {
    const lexeme = numberLexeme(record, path, value);
    if (lexeme !== undefined) {
      const exact = parseExactJsonInteger(lexeme, 19);
      if (exact.kind === "fractional") {
        return {
          status: "error",
          code: field.transforms?.[0] === undefined ? "TYPE_MISMATCH_INT" : "CAST_FAILED",
          message: "JSON number is not an exact integer",
        };
      }
      if (exact.kind === "huge_int" || exact.value < INT64_MIN || exact.value > INT64_MAX) {
        return { status: "error", code: "INT64_OVERFLOW", message: "JSON number overflows Int64" };
      }
      // Only enter the exact integer pipeline at its first conversion. Once an
      // operation produces binary64, subsequent casts use that represented value.
      return evaluateFieldValue(exact.value, field, options);
    }
  }
  const first = field.transforms?.[0];
  if (first?.op === "cast" && first.to === "string" && typeof value === "number") {
    const source = numberLexeme?.(record, path, value);
    if (source !== undefined) {
      return evaluateFieldValue(new ExactJsonNumber(source), field, options);
    }
  }
  if (first?.op === "cast" && first.to === "bool" && typeof value === "number") {
    const source = numberLexeme?.(record, path, value);
    if (source !== undefined) {
      // A leading exact boolean conversion must not mistake a decimal that
      // rounds to binary64 zero or one for an exact JSON zero or one.
      return evaluateFieldValue(exactJsonValue(value, source), field, options);
    }
  }
  if (first?.op === "hash" && typeof value === "number" && !Number.isFinite(value) &&
      numberLexeme?.(record, path, value) !== undefined) {
    // A valid JSON number overflowing binary64 is not a hashable scalar.
    // Keep the existing direct JS-number API's invalid-input diagnostic.
    return { status: "error", code: "EXPECTED_STRING", message: "Cannot hash a non-finite JSON number" };
  }
  const entersJson = first === undefined ? field.type === "json" : first.op === "cast" && first.to === "json";
  if (entersJson || (value !== null && typeof value === "object")) {
    const source = typeof value === "number" ? boundNumberSource(record, path, value) : undefined;
    const observesSpelling = field.transforms?.some((tx) => tx.op === "cast" && tx.to === "string") ?? false;
    return evaluateFieldValue(exactJsonValue(value, source, observesSpelling), field, options);
  }
  return evaluateFieldValue(value, field, options);
}

type CompiledMatcher =
  | { readonly kind: "text"; readonly pattern: CompiledTextPattern }
  | { readonly kind: "object"; readonly pattern: CompiledObjectPattern }
  | { readonly kind: "args"; readonly pattern: CompiledArgsPattern };

function outcomeToExtractedField(
  field: ParserField,
  outcome: TransformOutcome,
  span?: ByteSpan,
): ExtractedField {
  switch (outcome.status) {
    case "ok": {
      const base = {
        status: "ok" as const,
        id: field.id,
        name: field.name,
        type: field.type,
        value: outcome.value,
      };
      return {
        ...base,
        ...(outcome.int64 !== undefined ? { int64: outcome.int64 } : {}),
        ...(outcome.pseudonymized ? { pseudonymized: true } : {}),
        ...(span !== undefined ? { span } : {}),
      };
    }
    case "redacted":
      return {
        status: "redacted",
        id: field.id,
        name: field.name,
        type: field.type,
        value: null,
        token: outcome.token,
        ...(span !== undefined ? { span } : {}),
      };
    case "dropped":
      return {
        status: "dropped",
        id: field.id,
        name: field.name,
        type: field.type,
        value: null,
        ...(span !== undefined ? { span } : {}),
      };
    case "missing":
      return {
        status: "missing",
        id: field.id,
        name: field.name,
        type: field.type,
        value: null,
      };
    case "error":
      return {
        status: "error",
        id: field.id,
        name: field.name,
        type: field.type,
        value: null,
        code: outcome.code,
        message: outcome.message,
        ...(span !== undefined ? { span } : {}),
      };
  }
}

function extractTextInput(input: RecordInput): string | null {
  if (typeof input === "string") {
    return input;
  }
  if (!isPlainObject(input)) {
    return null;
  }
  const record: Readonly<Record<string, unknown>> = input;
  if ("line" in record && typeof record["line"] === "string") {
    return record["line"];
  }
  return null;
}

function extractArgsInput(
  input: RecordInput,
): ArgsInput | readonly unknown[] | null {
  if (Array.isArray(input)) {
    return input;
  }
  if (!isPlainObject(input)) {
    return null;
  }
  const record: Readonly<Record<string, unknown>> = input;
  if ("args" in record && Array.isArray(record["args"])) {
    const strings = Array.isArray(record["strings"])
      ? (record["strings"] as readonly string[])
      : undefined;
    return strings !== undefined
      ? { strings, args: record["args"] }
      : { args: record["args"] };
  }
  return null;
}

/**
 * Compiles a `ParserSpec` once for repeated zero-overhead record parsing.
 */
export function compileParser(spec: ParserSpec): CompiledParser {
  const compiled = compileFixtureParser(spec);
  return {
    spec,
    parse(input: RecordInput, options?: RuntimeOptions): ParseResult {
      return compiled.parse(input, options);
    },
  };
}

/** Internal compiler entry point for the fixture runner. */
export function compileFixtureParser(spec: ParserSpec): FixtureParser {
  let matcher: CompiledMatcher;
  switch (spec.match.kind) {
    case "text":
      matcher = { kind: "text", pattern: compileTextSegments(spec.match.segments) };
      break;
    case "object":
      matcher = { kind: "object", pattern: compileObjectMatch(spec.match) };
      break;
    case "args":
      matcher = { kind: "args", pattern: compileArgsMatch(spec.match) };
      break;
  }

  const compiledFields: CompiledField[] = spec.fields.map((f) => {
    if ("path" in f.from) {
      return { spec: f, pathSegments: f.from.path.split(".") };
    }
    return { spec: f };
  });

  function evaluateFields(
    holes: Readonly<Record<string, HoleCapture>>,
    obj: Readonly<Record<string, unknown>> | null,
    args: readonly unknown[] | null,
    options: RuntimeOptions,
    innerEdgeSpans: readonly ByteSpan[] = [],
    numberLexeme?: FixtureNumberLexeme,
  ): {
    readonly spans: Readonly<Record<string, ByteSpan>>;
    readonly fields: Readonly<Record<string, ExtractedField>>;
    readonly errors: readonly ExtractedFieldError[];
  } {
    const spans: Record<string, ByteSpan> = Object.create(null);
    for (const holeName of Object.keys(holes)) {
      spans[holeName] = holes[holeName]!.span;
    }

    const fields: Record<string, ExtractedField> = Object.create(null);
    const errors: ExtractedFieldError[] = [];

    for (let i = 0; i < compiledFields.length; i++) {
      const cf = compiledFields[i]!;
      const f = cf.spec;
      let extracted: ExtractedField;

      if ("hole" in f.from) {
        const holeName = f.from.hole;
        if (!hasOwn(holes, holeName)) {
          extracted = outcomeToExtractedField(f, {
            status: "error",
            code: "MISSING_HOLE",
            message: `Hole "${holeName}" was not captured by match`,
          });
        } else {
          const cap = holes[holeName]!;
          const overlapsInner = spanOverlapsAny(cap.span, innerEdgeSpans);
          const decodedQuotedInner =
            cap.holeClass === "quoted" && containsInnerEdgeTokenString(cap.text);
          const decodedJsonInner =
            cap.holeClass === "json" &&
            cap.redaction === undefined &&
            !overlapsInner &&
            jsonTextContainsInnerEdgeToken(cap.text);

          let outcome: TransformOutcome;
          if (overlapsInner || decodedQuotedInner || decodedJsonInner) {
            const mode = options.hashMode ?? "hosted";
            const exactInner =
              mode === "gateway" && !decodedJsonInner
                ? parseInnerEdgeTokenString(cap.text)
                : null;
            outcome =
              exactInner !== null
                ? evaluateFieldValue(cap.text, f, options, exactInner, cap.holeClass)
                : { status: "redacted", token: "<redacted>" };
          } else {
            outcome = evaluateFieldValue(cap.text, f, options, cap.redaction, cap.holeClass);
          }
          extracted = outcomeToExtractedField(f, outcome, cap.span);
        }
      } else if ("path" in f.from) {
        if (obj === null || cf.pathSegments === undefined) {
          extracted = outcomeToExtractedField(f, { status: "missing" });
        } else {
          const lookup = lookupObjectPath(obj, cf.pathSegments);
          if (!lookup.found) {
            extracted = outcomeToExtractedField(f, { status: "missing" });
          } else {
            const outcome = evaluateBoundFieldValue(lookup.value, f, options, obj, cf.pathSegments, numberLexeme);
            extracted = outcomeToExtractedField(f, outcome);
          }
        }
      } else if ("arg" in f.from) {
        const idx = f.from.arg;
        if (args === null || idx < 0 || idx >= args.length) {
          extracted = outcomeToExtractedField(f, {
            status: "error",
            code: "MISSING_ARG",
            message: `Argument index ${idx} out of bounds`,
          });
        } else {
          const outcome = evaluateBoundFieldValue(args[idx], f, options, args, idx, numberLexeme);
          extracted = outcomeToExtractedField(f, outcome);
        }
      } else {
        extracted = outcomeToExtractedField(f, {
          status: "error",
          code: "INVALID_SPEC",
          message: `Unsupported field binding on "${f.name}"`,
        });
      }

      fields[f.name] = extracted;
      if (extracted.status === "error") {
        errors.push(extracted);
      }
    }

    return { spans, fields, errors };
  }

  return {
    spec,
    parse(input: RecordInput, options: RuntimeOptions = {}, numberLexeme?: FixtureNumberLexeme): ParseResult {
      const refYear = resolveReferenceYear(options);

      if (matcher.kind === "text") {
        const line = extractTextInput(input);
        if (line === null) {
          return {
            matched: false,
            template: spec.template,
            event: spec.event,
            version: spec.version,
          };
        }
        const m = matchCompiledText(matcher.pattern, line, refYear);
        if (!m.matched) {
          return {
            matched: false,
            template: spec.template,
            event: spec.event,
            version: spec.version,
          };
        }
        const innerEdgeSpans =
          line.length >= 69 && line.includes(":~")
            ? findInnerEdgeTokenSpansBytes(encodeUtf8(line))
            : [];
        const { spans, fields, errors } = evaluateFields(
          m.holes,
          null,
          null,
          options,
          innerEdgeSpans,
        );
        return {
          matched: true,
          template: spec.template,
          event: spec.event,
          version: spec.version,
          spans,
          fields,
          errors,
        };
      }

      if (matcher.kind === "object") {
        // Object records are payloads, never fixture envelopes. In particular
        // "kind" and "object" are ordinary record keys.
        if (!isPlainObject(input)) {
          return {
            matched: false,
            template: spec.template,
            event: spec.event,
            version: spec.version,
          };
        }
        const m = matchCompiledObject(matcher.pattern, input, refYear);
        if (!m.matched) {
          return {
            matched: false,
            template: spec.template,
            event: spec.event,
            version: spec.version,
          };
        }
        let innerEdgeSpans: readonly ByteSpan[] = [];
        if (matcher.pattern.messagePath !== undefined) {
          const msgLookup = lookupObjectPath(m.object, matcher.pattern.messagePath);
          if (
            msgLookup.found &&
            typeof msgLookup.value === "string" &&
            msgLookup.value.length >= 69 &&
            msgLookup.value.includes(":~")
          ) {
            innerEdgeSpans = findInnerEdgeTokenSpansBytes(encodeUtf8(msgLookup.value));
          }
        }
        const { spans, fields, errors } = evaluateFields(
          m.holes,
          m.object,
          null,
          options,
          innerEdgeSpans,
          numberLexeme,
        );
        return {
          matched: true,
          template: spec.template,
          event: spec.event,
          version: spec.version,
          spans,
          fields,
          errors,
        };
      }

      const argsInput = extractArgsInput(input);
      if (argsInput === null) {
        return {
          matched: false,
          template: spec.template,
          event: spec.event,
          version: spec.version,
        };
      }
      const m = matchCompiledArgs(matcher.pattern, argsInput);
      if (!m.matched) {
        return {
          matched: false,
          template: spec.template,
          event: spec.event,
          version: spec.version,
        };
      }
      const { spans, fields, errors } = evaluateFields(
        Object.create(null),
        null,
        m.args,
        options,
        [],
        numberLexeme,
      );
      return {
        matched: true,
        template: spec.template,
        event: spec.event,
        version: spec.version,
        spans,
        fields,
        errors,
      };
    },
  };
}

/**
 * Convenience single-shot evaluation of a `ParserSpec` against one record.
 */
export function parseRecord(
  spec: ParserSpec,
  input: RecordInput,
  options?: RuntimeOptions,
): ParseResult {
  return compileParser(spec).parse(input, options);
}
