import { log } from "@bind/node";
import { type Event, fields } from "./shop.js";

export function browse(e: Event): void {
  log.child({ attrs: { component: "catalog" } }).info("shop.browse", fields(e));
}
