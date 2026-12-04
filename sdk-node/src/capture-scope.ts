import type { WinstonAttachment } from "./winston-ingress.js";

interface BridgeState {
  readonly consolePatches: WeakMap<object, () => void>;
  readonly winstonPatches: WeakMap<object, { retain(stream: object, report: (cause: unknown) => void): WinstonAttachment }>;
  suppressed: boolean;
  capturing: boolean;
}

// Both published entry points must use the same state in a Node realm.
// Allocate it lazily; importing either entry point does not patch anything.
const STATE = Symbol.for("@bind/node/bridge-state/v1");

function isBridgeState(value: unknown): value is BridgeState {
  return typeof value === "object" && value !== null &&
    "consolePatches" in value && value.consolePatches instanceof WeakMap &&
    "winstonPatches" in value && value.winstonPatches instanceof WeakMap &&
    "suppressed" in value && typeof value.suppressed === "boolean" &&
    "capturing" in value && typeof value.capturing === "boolean";
}

export function bridgeState(): BridgeState {
  const existing: unknown = Reflect.get(globalThis, STATE);
  if (isBridgeState(existing)) return existing;
  const state: BridgeState = {
    consolePatches: new WeakMap(),
    winstonPatches: new WeakMap(),
    suppressed: false,
    capturing: false,
  };
  Object.defineProperty(globalThis, STATE, { value: state });
  return state;
}

export function bridgeCaptureSuppressed(): boolean {
  return bridgeState().suppressed;
}

/** Keep diagnostic and reentrant logging visible to the application, not the bridge. */
export function withoutBridgeCapture<T>(run: () => T): T {
  const state = bridgeState();
  const previous = state.suppressed;
  state.suppressed = true;
  try {
    return run();
  } finally {
    state.suppressed = previous;
  }
}

export function withinBridgeCapture<T>(run: () => T): T {
  const state = bridgeState();
  const previous = state.capturing;
  state.capturing = true;
  try {
    return withoutBridgeCapture(run);
  } finally {
    state.capturing = previous;
  }
}

export function notifyDiagnostic(run: () => void): void {
  const notify = () => {
    try {
      withoutBridgeCapture(run);
    } catch {
      // Customer diagnostics must not throw into logging or become unhandled errors.
    }
  };
  // Let the synchronous logger write return before notifying customer code.
  // Winston's ingress marks the diagnostic even if its transport runs later.
  if (bridgeState().capturing) queueMicrotask(notify);
  else notify();
}
