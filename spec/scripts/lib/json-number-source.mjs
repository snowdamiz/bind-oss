// JSON source metadata is separate from ordinary decoded values. Only the
// typed Int64 and JSON-value lanes project exact numeric source tokens.
const numberSources = new WeakMap();

const JSON_NUMBER = /(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?/;
const FULL_JSON_NUMBER = new RegExp(`^${JSON_NUMBER.source}(?![\\s\\S])`);
export function isJsonNumberToken(token) {
  return typeof token === "string" && FULL_JSON_NUMBER.test(token);
}

/**
 * Read valid JSON and index primitive numeric tokens by their owning container
 * and member/index. Native JSON.parse handles syntax and value decoding. The
 * second, iterative lexical pass avoids recursive revivers (deep fixtures)
 * and discards overwritten source metadata for duplicate decoded keys.
 */
export function parseJsonWithNumberSources(raw) {
  const value = JSON.parse(raw);
  const tokens = new RegExp(`"(?:[^"\\\\]|\\\\.)*"|${JSON_NUMBER.source}|true|false|null|[{}\\[\\]:,]`, "g");
  let root;
  const stack = [];

  function add(source) {
    const frame = stack.at(-1);
    if (!frame) {
      root = source;
      return;
    }
    const key = frame.array ? String(frame.index++) : frame.key;
    // A duplicate member with a nonnumeric value must clear its old source,
    // just as a duplicate object must replace all of its old descendants.
    if (source === undefined) frame.members.delete(key);
    else frame.members.set(key, source);
    frame.key = undefined;
  }

  for (const [token] of raw.matchAll(tokens)) {
    if (token === "{" || token === "[") {
      const members = new Map();
      add(members);
      stack.push({ array: token === "[", members, index: 0, key: undefined });
    } else if (token === "}" || token === "]") {
      stack.pop();
    } else if (token[0] === '"') {
      const frame = stack.at(-1);
      if (frame && !frame.array && frame.key === undefined) {
        frame.key = JSON.parse(token);
      } else {
        add(undefined);
      }
    } else if (token !== "," && token !== ":") {
      add(isJsonNumberToken(token) ? token : undefined);
    }
  }

  // Associate surviving source trees with actual JSON.parse containers;
  // Maps keep even "__proto__" and escaped keys as ordinary member names.
  if (root instanceof Map) {
    const pending = [[value, root]];
    while (pending.length) {
      const [container, members] = pending.pop();
      const numeric = new Map();
      for (const [key, source] of members) {
        if (source instanceof Map) pending.push([container[key], source]);
        else numeric.set(key, source);
      }
      if (numeric.size) numberSources.set(container, numeric);
    }
  }
  return value;
}

export function numberSource(container, key) {
  const source = numberSources.get(container)?.get(String(key));
  // A caller that edits a parsed record should not use the old token to
  // reinterpret its new numeric value. Ordinary programmatic values have
  // no source metadata at all.
  if (source !== undefined && Object.is(Number(source), container[key])) return source;
  return undefined;
}

const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;

/**
 * Convert a JSON decimal to an integer without rounding or truncating.
 * Check integrality before range, and bound exponent expansion and BigInt
 * allocation to at most 19 decimal digits (even for enormous exponents).
 */
export function exactJsonInt64(token) {
  const parts = typeof token === "string" && FULL_JSON_NUMBER.exec(token);
  if (!parts) throw new Error("Expected a valid JSON numeric token");
  const [, sign, whole, fraction = "", exponent = "0"] = parts;
  let digits = (whole + fraction).replace(/^0+/, "");
  if (digits === "") return { kind: "int", value: 0n };

  // A nonzero mantissa cannot compensate for an exponent whose magnitude
  // exceeds the entire source length plus the maximum Int64 digit count.
  const expDigits = exponent.replace(/^[+-]?0*/, "") || "0";
  const limit = token.length + 19;
  if (expDigits.length > String(limit).length || Number(expDigits) > limit) {
    return { kind: exponent[0] === "-" ? "fractional" : "overflow" };
  }
  const shift = (exponent[0] === "-" ? -1 : 1) * Number(expDigits) - fraction.length;
  if (shift < 0) {
    const cut = digits.length + shift;
    if (cut <= 0 || /[1-9]/.test(digits.slice(cut))) return { kind: "fractional" };
    digits = digits.slice(0, cut);
  } else {
    if (digits.length + shift > 19) return { kind: "overflow" };
    digits += "0".repeat(shift);
  }
  if (digits.length > 19) return { kind: "overflow" };
  const integer = BigInt(sign + digits);
  return integer < INT64_MIN || integer > INT64_MAX
    ? { kind: "overflow" }
    : { kind: "int", value: integer };
}

// The reference's JSON lane retains decimal values separately from the typed
// Int64 and binary64 lanes. Compare normalized coefficient/exponent pairs
// instead of comparing the rounded Number values of the source tokens.
export class ExactDecimal {
  constructor(token) {
    if (!isJsonNumberToken(token)) throw new SyntaxError("Invalid JSON number");
    this.token = token;
    Object.freeze(this);
  }
}

function decimalIdentity(token) {
  const [, sign, whole, fraction = "", exponent = "0"] = FULL_JSON_NUMBER.exec(token);
  const significant = (whole + fraction).replace(/^0+/, "");
  if (!significant) return sign + "0";
  const digits = significant.replace(/0+$/, "");
  const shift = BigInt(exponent) - BigInt(fraction.length) + BigInt(significant.length - digits.length);
  return sign + digits + "e" + shift.toString();
}

export function exactDecimalIdentity(value) {
  if (value instanceof ExactDecimal) return decimalIdentity(value.token);
  if (typeof value === "bigint") return decimalIdentity(value.toString());
  if (typeof value === "number" && Number.isFinite(value)) {
    return decimalIdentity(Object.is(value, -0) ? "-0" : String(value));
  }
  return undefined;
}

function exactDecimalText(value) {
  const identity = decimalIdentity(value.token);
  if (identity === "0" || identity === "-0") return identity;
  const [, coefficient, shift] = /^(-?[0-9]+)e(-?[0-9]+)$/.exec(identity);
  const negative = coefficient.startsWith("-");
  const digits = negative ? coefficient.slice(1) : coefficient;
  const point = BigInt(shift) + BigInt(digits.length);
  let text;
  if (point > -6n && point <= 21n) {
    const offset = Number(point);
    if (offset <= 0) text = "0." + "0".repeat(-offset) + digits;
    else if (offset >= digits.length) text = digits.padEnd(offset, "0");
    else text = digits.slice(0, offset) + "." + digits.slice(offset);
  } else {
    const power = point - 1n;
    text = digits[0] + (digits.length === 1 ? "" : "." + digits.slice(1)) +
      "e" + (power >= 0n ? "+" : "") + power;
  }
  return (negative ? "-" : "") + text;
}

// Serialize reference JSON values without erasing exact numbers or using the
// runtime's serializer. Iterative traversal also handles deeply nested fixtures.
export function exactJsonText(root) {
  const out = [];
  const pending = [{ value: root }];
  while (pending.length) {
    const item = pending.pop();
    if ("text" in item) {
      out.push(item.text);
      continue;
    }
    const value = item.value;
    if (value instanceof ExactDecimal) out.push(value.token);
    else if (typeof value === "bigint") out.push(value.toString());
    else if (Object.is(value, -0)) out.push("-0");
    else if (value === null || typeof value !== "object") out.push(JSON.stringify(value));
    else {
      const array = Array.isArray(value);
      const entries = Object.entries(value);
      out.push(array ? "[" : "{");
      pending.push({ text: array ? "]" : "}" });
      for (let i = entries.length - 1; i >= 0; i--) {
        const [key, child] = entries[i];
        pending.push({ value: child });
        if (!array) pending.push({ text: JSON.stringify(key) + ":" });
        if (i > 0) pending.push({ text: "," });
      }
    }
  }
  return out.join("");
}

function exactStructuredNumber(value, source, preserveSpelling) {
  if (source === undefined) return value;
  // The public reference's default projection still produces native
  // numbers where exact. The pipeline separately retains source spelling
  // when an explicit string cast could observe a different lexeme.
  if (preserveSpelling) {
    const lexical = new ExactDecimal(source);
    if (exactDecimalText(lexical) !== source) return lexical;
  }
  const identity = decimalIdentity(source);
  if (exactDecimalIdentity(value) === identity &&
      (!Number.isInteger(value) || Object.is(value, -0) ||
        decimalIdentity(BigInt(value).toString()) === identity)) return value;
  const exact = exactJsonInt64(source);
  if (exact.kind === "int") return exact.value;
  // The JSON field is not an Int64 field. An integral value outside that
  // range is still a JSON number; retain its exact decimal representation.
  const [, digits, shift] = /^(-?[0-9]+)e(-?[0-9]+)$/.exec(identity) ?? [];
  if (digits && Number(shift) >= 0 && digits.replace("-", "").length + Number(shift) <= 19) {
    return BigInt(digits) * 10n ** BigInt(shift);
  }
  return new ExactDecimal(source);
}

export function exactStructuredJson(value, source, preserveSpelling = false) {
  if (typeof value === "number") return exactStructuredNumber(value, source, preserveSpelling);
  if (value === null || typeof value !== "object" || value instanceof ExactDecimal) return value;
  const copy = (node) => Array.isArray(node) ? [...node] : { ...node };
  const result = copy(value);
  const pending = [[value, result]];
  const copies = new Map([[value, result]]);
  while (pending.length > 0) {
    const [node, output] = pending.pop();
    for (const [key, child] of Object.entries(node)) {
      if (typeof child === "number") {
        output[key] = exactStructuredNumber(child, numberSource(node, key), preserveSpelling);
      } else if (child !== null && typeof child === "object" && !(child instanceof ExactDecimal)) {
        if (!copies.has(child)) {
          copies.set(child, copy(child));
          pending.push([child, copies.get(child)]);
        }
        output[key] = copies.get(child);
      }
    }
  }
  return result;
}
