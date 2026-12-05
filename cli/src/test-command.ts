import {
  compareVectorResults,
  runVectorCases,
  stringifyVectorJson,
  type JsonValue,
  type VectorExpectedResult,
  type VectorFieldResult,
} from "../dist/runtime/index.js";
import type { LocalTest } from "./spec-file.js";

interface TestFailure {
  readonly line: number;
  readonly input: string;
  readonly expected: string;
  readonly actual: string;
  readonly differences: readonly string[];
}

function fieldValue(field: VectorFieldResult): JsonValue {
  if (field.status !== "ok") {
    return field.status === "parse_error" ? { status: field.status, code: field.code } : null;
  }
  switch (field.type) {
    case "int": return BigInt(field.value);
    case "float": return Buffer.from(field.value, "hex").readDoubleBE();
    default: return field.value;
  }
}

function actualValues(result: VectorExpectedResult): string {
  return result.matched
    ? stringifyVectorJson(Object.fromEntries(Object.entries(result.fields).map(([name, field]) =>
        [name, fieldValue(field)])))
    : "no match";
}

export function runTests(tests: readonly LocalTest[]): readonly TestFailure[] {
  // ParserSpec expectations are values, not the richer conformance-vector
  // descriptor language. Compare non-null JSON fields as typed JSON values
  // using the runtime vector comparator; delegate the other expectations
  // (including the spec's null convention) to the runtime fixture runner.
  const jsonExpectations: Readonly<Record<string, VectorFieldResult>>[] = [];
  const cases = tests.map(({ case: testCase }, index) => {
    const expected = testCase.spec.tests[index]?.expect;
    if (!expected) throw new Error("Runtime did not expand the ParserSpec test.");
    const fields = new Map(testCase.spec.fields.map(field => [field.name, field.type]));
    const json: [string, VectorFieldResult][] = [];
    const scalar: [string, JsonValue][] = [];
    for (const [name, value] of Object.entries(expected)) {
      if (fields.get(name) === "json" && value !== null) {
        json.push([name, { status: "ok", type: "json", value }]);
      } else {
        scalar.push([name, value]);
      }
    }
    jsonExpectations.push(Object.fromEntries(json));
    return { ...testCase, expect: { matched: true, fields: Object.fromEntries(scalar) } };
  });
  const report = runVectorCases(cases);
  const failures: TestFailure[] = [];
  for (const [index, test] of tests.entries()) {
    const check = report.checks[index];
    const actual = report.vectorResults[index]?.result;
    const expectedJson = jsonExpectations[index];
    if (!check || !actual || !expectedJson) {
      throw new Error("Runtime returned an incomplete test report.");
    }
    const differences = [...check.diffs];
    if (actual.matched && Object.keys(expectedJson).length > 0) {
      const fields = Object.fromEntries(Object.entries(actual.fields).filter(([name]) =>
        Object.hasOwn(expectedJson, name)));
      differences.push(...compareVectorResults(
        { matched: true, fields }, { matched: true, fields: expectedJson },
      ));
    }
    if (differences.length > 0) {
      failures.push({
        line: test.line,
        input: test.input,
        expected: test.expected,
        actual: actualValues(actual),
        differences,
      });
    }
  }
  return failures;
}
