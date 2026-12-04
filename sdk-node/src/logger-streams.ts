import { Writable } from "node:stream";
import { getClient, type BindClient } from "./client.js";
import { normalizeStructuredFields, type CaptureErrorReporter } from "./serialize.js";
import { bindWinstonIngress, type WinstonAttachment, type WinstonLoggerSource } from "./winston-ingress.js";
import { Severity, type JsonObject, type LogRecordInput, type SeverityNumber } from "./types.js";

export interface LoggerStreamOptions {
  /** Defaults to the active client from init(), resolved on each write. */
  client?: BindClient;
}

export interface PinoStreamOptions extends LoggerStreamOptions {
  /** Match Pino's messageKey when customized. */
  messageKey?: string;
  /** Match the emitted level field when customized via formatters.level. */
  levelKey?: string;
}

export interface PinoStream {
  write(line: string): void;
}

function numericLevel(level: number): SeverityNumber {
  switch (level) {
    case 10: return Severity.TRACE;
    case 20: return Severity.DEBUG;
    case 30: return Severity.INFO;
    case 40: return Severity.WARN;
    case 50: return Severity.ERROR;
    case 60: return Severity.FATAL;
    default: return Severity.UNSPECIFIED;
  }
}

function namedLevel(level: unknown): SeverityNumber {
  switch (level) {
    case "trace": case "silly": return Severity.TRACE;
    case "debug": case "verbose": return Severity.DEBUG;
    case "info": case "http": case "notice": return Severity.INFO;
    case "warn": case "warning": return Severity.WARN;
    case "error": return Severity.ERROR;
    case "fatal": case "emerg": case "alert": case "crit": return Severity.FATAL;
    default: return Severity.UNSPECIFIED;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function messageRecord(
  input: unknown,
  messageKey: string,
  levelKey: string,
  severity: SeverityNumber,
  onError: CaptureErrorReporter | undefined,
): LogRecordInput {
  if (!isRecord(input)) throw new Error("Expected a logger record object");
  const fields = normalizeStructuredFields(input, onError);
  const body: JsonObject = { fields };
  if (Object.hasOwn(fields, messageKey)) {
    const message = fields[messageKey];
    if (message !== undefined) body.message = message;
    delete fields[messageKey];
  }
  if (severity !== Severity.UNSPECIFIED) delete fields[levelKey];
  return { severity, body };
}

/** Pino writes complete JSON log lines to an in-process DestinationStream. */
export function createPinoStream(options: PinoStreamOptions = {}): PinoStream {
  const messageKey = options.messageKey ?? "msg";
  const levelKey = options.levelKey ?? "level";
  const explicitClient = options.client;
  return {
    write(line) {
      const client = explicitClient ?? getClient();
      client?._loggerCore.captureExternal((onError) => {
        const input: unknown = JSON.parse(line);
        if (!isRecord(input)) throw new Error("Expected a Pino record object");
        const level = input[levelKey];
        const severity = typeof level === "number" ? numericLevel(level) : namedLevel(level);
        return messageRecord(input, messageKey, levelKey, severity, onError);
      });
    },
  };
}

export interface WinstonStreamOptions extends LoggerStreamOptions {
  /** Bind the root Winston logger before attaching this stream to its transport. */
  logger: WinstonLoggerSource;
}

/** Object-mode stream for new winston.transports.Stream({ stream }). */
export function createWinstonStream(options: WinstonStreamOptions): Writable {
  const explicitClient = options?.client;
  let attachment: WinstonAttachment | undefined;
  // Only the SDK-owned sink buffers these private envelopes. Winston and
  // every application transport receive the untouched native info object.
  const envelopes = new WeakMap<object, { info: unknown; provenance: boolean | undefined }>();
  const stream = new Writable({
    objectMode: true,
    write(chunk: unknown, _encoding, callback) {
      const envelope = typeof chunk === "object" && chunk !== null ? envelopes.get(chunk) : undefined;
      const info = envelope ? envelope.info : chunk;
      const provenance = envelope?.provenance;
      const client = explicitClient ?? getClient();
      if (!attachment?.active() || provenance === true) { callback(); return; }
      client?._loggerCore.captureExternal((onError) => {
        if (!isRecord(info)) throw new Error("Expected a Winston record object");
        // Winston's LEVEL symbol remains unmodified by display/color formats.
        const originalLevel: unknown = Reflect.get(info, Symbol.for("level"));
        return messageRecord(info, "message", "level", namedLevel(originalLevel ?? info.level), onError);
      }, provenance === false);
      callback();
    },
  });
  const originalWrite = stream.write;
  stream.write = function (chunk: unknown, ...args: unknown[]): boolean {
    if (chunk === null) return Reflect.apply(originalWrite, this, [chunk, ...args]);
    const envelope = {};
    envelopes.set(envelope, { info: chunk, provenance: attachment?.provenance() });
    return Reflect.apply(originalWrite, this, [envelope, ...args]);
  };
  const report = (cause: unknown) => {
    (explicitClient ?? getClient())?._loggerCore.captureExternal(() => { throw cause; });
  };
  try {
    attachment = bindWinstonIngress(options.logger, stream, report);
    stream.once("close", attachment.detach);
  } catch (cause) {
    // A downstream-only stream cannot distinguish buffered diagnostic records.
    report(cause);
  }
  // A late write after stream closure must not become an unhandled stream error.
  stream.on("error", (cause: Error) => {
    (explicitClient ?? getClient())?._loggerCore.captureExternal(() => { throw cause; });
  });
  return stream;
}
