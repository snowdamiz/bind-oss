# `@bind/node`

Typed log capture and the Node.js transport for Bind (`POST /v1/batch`).

## Highlights

- Zero runtime dependencies; dual ESM and CommonJS builds for Node 20+, Bun, and Deno.
- Non-blocking, never-throwing `enqueue()` into a byte-bounded queue with oldest-debug-first eviction and drop-count reporting.
- Automatic flush at 500 records, 256 KiB compressed, or 5 seconds, whichever comes first, with gzip compression (`Content-Encoding: gzip`) or uncompressed JSON (`compression: "none"`).
- Strict retryable status handling (`429`, `502`, `503`, `504`), `Retry-After` (delay-seconds and HTTP-date), exponential backoff with jitter, per-request timeouts, and byte-identical batch payloads and `batch_id` across retries.
- BigInt epoch nanosecond timestamps with zero JavaScript floating-point arithmetic.

## Capture API

```ts
import { init, log, shutdown } from "@bind/node";

init({ key, service: "payments", env: "production", release });
log.info`order ${orderId} paid ${cents}`;
log.info("order.paid", { orderId, cents, refunded: false });
await shutdown();
```

Tagged templates preserve the cooked literal parts and JSON-typed arguments in
`tpl.strings` and `tpl.args`, and keep rendered text in `body`. Named events
preserve the event name as a literal template with no arguments, and a body
of the form `{ event: "order.paid", fields: { orderId, cents } }`. Keeping
`fields` nested preserves user keys including `event` and `fields`. Calling
a severity method with only a string is a named event with empty fields.

The six severity methods return whether the record was accepted by the queue.
`createClient(options).log` uses that client's own queue; the exported `log`
uses the active client from `init()`, and returns false when uninitialized.
Direct `enqueue()`, flush, shutdown and transport APIs remain available.

Bind context with `log.child({ attrs, trace_id, span_id, fields })`. Child
loggers share the parent client's sink and call-site cache, including children
created before `init()`. Nested children override parent context; explicit
structured fields and the third argument to a structured log call
(`{ ts, attrs, trace_id, span_id, callsite }`) override context. Default
fields apply only to structured events; attrs and trace/span IDs also apply
to tags.

The capture layer uses Node's source-map registry or deployed external/inline
source maps, otherwise omitting `callsite`. It caches tagged-template sites
by template identity and samples named events using a bounded shape cache,
omitting cached sites for ambiguous shapes. Configure it with
`init({ ..., callsite: { enabled: false } })` or inspect
`client.getCallSiteStats()`. Standalone loggers can use `createLogger(sink,
options)` with an existing `RecordSink`.

Values that JSON cannot represent directly are normalized (for example bigint
to decimal strings, non-finite numbers to strings, undefined template
arguments to null, circular references to `"[Circular]"`). Unreadable fields
are represented by `"[Unserializable]"` where possible. Capture failures
do not throw into customer code; diagnostic callbacks receive
`capture_error` or `callsite_error` as appropriate.

## Transport limits

The encoded request ceiling applies to the entire envelope, including identity,
batch ID, and any drop count, in both gzip and uncompressed modes. If a single
record cannot fit, it is dropped before transmission and counted for the next
successful batch. Acceptance by `enqueue()` means acceptance into the queue,
not a guarantee of delivery.

Retry-After is a minimum wait, even when it exceeds the default 120-second
`maxRetryAfterMs`. This setting limits each abortable sleep chunk instead of
shortening the deadline (zero uses the platform timer limit). The transport
keeps one sealed in-flight batch with unchanged bytes and ID; subsequent
records use the existing bounded queue and eviction policy. If retries are
exhausted, the failed batch is counted as dropped and later batches still
respect the remaining server cooldown. Shutdown can interrupt a retry wait
and accounts for the abandoned in-flight batch.

## Scripts

```bash
npm run typecheck
npm run build
npm test
```

The regression tests run with Vitest 4.1.12, using the TypeScript-compiled test
suites and the scripted local HTTP fake gateway. `npm test` builds both module
formats, compiles the tests with TypeScript, runs Vitest once, and checks the
ESM and CommonJS exports. Vitest is a development-only dependency; the SDK
still has zero runtime dependencies. The pinned runner supports the Node 20
and 22 versions in the qualification matrix.

## Existing loggers

These opt-in integrations use the same initialized client, bounded queue and
batch transport as the typed API. They neither install a global patch on import
nor start another uploader. Pass `{ client }` to bind a bridge to a specific
`createClient()` instance; otherwise it resolves the active `init()` client
on each call. Before initialization and after `shutdown()` the bridges are
safe no-ops for Bind capture.

### Console

```ts
import { init, patchConsole, shutdown } from "@bind/node";

init({ key, service: "checkout", env: "test", release });
const restore = patchConsole();
try {
  console.log("order %s paid %d cents", orderId, cents);
  console.warn(`order ${orderId} retried`);
} finally {
  restore();
  await shutdown();
}
```

The patch forwards the untouched argument list to the original `log`, `info`,
`debug`, `warn`, `error`, and `trace` methods. `restore()` is idempotent and
restores the original method identities without overwriting later replacements.
Calling `patchConsole()` twice on one target returns the same restore function,
even if both CommonJS and ESM entry points are loaded. The first patch's client
selection stays in effect. Pass `{ target }` to patch a specific Node `Console`
instance instead of the global console. Console control methods (timers, groups,
assertions, tables and counters) are not patched themselves; their output is
captured when Node delegates to a patched log method.

A single string stays a string body, without guessing whether it was a literal
or interpolated message. Other calls carry `{ message, args }`, where `message`
is a formatted preview of a safe snapshot and `args` is the original positional
list captured as JSON. The snapshot reads own data descriptors of plain objects
and arrays without invoking getters, `toJSON`, custom inspect hooks or Proxy
traps. Accessors and opaque values such as proxies, native errors and other
non-plain objects use explicit placeholders; the original console formatter
still receives the untouched arguments. An explicit printf format with a matching
argument for every `%s`, `%d`, `%i`, `%f`, `%j`, `%o` or `%O` placeholder and no
extra arguments additionally gets `tpl` with split literal parts and typed
values. `%%` is a literal percent; `%c` and incomplete or extra arguments do
not qualify. Call sites use the client's existing sampled source-map resolver.

### Pino

```ts
import pino from "pino";
import { createPinoStream } from "@bind/node";

const logger = pino({ level: "info" }, pino.multistream([
  { stream: process.stdout },
  { stream: createPinoStream() },
]));
logger.child({ component: "checkout" }).info({ orderId, cents }, "order paid");
```

`createPinoStream()` is an in-process Pino `DestinationStream`, either alone
or in `pino.multistream()`. It receives the final JSON log object including
Pino's serializers, redaction, child bindings and message formatting. It is
not a `pino.transport({ target })` worker-thread module. Use `{ messageKey,
levelKey }` when customizing Pino's emitted message and level names.

### Winston

```ts
import winston from "winston";
import { createWinstonStream } from "@bind/node";

const logger = winston.createLogger({
  transports: [new winston.transports.Console()],
});
const stream = createWinstonStream({ logger });
logger.add(new winston.transports.Stream({ stream }));
logger.child({ component: "checkout" }).info("order paid", { orderId, cents });
```

`createWinstonStream({ logger })` is a Node object-mode writable for Winston's
standard Stream transport. Pass the root logger before adding the transport;
configure formats on that logger (not on the Bind Stream transport). The Bind
stream temporarily binds the logger's write and Transform stream boundaries to
retain the origin of diagnostic records across Winston buffering. With Winston
3.19, root format assignment and `logger.configure()` can replace formats
without losing provenance, including when a sibling transport applies
backpressure. Bind leaves the current format and its identity unchanged and
tracks each actual delivery separately from its original info object, so native
Error formatting and reused info objects keep their normal behavior.
Diagnostics still reach the other transports but do not feed back into Bind.
Finishing or closing the logger releases the root binding. A removed transport
retains its binding until its accepted writes drain or it finishes or closes,
even if the root has already finished. Closing the Bind stream releases its
transport bindings. To detach while the logger is active, remove its Stream
transport and end the Bind stream after its pending writes drain.

Capture uses the effective message and metadata after the logger's formats,
with Winston's original level symbol rather than any colored level text. Before
shutting down Bind, finish any pending logging writes, including writes accepted
by removed transports. A bare downstream stream
without the root logger cannot safely distinguish delayed diagnostics from
ordinary records and is not a supported configuration.

Both structured bridges send `{ message, fields }` (omitting `message` when
none is emitted); `fields` retains the logger's merged metadata and bindings,
including any emitted timestamp. Known levels map to OpenTelemetry severity;
unknown levels use `UNSPECIFIED` and retain their emitted level field. They do
not send `tpl` or `callsite`, since neither is known. The SDK supplies the record
clock when enqueuing. A bridge does not wait for network delivery. Capture
errors, including queue rejections, cannot propagate through the bridge, and
bridge capture diagnostics run after the synchronous logger call. Avoid routing
the same message into Bind twice (for instance, a custom logger output that
also forwards to patched `console`). Pino and Winston are optional application
libraries; the SDK has no runtime dependency on either.

The runnable loopback-only fixture applications are in `examples/`. `npm test`
runs all three against the scripted fake gateway, including ESM and CommonJS
package entry points and TypeScript consumer checks.
