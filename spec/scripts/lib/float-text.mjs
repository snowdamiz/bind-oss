// Independent reference implementation of the incumbent Mesh shortest
// binary64 text rule. JS ties to even; Mesh chooses away from zero.
export function canonicalFloatText(number) {
  if (!Number.isFinite(number)) throw new RangeError("Expected finite binary64");
  const jsText = String(number);
  const magnitude = Math.abs(number);
  if (magnitude === 0) return jsText;
  const [, whole, fraction = "", exponent = "0"] =
    /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(magnitude));
  const untrimmed = (whole + fraction).replace(/^0+/, "");
  const coefficient = untrimmed.replace(/0+$/, "");
  let decimalPower = Number(exponent) - fraction.length + untrimmed.length - coefficient.length;
  const d = BigInt(coefficient);
  if (d % 2n !== 0n || decimalPower < -24 || decimalPower > 22) return jsText;

  // Compare the normalized odd numerator and exponent of the exact
  // binary64 magnitude to the exact decimal midpoint (2d+1)*10^k/2.
  const raw = Buffer.alloc(8);
  raw.writeDoubleBE(magnitude);
  const high = raw.readUInt32BE(0);
  const biasedExponent = (high >>> 20) & 0x7ff;
  let significand = (BigInt(high & 0xfffff) << 32n) | BigInt(raw.readUInt32BE(4));
  let binaryPower = -1074;
  if (biasedExponent !== 0) {
    significand += 1n << 52n;
    binaryPower = biasedExponent - 1075;
  }
  while (significand % 2n === 0n) {
    significand /= 2n;
    binaryPower++;
  }
  if (binaryPower !== decimalPower - 1) return jsText;
  // Cross-multiply exactly instead of dividing a rational midpoint.
  const odd = 2n * d + 1n;
  const equal = decimalPower < 0
    ? odd === significand * 5n ** BigInt(-decimalPower)
    : odd * 5n ** BigInt(decimalPower) === significand;
  if (!equal) return jsText;

  const incremented = String(d + 1n);
  const digits = incremented.replace(/0+$/, "");
  decimalPower += incremented.length - digits.length;
  const point = digits.length + decimalPower;
  const fixed = point > -6 && point <= 21;
  const body = fixed
    ? point <= 0
      ? "0." + "0".repeat(-point) + digits
      : point >= digits.length
        ? digits + "0".repeat(point - digits.length)
        : digits.slice(0, point) + "." + digits.slice(point)
    : digits[0] + (digits.length > 1 ? "." + digits.slice(1) : "") +
      "e" + (point > 0 ? "+" : "") + (point - 1);
  return (number < 0 ? "-" : "") + body;
}
