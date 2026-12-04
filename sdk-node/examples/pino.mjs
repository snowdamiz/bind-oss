import pino from 'pino';
import { createClient, createPinoStream } from '@bind/node';
import { fixtureOptions } from './fixture-options.cjs';

const client = createClient(fixtureOptions('pino-example'));
const destination = pino.multistream([
  { stream: process.stdout, level: 'trace' },
  { stream: createPinoStream({ client }), level: 'trace' },
]);
const logger = pino({ level: 'trace', base: { component: 'checkout' } }, destination);
try {
  const child = logger.child({ region: 'west', orderId: 'order-42' });
  child.info({ cents: 1299, region: 'east', retry: false }, 'order %s paid', 'order-42');
  child.error({ attempt: 2 }, 'checkout failed');
} finally {
  await client.shutdown();
}
