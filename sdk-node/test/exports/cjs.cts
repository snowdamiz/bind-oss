import bind = require("@bind/node");
import pino = require("pino");
import winston = require("winston");

const client = bind.createClient();
const restore = bind.patchConsole({ client });
const p = pino({ level: "info" }, bind.createPinoStream({ client }));
const w = winston.createLogger({ transports: [] });
w.add(new winston.transports.Stream({ stream: bind.createWinstonStream({ logger: w, client }) }));
p.info("fixture");
w.info("fixture");
restore();
