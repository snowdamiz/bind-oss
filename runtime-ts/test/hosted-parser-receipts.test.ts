import assert from "node:assert/strict";
import { it } from "vitest";
import {
  parseFixturePayload,
  parseRecord,
  runVectorCases,
  toVectorResult,
  type ParserSpec,
  type RuntimeOptions,
} from "../src/index.js";

// Minimized hosted receipts; standalone runner cases deliberately have no
// suite/default context, since manifest vectors inherit both HMAC keys.
const receipts = [
  {
    id: "fuzz_000400_transforms_and_redaction",
    segments: [{ lit: "raw=" }, { hole: "v", class: "int" }],
    line: "raw=42",
    pii: "name",
    hash: { op: "hash", kind: "acct" },
    keyedValue: "<acct:b8fc0352137b130d>",
  },
  {
    id: "fuzz_000462_transforms_and_redaction",
    segments: [{ lit: "raw=" }, { hole: "v", class: "until" }, { lit: ";end" }],
    line: "raw=2001:db8:85a3::8a2e:370:7334;end",
    pii: "email",
    hash: { op: "hash" },
    keyedValue: "<email:a45b573f86f3f484>",
  },
] as const;
const edge = "bind-conformance-edge-key-v1";
const server = "bind-conformance-server-key-v1";
const referenceTsMs = 1795701600000;
const expectedMissingKey = {
  matched: true,
  fields: { f_hash: { status: "parse_error", code: "type_mismatch" } },
};

for (const receipt of receipts) {
  const spec: ParserSpec = {
    spec_version: 1,
    template: "tpl_hostedreceipt",
    event: "review.hosted_receipt",
    version: 1,
    status: "active",
    origin: "agent",
    source: { kind: "mined" },
    match: { kind: "text", segments: receipt.segments },
    fields: [{
      id: "fld_hostedreceipt", name: "f_hash", from: { hole: "v" },
      type: "string", semantic: "unknown", pii: receipt.pii, transforms: [receipt.hash],
    }],
    tests: [],
  };

  it(`${receipt.id}: standalone hosted fixtures map absent/partial hash keys to type_mismatch`, () => {
    for (const keys of [undefined, {}, { edge }, { server }]) {
      const context = { reference_ts_ms: referenceTsMs, hmac_keys: keys };
      const cases = parseFixturePayload(JSON.stringify({
        id: receipt.id, spec, input: { kind: "text", line: receipt.line },
        context, expected: expectedMissingKey,
      }));
      const report = runVectorCases(cases, undefined, { checkErrorCode: true });
      assert.equal(report.failed, 0, JSON.stringify(report.checks));
      assert.equal(report.passed, 1);
      assert.deepEqual(report.vectorResults[0]?.result, expectedMissingKey);
    }
    // Positive control: with both keys the same input still emits its tag.
    const expected = {
      matched: true, fields: { f_hash: { status: "ok", type: "string", value: receipt.keyedValue } },
    };
    const keyed = runVectorCases(parseFixturePayload(JSON.stringify({
      id: receipt.id, spec, input: { kind: "text", line: receipt.line },
      context: { reference_ts_ms: referenceTsMs, hmac_keys: { edge, server } }, expected,
    })), undefined, { checkErrorCode: true });
    assert.equal(keyed.passed, 1);
    assert.deepEqual(keyed.vectorResults[0]?.result, expected);
  });

  it(`${receipt.id}: direct API still reports MISSING_HASH_KEY without a field value`, () => {
    const options: RuntimeOptions[] = [
      { referenceTsMs },
      { referenceTsMs, hashKeys: { edgeKey: edge } },
      { referenceTsMs, hashKeys: { serverKey: server } },
      { referenceTsMs, hashMode: "edge", hashKeys: { serverKey: server } },
    ];
    for (const opts of options) {
      const result = parseRecord(spec, receipt.line, opts);
      assert.equal(result.matched, true);
      if (!result.matched) throw new Error("Expected receipt to match");
      const field = result.fields["f_hash"];
      assert.equal(field?.status, "error");
      if (field?.status !== "error") throw new Error("Expected fail-closed hash error");
      assert.equal(field.code, "MISSING_HASH_KEY");
      assert.equal(field.value, null);
      assert.deepEqual(toVectorResult(result), expectedMissingKey);
    }
  });
}
