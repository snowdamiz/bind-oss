import { init, log, patchConsole, createPinoStream, createWinstonStream, shutdown } from "@bind/node";
import { config, fields, serve } from "./shop.js";
import { loggers } from "./loggers.js";
import { browse } from "./wrapper.js";
import { paid as paidV1 } from "./release-v1.js";
import { paid as paidV2 } from "./release-v2.js";

const c = config();
init({ key: c.key, endpoint: c.endpoint, service: "shop-node", env: c.env, release: c.release });
const restore = patchConsole();
const { p, w, request, close } = loggers(createPinoStream(), logger => createWinstonStream({ logger }));
await serve({
  signup(e) { log.info("shop.signup", fields(e)); },
  browse(e) {
    browse(e);
    p.child({ component: "catalog" }).info(fields(e), "catalog item viewed");
  },
  checkout(e) {
    console.info("checkout %s amount %d cents", e.id, e.cents);
    w.child({ component: "checkout" }).info("cart checked out", fields(e));
  },
  paid: c.release === "v1" ? paidV1 : paidV2,
  failed(e, error) {
    log.error("shop.payment.failed", { ...fields(e), message: error.message, latency_ms: e.latency_ms });
  },
  request,
  async close() {
    await close();
    restore();
    await shutdown();
  }
});
