# `@bind/node`

Core Node.js transport and client baseline for Bind (`POST /v1/batch`).

## Highlights

- Zero runtime dependencies; dual ESM and CommonJS builds for Node 20+, Bun, and Deno.
- Non-blocking, never-throwing `enqueue()` into a byte-bounded queue with oldest-debug-first eviction and drop-count reporting.
- Automatic flush at 500 records, 256 KiB compressed, or 5 seconds, whichever comes first, with gzip compression (`Content-Encoding: gzip`) or uncompressed JSON (`compression: "none"`).
- Strict retryable status handling (`429`, `502`, `503`, `504`), `Retry-After` (delay-seconds and HTTP-date), exponential backoff with jitter, per-request timeouts, and byte-identical batch payloads and `batch_id` across retries.
- BigInt epoch nanosecond timestamps with zero JavaScript floating-point arithmetic.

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
