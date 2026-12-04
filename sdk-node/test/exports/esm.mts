import { createClient, createPinoStream, createWinstonStream, patchConsole } from "@bind/node";
import pino from "pino";
import winston from "winston";

const client = createClient();
const restore = patchConsole({ client });
const p = pino({ level: "info" }, createPinoStream({ client }));
const w = winston.createLogger({ transports: [] });
w.add(new winston.transports.Stream({ stream: createWinstonStream({ logger: w, client }) }));
p.info("fixture");
w.info("fixture");
restore();
