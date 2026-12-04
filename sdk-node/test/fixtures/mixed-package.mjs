import assert from 'node:assert/strict';
import { Console } from 'node:console';
import { createRequire } from 'node:module';
import { Writable } from 'node:stream';
import * as esm from '@bind/node';

const cjs = createRequire(import.meta.url)('@bind/node');
const methods = ['log', 'info', 'debug', 'warn', 'error', 'trace'];
const options = { key: 'fixture-only', endpoint: process.argv[2], envSource: {}, flushIntervalMs: 60_000 };
const a = esm.createClient({ ...options, service: 'mixed-esm' });
const b = cjs.createClient({ ...options, service: 'mixed-cjs' });
try {
  const sink = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  const target = new Console(sink, sink);
  const originals = methods.map(name => target[name]);
  for (const [first, second, firstClient, secondClient, message] of [
    [esm, cjs, a, b, 'ESM first'], [cjs, esm, b, a, 'CJS first'],
  ]) {
    const undoA = first.patchConsole({ target, client: firstClient });
    const undoB = second.patchConsole({ target, client: secondClient });
    try {
      assert.equal(undoA, undoB);
      target.log(message);
    } finally {
      undoA();
      undoB();
    }
    assert.deepEqual(methods.map(name => target[name]), originals);
    target.log('restored, do not capture');
  }
  await a.flush();
  await b.flush();
  assert.equal(a.getStats().totalEnqueued, 1);
  assert.equal(b.getStats().totalEnqueued, 1);
} finally {
  await a.shutdown();
  await b.shutdown();
}
