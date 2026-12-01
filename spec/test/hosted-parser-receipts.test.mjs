import assert from "node:assert/strict";
import { it } from "node:test";
import { evaluateVector } from "../scripts/validate-vectors.mjs";
import { DEFAULT_CONTEXT, field, textInput, textSpec, match, okStr, parseErr } from "../scripts/lib/vector-builders.mjs";

// Missing-key controls are not manifest vectors: omitting hmac_keys there
// would inherit the suite's keys and would not reproduce the hosted failure.
for (const receipt of [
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
]) {
  it(`${receipt.id}: absent/partial HMAC keys return a field error, not an exception or a value`, () => {
    const spec = textSpec({
      segments: receipt.segments,
      fields: [field({ name: "f_hash", from: { hole: "v" }, type: "string", pii: receipt.pii, transforms: [receipt.hash] })],
      sampleLine: receipt.line,
      sampleExpect: { f_hash: receipt.keyedValue },
    });
    const { hmac_keys: { edge, server }, reference_ts_ms } = DEFAULT_CONTEXT;
    for (const context of [
      undefined, {}, { reference_ts_ms }, { reference_ts_ms, hmac_keys: {} },
      { reference_ts_ms, hmac_keys: { edge } }, { reference_ts_ms, hmac_keys: { server } },
    ]) {
      assert.deepEqual(evaluateVector(spec, textInput(receipt.line), context), match({ f_hash: parseErr("type_mismatch") }));
    }
    assert.deepEqual(evaluateVector(spec, textInput(receipt.line), DEFAULT_CONTEXT), match({ f_hash: okStr(receipt.keyedValue) }));
  });
}
