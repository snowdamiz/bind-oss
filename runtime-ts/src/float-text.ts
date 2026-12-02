/** Incumbent Mesh shortest binary64 text: nearest decimal, midpoint ties
 * away from zero, with fixed notation for decimal powers -6 through 20.
 * JS already provides a shortest nearest decimal, but chooses even on ties.
 */
export function canonicalFloatText(value: number): string {
  if (!Number.isFinite(value)) throw new RangeError("Expected finite binary64");
  const ordinary = String(value);
  if (value === 0) return ordinary;

  const magnitude = Math.abs(value);
  const [coefficient, power = "0"] = String(magnitude).split("e");
  if (coefficient === undefined) return ordinary;
  const dot = coefficient.indexOf(".");
  let digits = coefficient.replace(".", "").replace(/^0+/, "");
  let k = Number(power) - (dot < 0 ? 0 : coefficient.length - dot - 1);
  while (digits.endsWith("0")) {
    digits = digits.slice(0, -1);
    k++;
  }
  const d = BigInt(digits);

  // A midpoint between d and d+1 at decimal place k is
  // (2d+1)*5^k*2^(k-1). A lower even d is the only JS
  // choice that differs. Beyond these bounds, 5^|k| cannot
  // fit the odd 53-bit dyadic significand or 17-digit decimal
  // midpoint numerator, respectively.
  if ((d & 1n) !== 0n || k < -24 || k > 22) return ordinary;
  let midpoint = 2n * d + 1n;
  if (k < 0) {
    const divisor = 5n ** BigInt(-k);
    if (midpoint % divisor !== 0n) return ordinary;
    midpoint /= divisor;
  } else {
    midpoint *= 5n ** BigInt(k);
  }

  const bits = new DataView(new ArrayBuffer(8));
  bits.setFloat64(0, magnitude, false);
  const raw = bits.getBigUint64(0, false);
  const exponent = Number((raw >> 52n) & 0x7ffn);
  let significand = raw & ((1n << 52n) - 1n);
  if (exponent !== 0) significand |= 1n << 52n;
  let dyadicPower = exponent === 0 ? -1074 : exponent - 1075;
  while ((significand & 1n) === 0n) {
    significand >>= 1n;
    dyadicPower++;
  }
  if (significand !== midpoint || dyadicPower !== k - 1) return ordinary;

  // Render the incremented shortest coefficient, including decimal carry.
  digits = (d + 1n).toString();
  while (digits.endsWith("0")) {
    digits = digits.slice(0, -1);
    k++;
  }
  const point = digits.length + k;
  let text: string;
  if (point > -6 && point <= 21) {
    if (point <= 0) text = "0." + "0".repeat(-point) + digits;
    else if (point >= digits.length) text = digits.padEnd(point, "0");
    else text = digits.slice(0, point) + "." + digits.slice(point);
  } else {
    const decimalPower = point - 1;
    text = digits.length === 1 ? digits : digits.slice(0, 1) + "." + digits.slice(1);
    text += "e" + (decimalPower >= 0 ? "+" : "") + decimalPower;
  }
  return (value < 0 ? "-" : "") + text;
}
