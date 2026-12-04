import { fixtureOptions } from './fixture-options.cjs';

const original = console.log;
const { init, patchConsole, shutdown } = await import('@bind/node');
if (console.log !== original) throw new Error('Import patched console');
init(fixtureOptions('console-example'));
const restore = patchConsole();
try {
  console.log('order %s paid %d%%', 'order-42', 50);
  console.warn(`prebuilt ${42}`);
  console.error('checkout failed', { attempt: 2, retry: false });
} finally {
  restore();
  if (console.log !== original) throw new Error('Console method was not restored');
  console.log('outside capture');
  await shutdown();
}
