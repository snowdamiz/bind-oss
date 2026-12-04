const winston = require('winston');
const { createClient, createWinstonStream } = require('@bind/node');
const { fixtureOptions } = require('./fixture-options.cjs');
const { once } = require('node:events');

async function main() {
  const client = createClient(fixtureOptions('winston-example'));
  const logger = winston.createLogger({
    level: 'silly',
    defaultMeta: { component: 'checkout' },
    format: winston.format.combine(winston.format.splat(), winston.format.json()),
    transports: [
      new winston.transports.Console(),
    ],
  });
  logger.add(new winston.transports.Stream({ stream: createWinstonStream({ logger, client }) }));
  try {
    const child = logger.child({ region: 'west', orderId: 'order-42' });
    child.info('order %s paid', 'order-42', { cents: 1299, retry: false });
    child.warn('checkout retry', { attempt: 2 });
  } finally {
    const finished = once(logger, 'finish');
    logger.end();
    await finished;
    await client.shutdown();
  }
}

main().catch(error => { process.stderr.write(`${error}\n`); process.exitCode = 1; });
