# Node shop demo

Run the same synthetic shop funnel with the Bind SDK and with the official OpenTelemetry HTTP log exporter. Both entry points use the same shop routes.

- [sdk.ts](src/sdk.ts) uses `@bind/node`, the patched console, Pino, Winston, and Pino HTTP. The payment callback catches and logs synthetic declines.
- [otlp.ts](src/otlp.ts) uses the official locked OTLP exporter. It keeps the event messages and attributes but does not claim Bind SDK template metadata.
- [release-v1.ts](src/release-v1.ts) logs the order in cents. [release-v2.ts](src/release-v2.ts) changes the wording and reports dollars.

The wrapper passes the original fields to a child logger:

<!-- source: shop-node/src/wrapper.ts -->
```typescript
import { log } from "@bind/node";
import { type Event, fields } from "./shop.js";

export function browse(e: Event): void {
  log.child({ attrs: { component: "catalog" } }).info("shop.browse", fields(e));
}
```

The excerpt comes from the module that the demo builds. See [traffic instructions](../shop-traffic/README.md) for the locked build and both release checks.
