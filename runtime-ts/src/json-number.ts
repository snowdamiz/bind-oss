import { parseExactJsonInteger } from "./json-integer.js";
import type { JsonValue } from "./types.js";

function digit(c: string | undefined): boolean {
  return c !== undefined && c >= "0" && c <= "9";
}

function numberParts(token: string): { sign: string; whole: string; fraction: string; exponent: string } {
  let p = token[0] === "-" ? 1 : 0;
  const sign = token.slice(0, p);
  const start = p;
  if (token[p] === "0") p++;
  else while (digit(token[p])) p++;
  const whole = token.slice(start, p);
  let fraction = "";
  if (token[p] === ".") {
    const start = ++p;
    while (digit(token[p])) p++;
    fraction = token.slice(start, p);
    if (fraction.length === 0) throw new SyntaxError("Invalid JSON number");
  }
  let exponent = "0";
  if (token[p] === "e" || token[p] === "E") {
    const start = ++p;
    if (token[p] === "+" || token[p] === "-") p++;
    const digits = p;
    while (digit(token[p])) p++;
    if (p === digits) throw new SyntaxError("Invalid JSON number");
    exponent = token.slice(start, p);
  }
  if (whole.length === 0 || p !== token.length) throw new SyntaxError("Invalid JSON number");
  return { sign, whole, fraction, exponent };
}

function* jsonTokens(raw: string): Iterable<string> {
  let p = 0;
  while (p < raw.length) {
    const start = p;
    const c = raw[p++];
    if (c === " " || c === "\t" || c === "\n" || c === "\r") continue;
    if (c === '"') {
      while (p < raw.length) {
        const ch = raw[p++];
        if (ch === "\\") p++;
        else if (ch === '"') break;
      }
    } else if (c === "-" || digit(c)) {
      while (p < raw.length && (digit(raw[p]) || ".eE+-".includes(raw[p]!))) p++;
    } else if (c === "t" || c === "n") p += 3;
    else if (c === "f") p += 4;
    yield raw.slice(start, p);
  }
}

/** Canonical decimal equality, without expanding large exponents or using binary64. */
export function canonicalNumberToken(token: string): string {
  const { sign, whole, fraction, exponent } = numberParts(token);
  const combined = whole + fraction;
  let start = 0;
  while (combined[start] === "0") start++;
  if (start === combined.length) return sign + "0";
  let end = combined.length;
  while (combined[end - 1] === "0") end--;
  const digits = combined.slice(start, end);
  const shift = BigInt(exponent) - BigInt(fraction.length) + BigInt(combined.length - end);
  const power = shift + BigInt(digits.length - 1);
  if (power >= -6n && power < 21n) {
    const point = Number(power) + 1;
    if (point <= 0) return sign + "0." + "0".repeat(-point) + digits;
    if (point >= digits.length) return sign + digits + "0".repeat(point - digits.length);
    return sign + digits.slice(0, point) + "." + digits.slice(point);
  }
  return sign + digits.slice(0, 1) + (digits.length > 1 ? "." + digits.slice(1) : "") +
    "e" + (power >= 0n ? "+" : "") + power;
}

/** A validated exact decimal JSON number. The lossless parser uses this class
 * when neither an ordinary number nor a bounded-size bigint preserves the value.
 * Use stringifyVectorJson to serialize it; ordinary JSON.stringify throws rather
 * than silently emitting a string, object, or rounded number.
 */
export class ExactJsonNumber {
  readonly #token: string;
  readonly #sourceToken: string;

  constructor(token: string) {
    this.#token = canonicalNumberToken(token);
    this.#sourceToken = token;
    Object.freeze(this);
  }

  get token(): string { return this.#token; }

  static tokenOf(value: ExactJsonNumber): string { return value.#token; }

  static sourceTokenOf(value: ExactJsonNumber): string { return value.#sourceToken; }

  toJSON(): never {
    throw new TypeError("Use stringifyVectorJson for exact JSON numbers");
  }
}

function exactNumber(token: string, preserveSpelling: boolean): number | bigint | ExactJsonNumber {
  const n = Number(token);
  const canonical = canonicalNumberToken(token);
  // Numeric equality and source spelling are separate. Ordinary public
  // parseExactJson keeps its native number/BigInt representation; the
  // parser pipeline retains an exact wrapper when a cast can observe
  // a different original spelling.
  if (preserveSpelling && token !== canonical) return new ExactJsonNumber(token);
  // Shortest decimal serialization can spell an integer other than the one
  // represented by binary64. A native integer must satisfy both identities.
  if (Number.isFinite(n) && canonical === (Object.is(n, -0) ? "-0" : String(n)) &&
      (!Number.isInteger(n) || Object.is(n, -0) ||
        canonical === canonicalNumberToken(BigInt(n).toString()))) return n;
  const integer = parseExactJsonInteger(token, 19);
  if (integer.kind === "int") return integer.value;
  return new ExactJsonNumber(canonical);
}

type Source = string | Map<string, Source>;
type Frame =
  | { kind: "array"; members: Map<string, Source>; index: number }
  | { kind: "object"; members: Map<string, Source>; key: string | undefined };

const sources = new WeakMap<object, Map<string, string>>();

type Container = Record<string, unknown> | unknown[];

function isContainer(value: unknown): value is Container {
  return value !== null && typeof value === "object";
}

function member(container: Container, key: string): unknown {
  return Array.isArray(container) ? container[Number(key)] : container[key];
}

function setMember(container: Container, key: string, value: unknown): void {
  if (Array.isArray(container)) container[Number(key)] = value;
  else container[key] = value;
}

/** Decode ordinary JS values, retaining surviving numeric source tokens on each
 * owning container. JSON.parse validates syntax; the iterative lexical pass
 * handles duplicate/escaped keys and avoids a recursive reviver (Node 20).
 */
export function parseJsonWithNumberSources(raw: string): { value: unknown; rootNumber?: string } {
  const value: unknown = JSON.parse(raw);
  let root: Source | undefined;
  const stack: Frame[] = [];

  function add(source: Source | undefined): void {
    const frame = stack.at(-1);
    if (frame === undefined) {
      root = source;
      return;
    }
    const key = frame.kind === "array" ? String(frame.index++) : frame.key;
    if (key === undefined) throw new SyntaxError("Missing JSON member key");
    if (source === undefined) frame.members.delete(key);
    else frame.members.set(key, source);
    if (frame.kind === "object") frame.key = undefined;
  }

  for (const token of jsonTokens(raw)) {
    if (token === "{" || token === "[") {
      const members = new Map<string, Source>();
      add(members);
      stack.push(token === "[" ? { kind: "array", members, index: 0 } : { kind: "object", members, key: undefined });
    } else if (token === "}" || token === "]") {
      stack.pop();
    } else if (token[0] === '"') {
      const frame = stack.at(-1);
      if (frame?.kind === "object" && frame.key === undefined) {
        const key: unknown = JSON.parse(token);
        if (typeof key !== "string") throw new SyntaxError("Invalid JSON member key");
        frame.key = key;
      } else add(undefined);
    } else if (token !== "," && token !== ":") {
      add(token[0] === "-" || digit(token[0]) ? token : undefined);
    }
  }

  if (root instanceof Map && isContainer(value)) {
    const pending: Array<[Container, Map<string, Source>]> = [[value, root]];
    while (pending.length > 0) {
      const item = pending.pop();
      if (item === undefined) break;
      const [container, members] = item;
      const numeric = new Map<string, string>();
      for (const [key, source] of members) {
        const child = member(container, key);
        if (source instanceof Map) {
          if (isContainer(child)) pending.push([child, source]);
        } else numeric.set(key, source);
      }
      sources.set(container, numeric);
    }
  }
  return typeof root === "string" ? { value, rootNumber: root } : { value };
}

export function numberSource(owner: object, key: string | number, value: unknown): string | undefined {
  const source = sources.get(owner)?.get(String(key));
  return source !== undefined && Object.is(Number(source), value) ? source : undefined;
}

/** Project a JSON value, not adjacent typed fields, from its original source.
 * Only decoded containers carry provenance. A changed represented number
 * invalidates its source; an equal binary64 replacement is indistinguishable.
 * Return existing objects if not sourced.
 */
export function exactJsonValue(value: unknown, source?: string, preserveSpelling = false): unknown {
  if (source !== undefined && typeof value === "number") return exactNumber(source, preserveSpelling);
  if (!isContainer(value) || !sources.has(value)) return value;
  const copy = (node: Container): Container =>
    Array.isArray(node) ? [...node] : { ...node };
  const result = copy(value);
  const pending: Array<[Container, Container]> = [[value, result]];
  const copies = new Map<object, Container>([[value, result]]);
  while (pending.length > 0) {
    const pair = pending.pop();
    if (pair === undefined) break;
    const [node, target] = pair;
    for (const key of Object.keys(target)) {
      const child = member(node, key);
      const token = numberSource(node, key, child);
      if (token !== undefined) {
        setMember(target, key, exactNumber(token, preserveSpelling));
      } else if (isContainer(child) && sources.has(child)) {
        let next = copies.get(child);
        if (next === undefined) {
          next = copy(child);
          copies.set(child, next);
          pending.push([child, next]);
        }
        setMember(target, key, next);
      }
    }
  }
  return result;
}

/** Parse a JSON value with exact wide integers and decimals, including nested
 * values. Use the ordinary parser API for already decoded JS numbers.
 */
export function parseExactJson(raw: string): JsonValue {
  return parseJsonValue(raw, false);
}

/** A JSON capture can later be string-cast, so retain its numeric spelling. */
export function parseSourceJson(raw: string): JsonValue {
  return parseJsonValue(raw, true);
}

function parseJsonValue(raw: string, preserveSpelling: boolean): JsonValue {
  const { value, rootNumber } = parseJsonWithNumberSources(raw);
  // The validated JSON tree plus exact numeric leaves is a JsonValue.
  return exactJsonValue(value, rootNumber, preserveSpelling) as JsonValue;
}
