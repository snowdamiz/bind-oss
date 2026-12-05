import pino from "pino";
import { pinoHttp } from "pino-http";
import winston from "winston";
import { once } from "node:events";
import type { RequestListener } from "node:http";

export function loggers(pinoStream: pino.DestinationStream, winstonStream: (logger: winston.Logger) => NodeJS.WritableStream) {
  const p = pino({ base: { component: "shop" } }, pinoStream);
  const w = winston.createLogger({ level: "info", format: winston.format.json() });
  w.add(new winston.transports.Stream({ stream: winstonStream(w) }));
  const middleware = pinoHttp({
    logger: p,
    serializers: {
      req: (req: { method: string; url: string }) => ({ method: req.method, url: req.url }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode })
    },
    customSuccessMessage: () => "shop HTTP completed",
    customErrorMessage: () => "shop HTTP completed",
    customLogLevel: () => "info"
  });
  const request: RequestListener = (req, res) => { middleware(req, res); };
  return {
    p, w, request,
    async close() {
      const finished = once(w, "finish");
      w.end();
      await finished;
    }
  };
}
