import { createServer, type RequestListener } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

export type Release = "v1" | "v2";
export type Stage = "signup" | "browse" | "checkout" | "payment";
export interface Event {
  id: string;
  day: string;
  visitor: string;
  sku: string;
  cents: number;
  fail: boolean;
  latency_ms: number;
}
export interface ShopLogs {
  signup(e: Event): void;
  browse(e: Event): void;
  checkout(e: Event): void;
  paid(e: Event): void;
  failed(e: Event, error: Error): void;
  request: RequestListener;
  close(): Promise<void>;
}
export interface Configuration {
  release: Release;
  endpoint: string;
  key: string;
  env: string;
}

export function config(): Configuration {
  const [release, port] = process.argv.slice(2);
  if ((release !== "v1" && release !== "v2") || !port || !/^\d+$/.test(port) ||
      Number(port) < 1 || Number(port) > 65535) {
    throw new Error("usage: <entry> <v1|v2> <local-gateway-port>");
  }
  const endpoint = process.env.SHOP_INGEST_ENDPOINT;
  const key = process.env.SHOP_INGEST_KEY;
  if (endpoint || key) {
    if (!endpoint || !key || new URL(endpoint).protocol !== "https:") {
      throw new Error("explicit staging requires both HTTPS SHOP_INGEST_ENDPOINT and SHOP_INGEST_KEY");
    }
    return { release, endpoint, key, env: "staging" };
  }
  return { release, endpoint: `http://127.0.0.1:${port}`, key: "shop-local-demo", env: "fixture" };
}

function stage(path: string | undefined): Stage | undefined {
  switch (path) {
    case "/signup": return "signup";
    case "/browse": return "browse";
    case "/checkout": return "checkout";
    case "/payment": return "payment";
  }
}

function isEvent(value: unknown): value is Event {
  return typeof value === "object" && value !== null &&
    "id" in value && typeof value.id === "string" &&
    "day" in value && typeof value.day === "string" &&
    "visitor" in value && typeof value.visitor === "string" &&
    "sku" in value && typeof value.sku === "string" &&
    "cents" in value && typeof value.cents === "number" &&
    Number.isSafeInteger(value.cents) && value.cents > 0 && value.cents <= 100000 &&
    "fail" in value && typeof value.fail === "boolean" &&
    "latency_ms" in value && typeof value.latency_ms === "number" &&
    Number.isInteger(value.latency_ms) && value.latency_ms >= 0 && value.latency_ms <= 1000;
}

export async function serve(logs: ShopLogs): Promise<void> {
  const visitors = new Map<string, Stage>();
  const server = createServer(async (req, res) => {
    logs.request(req, res);
    const route = stage(req.url);
    if (req.method !== "POST" || !route) {
      res.writeHead(404).end();
      return;
    }
    try {
      let body = "";
      for await (const chunk of req) body += String(chunk);
      const e: unknown = JSON.parse(body);
      if (!isEvent(e)) {
        res.writeHead(400).end();
        return;
      }
      const previous = visitors.get(e.visitor);
      if (previous !== { signup: undefined, browse: "signup", checkout: "browse", payment: "checkout" }[route]) {
        res.writeHead(409).end();
        return;
      }
      visitors.set(e.visitor, route);
      switch (route) {
        case "signup": logs.signup(e); break;
        case "browse": logs.browse(e); break;
        case "checkout": logs.checkout(e); break;
        case "payment":
          await delay(e.latency_ms);
          try {
            if (e.fail) throw new Error("synthetic payment declined");
            logs.paid(e);
          } catch (error) {
            if (!(error instanceof Error)) throw error;
            logs.failed(e, error);
            res.writeHead(402).end("declined");
            return;
          }
          break;
      }
      res.writeHead(200).end("ok");
    } catch (error) {
      process.stderr.write(`Shop request failed: ${String(error)}\n`);
      res.writeHead(500).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no shop address");
  process.stdout.write(`SHOP_PORT=${address.port}\n`);
  try {
    process.stdin.resume();
    await once(process.stdin, "end");
  } finally {
    server.close();
    await once(server, "close");
    await logs.close();
  }
}

export function fields(e: Event) {
  return { event_id: e.id, day: e.day, visitor: e.visitor, sku: e.sku };
}
