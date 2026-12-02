import assert from "node:assert/strict";
import { it } from "vitest";
import { canonicalFloatText } from "../src/float-text.js";

it("changes only the lower-even decimal midpoint to the incumbent away-from-zero spelling", () => {
  for (const [bits, expected] of [
    ["430c6bf526340000", "1000000000000000"],
    ["430c6bf526340001", "1000000000000000.1"],
    ["430c6bf526340002", "1000000000000000.3"],
    ["430c6bf526340003", "1000000000000000.4"],
    ["430c6bf526340006", "1000000000000000.8"],
    ["c30c6bf526340002", "-1000000000000000.3"],
    ["3e60000000000000", "2.9802322387695313e-8"],
    ["be60000000000000", "-2.9802322387695313e-8"],
    ["c30c6bf526340006", "-1000000000000000.8"],
    ["0000000000000001", "5e-324"],
    ["8000000000000001", "-5e-324"],
    ["000fffffffffffff", "2.225073858507201e-308"],
    ["0010000000000000", "2.2250738585072014e-308"],
    ["7fefffffffffffff", "1.7976931348623157e+308"],
    ["8000000000000000", "0"],
  ] as const) {
    const value = Buffer.from(bits, "hex").readDoubleBE();
    assert.equal(canonicalFloatText(value), expected, bits);
    assert.equal(Number(expected) === value, true, bits);
  }
  for (const [value, expected] of [
    [1e-7, "1e-7"], [1e-6, "0.000001"], [1e20, "100000000000000000000"], [1e21, "1e+21"],
  ] as const) {
    assert.equal(canonicalFloatText(value), expected);
  }
  for (const value of [Infinity, -Infinity, NaN]) {
    assert.throws(() => canonicalFloatText(value), RangeError);
  }
});
