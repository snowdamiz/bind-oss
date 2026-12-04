import { types } from "node:util";
import { MAX_NORMALIZE_DEPTH } from "./serialize.js";
import type { JsonObject, JsonValue } from "./types.js";

function defineField(out: JsonObject, key: string, value: JsonValue): void {
  Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
}

function accessor(descriptor: PropertyDescriptor): string {
  return descriptor.get ? (descriptor.set ? "[Getter/Setter]" : "[Getter]") : "[Setter]";
}

// Do not use structured normalization here. Native Console's default inspection
// does not invoke arbitrary getters or toJSON, and a second invocation can have
// application side effects even if the SDK catches the resulting exception.
function snapshot(value: unknown, ancestors: Set<object>, depth: number): JsonValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? (Object.is(value, -0) ? 0 : value) : String(value);
  if (typeof value === "bigint" || typeof value === "symbol") return String(value);
  // Even reflection on Proxy arguments would invoke application traps.
  if (types.isProxy(value)) return "[Proxy]";
  if (typeof value === "function") {
    const name: unknown = Object.getOwnPropertyDescriptor(value, "name")?.value;
    return typeof name === "string" && name ? `[Function: ${name}]` : "[Function]";
  }
  if (typeof value !== "object") return "[Unserializable]";
  if (depth >= MAX_NORMALIZE_DEPTH) return "[MaxDepth]";
  if (ancestors.has(value)) return "[Circular]";
  // Error.stack can be a lazy native property with a customer stack formatter.
  if (types.isNativeError(value)) return "[Error]";
  const array = Array.isArray(value);
  const proto: unknown = Object.getPrototypeOf(value);
  if (!array && proto !== Object.prototype && proto !== null) return "[Object]";
  ancestors.add(value);
  try {
    if (array) {
      const result: JsonValue[] = [];
      // Own descriptors avoid inherited indexed accessors and preserve holes.
      for (let i = 0; i < value.length; ++i) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
        result.push(!descriptor ? null : "value" in descriptor
          ? snapshot(descriptor.value, ancestors, depth + 1) : accessor(descriptor));
      }
      return result;
    }
    const result: JsonObject = {};
    for (const key of Object.keys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor) continue;
      if ("value" in descriptor) {
        if (descriptor.value !== undefined) defineField(result, key, snapshot(descriptor.value, ancestors, depth + 1));
      } else {
        defineField(result, key, accessor(descriptor));
      }
    }
    return result;
  } finally {
    ancestors.delete(value);
  }
}

export function snapshotConsoleArgs(args: readonly unknown[]): JsonValue[] {
  return args.map(arg => snapshot(arg, new Set<object>(), 0));
}
