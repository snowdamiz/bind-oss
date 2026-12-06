import { log } from "@bind/node";
import { type Event, fields } from "./shop.js";

export function paid(e: Event): void {
  log.info`payment accepted for order ${e.id}: ${e.cents / 100} dollars`;
  log.info("shop.payment", { ...fields(e), dollars: e.cents / 100, latency_ms: e.latency_ms });
}
