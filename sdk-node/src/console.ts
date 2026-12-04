import { formatWithOptions } from "node:util";
import { bridgeCaptureSuppressed, bridgeState, withoutBridgeCapture } from "./capture-scope.js";
import { getClient, type BindClient } from "./client.js";
import { snapshotConsoleArgs } from "./console-snapshot.js";
import { Severity, type RecordTemplate, type SeverityNumber } from "./types.js";

const METHODS = {
  log: Severity.INFO,
  info: Severity.INFO,
  debug: Severity.DEBUG,
  warn: Severity.WARN,
  error: Severity.ERROR,
  trace: Severity.TRACE,
} satisfies Record<string, SeverityNumber>;

type ConsoleMethod = keyof typeof METHODS;
export type ConsoleTarget = Pick<Console, ConsoleMethod>;
export interface ConsolePatchOptions {
  /** Defaults to the active client from init(), resolved on each call. */
  client?: BindClient;
  /** Defaults to globalThis.console. */
  target?: ConsoleTarget;
}

const noop = () => {};

/** Only explicit, fully consumed printf-style placeholders qualify as a template. */
function formatParts(format: string, count: number): string[] | undefined {
  if (count === 0) return undefined;
  const parts: string[] = [];
  let part = "";
  for (let i = 0; i < format.length; i++) {
    const char = format[i];
    const next = format[i + 1];
    if (char === "%" && next !== undefined) {
      if (next === "%") {
        part += "%";
        i++;
        continue;
      }
      if (next === "c") return undefined; // CSS directives do not interpolate a value.
      if ("sdifjoO".includes(next)) {
        parts.push(part);
        part = "";
        i++;
        continue;
      }
    }
    part += char;
  }
  if (parts.length !== count) return undefined;
  parts.push(part);
  return parts;
}

/**
 * Patch ordinary console log methods, preserving their receiver, result and throws.
 * Repeated calls for the same target return the same restore function; patches do not stack.
 */
export function patchConsole(options: ConsolePatchOptions = {}): () => void {
  const target = options.target ?? globalThis.console;
  const patches = bridgeState().consolePatches;
  const existing = patches.get(target);
  if (existing) return existing;

  let enabled = true;
  const explicitClient = options.client;
  const undo: Array<() => void> = [];
  const restore = () => {
    if (!enabled) return;
    enabled = false;
    patches.delete(target);
    for (const action of undo.reverse()) {
      try {
        action();
      } catch {
        // A customer can freeze or replace a console method while patched.
      }
    }
  };

  try {
    for (const name of Object.keys(METHODS)) {
      if (!isConsoleMethod(name)) continue;
      const original = target[name];
      if (typeof original !== "function") throw new Error("Console method is not callable");
      const descriptor = Object.getOwnPropertyDescriptor(target, name);
      const wrapper = function (this: ConsoleTarget, ...args: unknown[]): void {
        if (!enabled || bridgeCaptureSuppressed()) {
          return original.apply(this, args);
        }
        const result = withoutBridgeCapture(() => original.apply(this, args));
        const client = explicitClient ?? getClient();
        client?._loggerCore.captureExternal(() => {
          const values = snapshotConsoleArgs(args);
          // Render the normalized snapshot rather than formatting the live objects again.
          const previewArgs = args.map((arg, i) =>
            arg === undefined || typeof arg === "bigint" || typeof arg === "symbol" ||
            typeof arg === "number" ? arg : values[i]);
          const message = formatWithOptions({ colors: false, customInspect: false }, ...previewArgs);
          const first = args[0];
          const strings = typeof first === "string" ? formatParts(first, args.length - 1) : undefined;
          const tpl: RecordTemplate | undefined = strings
            ? { strings, args: values.slice(1) }
            : undefined;
          const key = JSON.stringify(["console", name, typeof first === "string" ? first : null,
            args.map((arg) => typeof arg)]);
          const callsite = client.callsiteResolver.resolveForShape(key, wrapper);
          return {
            severity: METHODS[name],
            body: args.length <= 1 && typeof first === "string" ? first : { message, args: values },
            ...(tpl ? { tpl } : {}),
            ...(callsite ? { callsite } : {}),
          };
        });
        return result;
      };
      Object.defineProperty(target, name, {
        configurable: descriptor?.configurable ?? true,
        enumerable: descriptor?.enumerable ?? true,
        writable: descriptor?.writable ?? true,
        value: wrapper,
      });
      undo.push(() => {
        // Do not clobber mocks or customer replacements installed after this patch.
        if (Object.getOwnPropertyDescriptor(target, name)?.value !== wrapper) return;
        if (descriptor) Object.defineProperty(target, name, descriptor);
        else Reflect.deleteProperty(target, name);
      });
    }
    patches.set(target, restore);
    return restore;
  } catch {
    restore();
    return noop;
  }
}

function isConsoleMethod(name: string): name is ConsoleMethod {
  return Object.hasOwn(METHODS, name);
}
