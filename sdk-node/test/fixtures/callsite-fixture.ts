import type { Logger } from "../../src/index.js";

// Loaded natively from the TypeScript-compiled .js fixture, outside Vitest's
// module runner: the generated positions must match the deployed .js.map.
export class CheckoutService {
  complete(logger: Logger, orderId: string, cents: number): void {
    logger.info`order ${orderId} paid ${cents}`;
  }

  emitPaid(logger: Logger, orderId: string, cents: number): void {
    logger.info("order.paid", { orderId, cents });
  }
}

export function emitWireRecords(logger: Logger): void {
  const orderId = "ord_e2e_1";
  const cents = 1299;
  logger.info`order ${orderId} paid ${cents} in ${42}ms`;
  logger.info("order.paid", { orderId, cents, currency: "USD", retry: false });
}
export function emitConsoleRecord(target: Pick<Console, "log">): void {
  target.log("count %d", 3);
}
