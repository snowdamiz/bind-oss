import type { Transform } from "node:stream";
import { types } from "node:util";
import { bridgeCaptureSuppressed, bridgeState } from "./capture-scope.js";

interface WinstonFormat {
  options?: object;
  transform(info: object, options?: unknown): unknown;
}

/** The write and Transform boundaries of a root Winston logger. */
export interface WinstonLoggerSource extends Pick<Transform, "write" | "once" | "removeListener" | "_transform" | "push" | "emit" | "pipe"> {
  format: WinstonFormat;
}

export interface WinstonAttachment {
  provenance(): boolean | undefined;
  active(): boolean;
  detach(): void;
}

type Origin = boolean | undefined;
type Method = Function;

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

function method(target: object, key: string): Method {
  const value: unknown = Reflect.get(target, key);
  if (typeof value !== "function") throw new TypeError(`Expected Winston ${key} method`);
  return value;
}

function patch(target: object, key: string, wrapper: Method): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, {
    value: wrapper, configurable: descriptor?.configurable ?? true,
    enumerable: descriptor?.enumerable ?? true, writable: descriptor?.writable ?? true,
  });
  return () => {
    try {
      if (Reflect.get(target, key) !== wrapper) return;
      if (descriptor) Object.defineProperty(target, key, descriptor);
      else Reflect.deleteProperty(target, key);
    } catch { /* Preserve customer replacements or frozen properties. */ }
  };
}

function writableState(target: object): object {
  const state: unknown = Reflect.get(target, "_writableState");
  if (!isObject(state) || Reflect.get(state, "objectMode") !== true || !("writecb" in state)) {
    throw new TypeError("Expected Winston object-mode writable state");
  }
  return state;
}

function readableBuffer(logger: WinstonLoggerSource): object {
  const state: unknown = Reflect.get(logger, "_readableState");
  if (!isObject(state) || Reflect.get(state, "objectMode") !== true) {
    throw new TypeError("Expected Winston object-mode readable state");
  }
  const buffer: unknown = Reflect.get(state, "buffer");
  if (!isObject(buffer) || !("head" in buffer) || !("tail" in buffer)) {
    throw new TypeError("Expected Winston readable-stream buffer");
  }
  return buffer;
}

/** readable-stream retains each accepted write's callback, including buffered writes. */
function taggedWrite(
  callbacks: WeakMap<Method, boolean>, original: Method, receiver: object,
  chunk: unknown, args: unknown[], origin: Origin, settled?: () => void,
): boolean {
  if (origin === undefined && !settled) return Reflect.apply(original, receiver, [chunk, ...args]);
  const [encoding, callback] = args;
  const customer = typeof encoding === "function" ? encoding : callback;
  const tagged = function (this: unknown, ...values: unknown[]) {
    try {
      if (typeof customer === "function") return Reflect.apply(customer, this, values);
    } finally { settled?.(); }
  };
  if (origin !== undefined) callbacks.set(tagged, origin);
  return Reflect.apply(original, receiver, typeof encoding === "function"
    ? [chunk, tagged, ...args.slice(1)]
    : [chunk, encoding, tagged, ...args.slice(2)]);
}

function writeOrigin(callbacks: WeakMap<Method, boolean>, callback: unknown): Origin {
  return typeof callback === "function" ? callbacks.get(callback) : undefined;
}

interface TransportBinding {
  attached: boolean;
  retire(): void;
  restore(): void;
}

interface Sink {
  origin: Origin;
  failed: boolean;
  report(cause: unknown): void;
  readonly transports: Set<WeakRef<TransportBinding>>;
}

/** Carry origin separately through actual Winston writes and readable deliveries. */
export function bindWinstonIngress(logger: WinstonLoggerSource, stream: object, report: (cause: unknown) => void): WinstonAttachment {
  const { winstonPatches } = bridgeState();
  const existing = winstonPatches.get(logger);
  if (existing) return existing.retain(stream, report);

  const callbacks = new WeakMap<Method, boolean>();
  const buffer = readableBuffer(logger);
  const state = writableState(logger);
  const buffered = new WeakMap<object, boolean>();
  const sinks = new Map<object, Sink>();
  const transports = new WeakMap<object, TransportBinding>();
  const restores: (() => void)[] = [];
  let restored = false;
  let origin: Origin;
  let delivery: { origin: Origin; chunk: unknown } | undefined;
  let pushing: { origin: Origin; emitted: boolean } | undefined;
  let shifted: { origin: Origin } | undefined;

  const originalWrite = logger.write;
  const originalTransform = logger._transform;
  const originalPush = logger.push;
  const originalEmit = logger.emit;
  const originalPipe = logger.pipe;
  const originalShift = method(buffer, "shift");

  const write = function (this: WinstonLoggerSource, chunk: unknown, ...args: unknown[]): boolean {
    return taggedWrite(callbacks, originalWrite, this, chunk, args, restored ? undefined : bridgeCaptureSuppressed());
  };
  const transform: WinstonLoggerSource["_transform"] = function (this: WinstonLoggerSource, info: unknown, encoding, callback) {
    const previous = origin;
    origin = writeOrigin(callbacks, Reflect.get(state, "writecb"));
    try { return originalTransform.call(this, info, encoding, callback); }
    finally { origin = previous; }
  };
  // Winston 3.19 calls push exactly once with its current format result.
  // readable-stream either emits that chunk inline or appends a BufferList node
  // and schedules a later read. Tag the actual node, not the chunk or its value.
  const push: WinstonLoggerSource["push"] = function (this: WinstonLoggerSource, info: unknown, encoding) {
    const frame = { origin, emitted: false };
    origin = undefined;
    const previous = pushing;
    pushing = frame;
    const before: unknown = Reflect.get(buffer, "tail");
    try {
      const result = originalPush.call(this, info, encoding);
      const tail: unknown = Reflect.get(buffer, "tail");
      if (!frame.emitted && tail !== before && isObject(tail) && frame.origin !== undefined) {
        buffered.set(tail, frame.origin);
      }
      return result;
    } finally { pushing = previous; }
  };
  // Object-mode read removes one actual node, then emits its chunk synchronously.
  const shift = function (this: object) {
    const head: unknown = Reflect.get(buffer, "head");
    const value: unknown = Reflect.apply(originalShift, this, []);
    shifted = isObject(head) ? { origin: buffered.get(head) } : undefined;
    return value;
  };
  const emit = function (this: WinstonLoggerSource, event: string | symbol, ...args: unknown[]): boolean {
    if (event !== "data") return Reflect.apply(originalEmit, this, [event, ...args]);
    const previous = delivery;
    if (shifted) {
      delivery = { origin: shifted.origin, chunk: args[0] };
      shifted = undefined;
    } else {
      delivery = { origin: pushing?.origin, chunk: args[0] };
      if (pushing) pushing.emitted = true;
    }
    try { return Reflect.apply(originalEmit, this, [event, ...args]); }
    finally { delivery = previous; }
  };

  // The stock Stream transport may buffer its own writes, e.g. when corked.
  // Its _write calls log with state.onwrite; _writev calls log with the actual
  // per-chunk callback. Resolve provenance at log, after native level filtering.
  const bindTransport = (target: object, sink: Sink) => {
    const current = transports.get(target);
    if (current) { current.attached = true; return; }
    const targetState = writableState(target);
    const originalTargetWrite = method(target, "write");
    const originalLog = method(target, "log");
    const originalOnce = method(target, "once");
    const originalRemoveListener = method(target, "removeListener");
    const binding: TransportBinding = {
      attached: true,
      retire() {
        binding.attached = false;
        settled();
      },
      restore: restoreTransport,
    };
    const undo: (() => void)[] = [];
    const weakBinding = new WeakRef(binding);
    const onUnpipe = (source: unknown) => {
      if (source !== logger) return;
      binding.attached = false;
      // EventEmitter can still dispatch a snapshotted pipe listener during
      // this data event. Keep its binding until that dispatch has returned.
      queueMicrotask(settled);
    };
    function restoreTransport() {
      if (transports.get(target) !== binding) return;
      transports.delete(target);
      sink.transports.delete(weakBinding);
      for (const release of undo.reverse()) release();
      Reflect.apply(originalRemoveListener, target, ["unpipe", onUnpipe]);
      Reflect.apply(originalRemoveListener, target, ["finish", restoreTransport]);
      Reflect.apply(originalRemoveListener, target, ["close", restoreTransport]);
    }
    const settled = () => {
      // Native writable length includes accepted buffered and in-flight writes.
      // Their log calls have reached the sink before the final write settles.
      if (!binding.attached && Reflect.get(targetState, "length") === 0) restoreTransport();
    };
    const targetWrite = function (this: object, info: unknown, ...args: unknown[]): boolean {
      return taggedWrite(callbacks, originalTargetWrite, this, info, args,
        delivery && Object.is(info, delivery.chunk) ? delivery.origin : undefined, settled);
    };
    const log = function (this: object, info: unknown, callback: unknown) {
      const previous = sink.origin;
      sink.origin = writeOrigin(callbacks, callback) ?? writeOrigin(callbacks, Reflect.get(targetState, "writecb"));
      try { return Reflect.apply(originalLog, this, [info, callback]); }
      finally { sink.origin = previous; }
    };
    transports.set(target, binding);
    try {
      undo.push(patch(target, "write", targetWrite));
      undo.push(patch(target, "log", log));
      // A transport can be unpiped/re-piped by configure; watch each unpipe.
      const on = method(target, "on");
      Reflect.apply(on, target, ["unpipe", onUnpipe]);
      Reflect.apply(originalOnce, target, ["finish", restoreTransport]);
      Reflect.apply(originalOnce, target, ["close", restoreTransport]);
      for (const ref of sink.transports) if (!ref.deref()) sink.transports.delete(ref);
      sink.transports.add(weakBinding);
    } catch (cause) { restoreTransport(); throw cause; }
  };
  const pipe = function (this: WinstonLoggerSource, target: unknown, ...args: unknown[]) {
    // Identify only the known Bind sink; do not read arbitrary sibling getters.
    if (isObject(target) && !types.isProxy(target)) {
      const descriptor = Object.getOwnPropertyDescriptor(target, "_stream");
      const sink = descriptor && sinks.get(descriptor.value);
      if (sink && !sink.failed) {
        try { bindTransport(target, sink); }
        catch (cause) {
          sink.failed = true;
          sink.report(cause);
        }
      }
    }
    return Reflect.apply(originalPipe, this, [target, ...args]);
  };

  const restore = () => {
    if (restored) return;
    restored = true;
    winstonPatches.delete(logger);
    // Winston _final waits only for current transports. Restore the root now,
    // but retire each transport independently: a removed transport can still
    // deliver accepted writes to the live Bind sink after root finish.
    for (const sink of sinks.values()) {
      for (const ref of sink.transports) ref.deref()?.retire();
    }
    sinks.clear();
    for (const release of restores.reverse()) release();
    logger.removeListener("finish", restore);
    logger.removeListener("close", restore);
  };
  const retain = (sinkStream: object, reportFailure: (cause: unknown) => void): WinstonAttachment => {
    const sink: Sink = { origin: undefined, failed: false, report: reportFailure, transports: new Set() };
    sinks.set(sinkStream, sink);
    let released = false;
    return {
      provenance: () => sink.origin,
      active: () => !sink.failed,
      detach() {
        if (released) return;
        released = true;
        for (const ref of sink.transports) ref.deref()?.restore();
        sinks.delete(sinkStream);
        if (sinks.size === 0) restore();
      },
    };
  };
  try {
    restores.push(patch(logger, "write", write));
    restores.push(patch(logger, "_transform", transform));
    restores.push(patch(logger, "push", push));
    restores.push(patch(buffer, "shift", shift));
    restores.push(patch(logger, "emit", emit));
    restores.push(patch(logger, "pipe", pipe));
    logger.once("finish", restore);
    logger.once("close", restore);
    winstonPatches.set(logger, { retain });
    return retain(stream, report);
  } catch (cause) { restore(); throw cause; }
}
