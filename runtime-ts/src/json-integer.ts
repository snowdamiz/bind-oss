/**
 * Normalize a validated JSON number token as an exact decimal integer.
 * No binary64 conversion of the mantissa, and no BigInt or zero expansion
 * beyond maxDigits (19 for Int64, 25 for the existing timestamp oracle).
 */
export function parseExactJsonInteger(
  lexeme: string,
  maxDigits: number,
):
  | { readonly kind: "int"; readonly value: bigint }
  | { readonly kind: "huge_int"; readonly negative: boolean }
  | { readonly kind: "fractional" } {
  let p = 0;
  let negative = false;
  if (lexeme.charCodeAt(p) === 0x2d) {
    negative = true;
    p++;
  }
  const intStart = p;
  while (p < lexeme.length) {
    const c = lexeme.charCodeAt(p);
    if (c < 0x30 || c > 0x39) break;
    p++;
  }
  const intPart = lexeme.slice(intStart, p);

  let fracPart = "";
  if (p < lexeme.length && lexeme.charCodeAt(p) === 0x2e) {
    p++;
    const fracStart = p;
    while (p < lexeme.length) {
      const c = lexeme.charCodeAt(p);
      if (c < 0x30 || c > 0x39) break;
      p++;
    }
    fracPart = lexeme.slice(fracStart, p);
  }

  let exp = 0;
  let expOverflowSign = 0;
  if (p < lexeme.length && (lexeme.charCodeAt(p) === 0x65 || lexeme.charCodeAt(p) === 0x45)) {
    p++;
    let expSign = 1;
    if (p < lexeme.length) {
      const ec = lexeme.charCodeAt(p);
      if (ec === 0x2d) {
        expSign = -1;
        p++;
      } else if (ec === 0x2b) {
        p++;
      }
    }
    let expNz = p;
    while (expNz < lexeme.length && lexeme.charCodeAt(expNz) === 0x30) {
      expNz++;
    }
    const expDigits = lexeme.slice(expNz);
    if (expDigits.length === 0) {
      exp = 0;
    } else if (expDigits.length > String(lexeme.length + maxDigits).length) {
      expOverflowSign = expSign;
    } else {
      exp = expSign * Number(expDigits);
    }
  }

  const combined = intPart + fracPart;
  let firstNz = 0;
  while (firstNz < combined.length && combined.charCodeAt(firstNz) === 0x30) {
    firstNz++;
  }
  if (firstNz === combined.length) {
    return { kind: "int", value: 0n };
  }
  let lastNz = combined.length - 1;
  while (lastNz > firstNz && combined.charCodeAt(lastNz) === 0x30) {
    lastNz--;
  }
  const sigDigits = combined.slice(firstNz, lastNz + 1);
  const trailingZeros = combined.length - 1 - lastNz;

  if (expOverflowSign < 0) {
    return { kind: "fractional" };
  }
  if (expOverflowSign > 0) {
    return { kind: "huge_int", negative };
  }
  // value = sign * sigDigits * 10^lsdExp. sigDigits starts and ends
  // nonzero, so a negative shift is necessarily fractional; otherwise
  // its integer digit count is known before any padding or BigInt work.
  const lsdExp = exp - fracPart.length + trailingZeros;
  if (lsdExp < 0) {
    return { kind: "fractional" };
  }
  if (sigDigits.length + lsdExp > maxDigits) {
    return { kind: "huge_int", negative };
  }
  return {
    kind: "int",
    value: BigInt((negative ? "-" : "") + sigDigits + "0".repeat(lsdExp)),
  };
}

