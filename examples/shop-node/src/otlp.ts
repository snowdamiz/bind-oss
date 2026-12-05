import { Writable } from "node:stream";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import { config, fields, serve } from "./shop.js";
import { loggers } from "./loggers.js";

const c = config();
const exporter = new OTLPLogExporter({
  url: new URL("/otlp/v1/logs", c.endpoint).href,
  headers: { Authorization: `Bearer ${c.key}` },
});
const provider = new LoggerProvider({
  resource: resourceFromAttributes({
    "service.name": "shop-node",
    "service.version": c.release,
    "deployment.environment.name": c.env
  }),
  processors: [new BatchLogRecordProcessor({ exporter })]
});
const logger = provider.getLogger("shop-node");
function info(body: string, attributes: Record<string, string | number> = {}) {
  logger.emit({ severityNumber: 9, body, attributes });
}
function bridge(line: string) {
  const entry: unknown = JSON.parse(line);
  if (typeof entry !== "object" || entry === null) throw new Error("invalid logger entry");
  const message = "msg" in entry ? entry.msg : "message" in entry ? entry.message : null;
  if (typeof message !== "string") throw new Error("no logger message");
  const attributes: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(entry)) {
    if (key === "msg" || key === "message" || key === "level" || key === "time") continue;
    if (typeof value === "string" || typeof value === "number") attributes[key] = value;
    else if (value !== undefined) attributes[key] = JSON.stringify(value);
  }
  info(message, attributes);
}
const { p, w, request, close } = loggers({ write: bridge }, () => new Writable({
  write(chunk, _encoding, callback) { bridge(String(chunk)); callback(); }
}));
await serve({
  signup(e) { info("shop.signup", fields(e)); },
  browse(e) {
    info("shop.browse", { ...fields(e), component: "catalog" });
    p.child({ component: "catalog" }).info(fields(e), "catalog item viewed");
  },
  checkout(e) {
    info(`checkout ${e.id} amount ${e.cents} cents`);
    w.child({ component: "checkout" }).info("cart checked out", fields(e));
  },
  paid(e) {
    if (c.release === "v1") {
      info(`order ${e.id} paid ${e.cents} cents`);
      info("shop.payment", { ...fields(e), cents: e.cents, latency_ms: e.latency_ms });
    } else {
      info(`payment accepted for order ${e.id}: ${e.cents / 100} dollars`);
      info("shop.payment", { ...fields(e), dollars: e.cents / 100, latency_ms: e.latency_ms });
    }
  },
  failed(e, error) {
    logger.emit({ severityNumber: 17, body: "shop.payment.failed", attributes: {
      ...fields(e), message: error.message, latency_ms: e.latency_ms
    } });
  },
  request,
  async close() {
    await close();
    await provider.shutdown();
  }
});
