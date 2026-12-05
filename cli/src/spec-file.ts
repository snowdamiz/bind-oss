import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import formats from "ajv-formats";
import { LineCounter, isNode, isSeq, parseDocument, visit } from "yaml";
import {
  ExactJsonNumber,
  canonicalizeJson,
  type JsonValue,
  parseFixturePayload,
  stringifyVectorJson,
  type VectorCase,
} from "../dist/runtime/index.js";

const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
formats.default(ajv);
function readSchema(name: string): object {
  const schema: unknown = JSON.parse(readFileSync(new URL(`schemas/${name}.schema.json`, import.meta.url), "utf8"));
  if (schema === null || typeof schema !== "object") throw new Error("Expected bundled JSON Schema.");
  return schema;
}
ajv.addSchema(readSchema("common"));
const validate = ajv.compile(readSchema("parser-spec"));

export interface LocalTest {
  readonly case: VectorCase;
  readonly line: number;
  readonly input: string;
  readonly expected: string;
}

// YAML's resolver has already recognized the scalar. Normalize its decimal
// notation to JSON without passing it through a binary64 approximation.
function decimalToken(source: string): string {
  const unsigned = source.startsWith("-") || source.startsWith("+") ? source.slice(1) : source;
  const sign = source.startsWith("-") ? "-" : "";
  const exponentStart = unsigned.search(/[eE]/);
  const mantissa = exponentStart < 0 ? unsigned : unsigned.slice(0, exponentStart);
  const exponent = exponentStart < 0 ? "" : unsigned.slice(exponentStart);
  const [whole = "", fraction] = mantissa.split(".");
  return sign + (whole.replace(/^0+/, "") || "0") +
    (fraction ? "." + fraction : "") + exponent;
}

function assertJsonData(data: unknown, ancestors = new Set<object>()): asserts data is JsonValue {
  if (data === null || typeof data === "string" || typeof data === "boolean" ||
      typeof data === "bigint" || data instanceof ExactJsonNumber ||
      (typeof data === "number" && Number.isFinite(data))) return;
  if (typeof data !== "object" || ancestors.has(data) ||
      (!Array.isArray(data) && Object.getPrototypeOf(data) !== Object.prototype)) {
    throw new Error("ParserSpec must contain only JSON-compatible YAML values.");
  }
  ancestors.add(data);
  for (const child of Object.values(data)) assertJsonData(child, ancestors);
  ancestors.delete(data);
}

function isMapping(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype;
}

function metadata(value: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "tests"));
}

export function readSpec(path: string): readonly LocalTest[] {
  const counter = new LineCounter();
  const document = parseDocument(readFileSync(path, "utf8"), {
    lineCounter: counter,
    intAsBigInt: true,
  });
  if (document.errors.length > 0 || document.warnings.length > 0) {
    throw new Error([...document.errors, ...document.warnings].map(e => e.message).join("; "));
  }
  const tests = document.get("tests", true);
  const lines = isSeq(tests) ? tests.items.map(node =>
    isNode(node) && node.range ? counter.linePos(node.range[0]).line : 1
  ) : [];

  visit(document, {
    Scalar(key, node) {
      if (key === "key") return;
      if (typeof node.value === "bigint") {
        if (node.value === 0n && node.source?.startsWith("-")) node.value = -0;
      } else if (typeof node.value === "number") {
        if (node.source === undefined || /^[-+]?\.(?:inf|nan)$/i.test(node.source)) {
          throw new Error("ParserSpec values must be representable as JSON numbers.");
        }
        node.value = new ExactJsonNumber(decimalToken(node.source));
      }
    },
  });

  // Only JSON-compatible YAML data is a ParserSpec. Reject cyclic structures
  // and non-JSON YAML scalar types before invoking the runtime serializer.
  const value: unknown = document.toJS();
  assertJsonData(value);
  const json = stringifyVectorJson(value);
  const structural: unknown = JSON.parse(json);
  if (!validate(structural)) {
    throw new Error(ajv.errorsText(validate.errors, { separator: "; " }));
  }
  // Metadata uses the runtime's ordinary JS-number representation. Never
  // silently round a version, source position or transform operand.
  if (!isMapping(value) || !isMapping(structural)) throw new Error("Expected ParserSpec mapping.");
  const exactMetadata = metadata(value);
  const runtimeMetadata = metadata(structural);
  assertJsonData(exactMetadata);
  assertJsonData(runtimeMetadata);
  if (canonicalizeJson(exactMetadata) !== canonicalizeJson(runtimeMetadata)) {
    throw new Error("A ParserSpec number outside tests cannot be represented unchanged by the runtime.");
  }
  // The runtime owns fixture-number conversion and typed test expansion.
  const cases = parseFixturePayload(json, path);
  const sourceTests = value["tests"];
  if (!Array.isArray(sourceTests) || cases.length !== sourceTests.length) {
    throw new Error("Runtime did not expand every ParserSpec test.");
  }
  return cases.map((testCase, index) => {
    const original: unknown = sourceTests[index];
    const specTest = testCase.spec.tests[index];
    if (!isMapping(original) || !specTest) throw new Error("Expected expanded ParserSpec test.");
    const inputKey = "line" in specTest ? "line" : "object" in specTest ? "object" : "args";
    return {
      case: testCase,
      line: lines[index] ?? 1,
      input: stringifyVectorJson(original[inputKey]),
      expected: stringifyVectorJson(original["expect"]),
    };
  });
}
