import { log } from "@bind/node";
import { type Event, fields } from "./shop.js";

export function paid(e: Event): void {
  log.info`order ${e.id} paid ${e.cents} cents`;
  log.info("shop.payment", { ...fields(e), cents: e.cents, latency_ms: e.latency_ms });
}
