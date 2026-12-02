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
