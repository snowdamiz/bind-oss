import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { Console } from "node:console";
import { once } from "node:events";
import { createRequire } from "node:module";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import pino from "pino";
import winston from "winston";
import Transport from "winston-transport";
import { describe, it } from "vitest";
import {
  createClient, createPinoStream, createWinstonStream, init, patchConsole, Severity, shutdown,
  type TransportError,
  type BindClient,
} from "../src/index.js";
import { FakeIngestServer } from "./fake-server.js";

const run = promisify(execFile);
const examplePath = fileURLToPath(new URL("../../examples/", import.meta.url));
const require = createRequire(import.meta.url);

function localConsole() {
  let text = "";
  const sink = new Writable({ write(chunk: Buffer, _encoding, callback) {
    text += chunk.toString();
    callback();
  } });
  return { target: new Console(sink, sink), output: () => text };
}

function fixtureClient(endpoint: string, extra: Parameters<typeof createClient>[0] = {}) {
  return createClient({ key: "fixture-only", endpoint, envSource: {}, flushIntervalMs: 60_000, ...extra });
}

function records(server: FakeIngestServer) {
  return server.requests.flatMap(request => request.envelope.records);
}

function attachWinston(logger: winston.Logger, client?: BindClient): Writable {
  const stream = createWinstonStream({ logger, client });
  logger.add(new winston.transports.Stream({ stream }));
  return stream;
}

async function finishWinston(logger: winston.Logger) {
  const finished = once(logger, "finish");
  logger.end();
  await finished;
}

describe("logging route example apps (published entry points)", () => {
  it("delivers each example through the gzip batch transport, retaining normal local output", async () => {
    const server = new FakeIngestServer();
    const url = await server.start();
    try {
      const consoleApp = await run(process.execPath, [examplePath + "console.mjs", url]);
      const pinoApp = await run(process.execPath, [examplePath + "pino.mjs", url]);
      const winstonApp = await run(process.execPath, [examplePath + "winston.cjs", url]);
      assert.match(consoleApp.stdout, /order order-42 paid 50%\noutside capture/);
      assert.match(consoleApp.stderr, /prebuilt 42/);
      assert.match(consoleApp.stderr, /checkout failed/);
      assert.match(pinoApp.stdout, /order order-42 paid/);
      assert.match(winstonApp.stdout, /order order-42 paid/);
      assert.equal(server.requests.length, 3);
      for (const request of server.requests) {
        assert.equal(request.method, "POST");
        assert.equal(request.url, "/v1/batch");
        assert.equal(request.headers.authorization, "Bearer fixture-only");
        assert.equal(request.headers["content-encoding"], "gzip");
        assert.equal(request.envelope.env, "test");
      }
      assert.deepEqual(server.requests.map(r => r.envelope.service), ["console-example", "pino-example", "winston-example"]);
      const emitted = records(server);
      assert.deepEqual(emitted.map(({severity, body, tpl}) => ({severity, body, tpl})), [
        { severity: Severity.INFO, body: { message: "order order-42 paid 50%", args: ["order %s paid %d%%", "order-42", 50] }, tpl: { strings: ["order ", " paid ", "%"], args: ["order-42", 50] } },
        { severity: Severity.WARN, body: "prebuilt 42", tpl: undefined },
        { severity: Severity.ERROR, body: { message: "checkout failed { attempt: 2, retry: false }", args: ["checkout failed", { attempt: 2, retry: false }] }, tpl: undefined },
        { severity: Severity.INFO, body: { message: "order order-42 paid", fields: { time: getTime(emitted[3]?.body), component: "checkout", region: "east", orderId: "order-42", cents: 1299, retry: false } }, tpl: undefined },
        { severity: Severity.ERROR, body: { message: "checkout failed", fields: { time: getTime(emitted[4]?.body), component: "checkout", region: "west", orderId: "order-42", attempt: 2 } }, tpl: undefined },
        { severity: Severity.INFO, body: { message: "order order-42 paid", fields: { component: "checkout", region: "west", orderId: "order-42", cents: 1299, retry: false } }, tpl: undefined },
        { severity: Severity.WARN, body: { message: "checkout retry", fields: { component: "checkout", region: "west", orderId: "order-42", attempt: 2 } }, tpl: undefined },
      ]);
      assert.ok(emitted.slice(3).every(r => r.callsite === undefined));
    } finally {
      await server.close();
    }
  });
});

function getTime(body: unknown): number {
  assert.ok(body && typeof body === "object" && "fields" in body);
  const fields = body.fields;
  assert.ok(fields && typeof fields === "object" && "time" in fields);
  assert.ok(typeof fields.time === "number" && Number.isSafeInteger(fields.time) && fields.time > 0);
  return fields.time;
}

describe("console bridge", () => {
  it("shares the exact patch and restores original identities across actual ESM and CJS entry points", async () => {
    const server = new FakeIngestServer();
    const endpoint = await server.start();
    try {
      const fixture = fileURLToPath(new URL("../../test/fixtures/mixed-package.mjs", import.meta.url));
      await run(process.execPath, [fixture, endpoint]);
      assert.deepEqual(server.requests.map(r => [r.envelope.service, r.envelope.records.map(value => value.body)]), [
        ["mixed-esm", ["ESM first"]], ["mixed-cjs", ["CJS first"]],
      ]);
    } finally { await server.close(); }
  });

  it("snapshots ordinary console arguments without invoking getters, toJSON, inspect hooks or Proxy traps again", async () => {
    const server = new FakeIngestServer();
    const client = fixtureClient(await server.start());
    const baseline = localConsole();
    const captured = localConsole();
    let getters = 0, json = 0, inspect = 0, traps = 0;
    const data = { get observed() { getters++; return 1; }, toJSON() { json++; return { observed: 1 }; } };
    const nested = { get deep() { getters++; return "fixture"; } };
    const array = [0];
    Object.defineProperty(array, "0", { get() { getters++; return 1; }, enumerable: true });
    const custom = { [Symbol.for("nodejs.util.inspect.custom")]() { inspect++; return "custom output"; } };
    const proxy = new Proxy({ plain: true }, {
      get(target, property, receiver) { traps++; return Reflect.get(target, property, receiver); },
      ownKeys(target) { traps++; return Reflect.ownKeys(target); },
      getOwnPropertyDescriptor(target, property) { traps++; return Reflect.getOwnPropertyDescriptor(target, property); },
      getPrototypeOf(target) { traps++; return Reflect.getPrototypeOf(target); },
    });
    function writeLogs(target: Console) {
      target.log(data);
      target.log({ nested, array });
      target.log(custom);
      target.log(proxy);
      target.log("json %j", data); // Native formatting may call toJSON once.
    }
    try {
      writeLogs(baseline.target);
      const counts = { getters, json, inspect, traps };
      assert.equal(getters, 0);
      assert.equal(json, 1);
      assert.equal(inspect, 1);
      getters = json = inspect = traps = 0;
      const restore = patchConsole({ client, target: captured.target });
      try { writeLogs(captured.target); } finally { restore(); }
      assert.equal(captured.output(), baseline.output());
      assert.deepEqual({ getters, json, inspect, traps }, counts);
      await client.flush();
      const all = records(server);
      assert.equal(all.length, 5);
      assert.deepEqual(all[0]?.body, { message: "{ observed: '[Getter]', toJSON: '[Function: toJSON]' }", args: [{ observed: "[Getter]", toJSON: "[Function: toJSON]" }] });
      assert.deepEqual(all[1]?.body, { message: "{ nested: { deep: '[Getter]' }, array: [ '[Getter]' ] }", args: [{ nested: { deep: "[Getter]" }, array: ["[Getter]"] }] });
      assert.deepEqual(all[3]?.body, { message: "[Proxy]", args: ["[Proxy]"] });
      assert.deepEqual(all[4]?.tpl, { strings: ["json ", ""], args: [{ observed: "[Getter]", toJSON: "[Function: toJSON]" }] });
    } finally { await client.shutdown(); await server.close(); }
  });

  it("captures native control methods only through their delegated log methods, once per output", async () => {
    const server = new FakeIngestServer();
    const client = fixtureClient(await server.start());
    const { target, output } = localConsole();
    const originalCount = target.count;
    const originalGroup = target.group;
    const originalAssert = target.assert;
    const restore = patchConsole({ client, target });
    try {
      assert.equal(target.count, originalCount);
      assert.equal(target.group, originalGroup);
      assert.equal(target.assert, originalAssert);
      target.count("fixture");
      target.group("heading"); target.groupEnd();
      target.assert(false, "assertion");
      await client.flush();
      assert.deepEqual(records(server).map(r => r.body), ["fixture: 1", "heading", "Assertion failed: assertion"]);
      assert.match(output(), /fixture: 1/);
      assert.match(output(), /heading/);
      assert.match(output(), /Assertion failed: assertion/);
    } finally { restore(); await client.shutdown(); await server.close(); }
  });

  it("is opt-in, idempotent, samples call sites, and preserves original/mocked methods and argument behavior", async () => {
    const server = new FakeIngestServer();
    const client = fixtureClient(await server.start());
    const { target, output } = localConsole();
    const methods = [target.log, target.info, target.debug, target.warn, target.error, target.trace];
    // A mock installed before patch gets exact arguments and receiver.
    const originalWarn = target.warn;
    const received: unknown[][] = [];
    target.warn = function (...args: unknown[]) {
      assert.equal(this, target);
      received.push(args);
      originalWarn.apply(this, args);
    };
    const mock = target.warn;
    const descriptor = Object.getOwnPropertyDescriptor(target, "warn");
    const restore = patchConsole({ client, target });
    try {
      assert.equal(patchConsole({ target, client }), restore);
      const { emitConsoleRecord } = require("./fixtures/callsite-fixture.js");
      emitConsoleRecord(target);
      target.log("incomplete %s %d", "one");
      target.info("extra %s", "one", 2);
      const payload = { attempt: 2 };
      target.warn("warning", payload);
      assert.equal(received[0]?.[1], payload);
      target.debug({ debug: true });
      target.error("error");
      target.trace("trace"); // The original can delegate to .error; capture once.
      const wrapper = target.log;
      const replacement = () => {};
      target.info = replacement;
      restore();
      restore();
      assert.equal(target.log, methods[0]);
      assert.equal(target.info, replacement);
      assert.equal(target.debug, methods[2]);
      assert.equal(target.warn, mock);
      assert.deepEqual(Object.getOwnPropertyDescriptor(target, "warn"), descriptor);
      assert.equal(target.error, methods[4]);
      assert.equal(target.trace, methods[5]);
      wrapper("stale wrapper");
      target.log("restored");
      target.info = methods[1] ?? replacement;
      const again = patchConsole({ client, target });
      target.log("patched again");
      again();
      await client.flush();
      const all = records(server);
      assert.equal(all.length, 8);
      assert.deepEqual(all.map(r => r.severity), [9, 9, 9, 13, 5, 17, 1, 9]);
      assert.deepEqual(all[0]?.tpl, { strings: ["count ", ""], args: [3] });
      assert.match(all[0]?.callsite?.file ?? "", /test\/fixtures\/callsite-fixture\.ts$/);
      assert.equal(all[1]?.tpl, undefined);
      assert.equal(all[2]?.tpl, undefined);
      assert.equal(all[3]?.tpl, undefined);
      assert.match(output(), /warning \{ attempt: 2 \}/);
      assert.match(output(), /Trace: trace/);
      assert.match(output(), /stale wrapper\nrestored\npatched again/);
    } finally {
      restore();
      await client.shutdown();
      await server.close();
    }
  });

  it("rolls back a partial patch and preserves console's own thrown errors", () => {
    const { target } = localConsole();
    const original = target.log;
    Object.defineProperty(target, "debug", { configurable: false, writable: false });
    const restore = patchConsole({ target });
    assert.equal(target.log, original);
    restore();
    const { target: another } = localConsole();
    const originalError = new Error("customer console error");
    another.log = () => { throw originalError; };
    const unpatch = patchConsole({ target: another });
    try { assert.throws(() => another.log("customer"), err => err === originalError); }
    finally { unpatch(); }
  });
});

describe("Pino and Winston streams", () => {
  it("maps real levels, uses the emitted message and bindings, preserves typed metadata, and never samples stack traces", async () => {
    const server = new FakeIngestServer();
    const client = fixtureClient(await server.start());
    try {
      const p = pino({ level: "trace", base: null, timestamp: false, messageKey: "text",
        formatters: { level: label => ({ severity: label }) } }, createPinoStream({ client, messageKey: "text", levelKey: "severity" }));
      p.trace("trace"); p.debug("debug"); p.info("info"); p.warn("warn"); p.error("error"); p.fatal("fatal");
      p.info({ event: "object-only", id: 4 });
      const p2 = pino({ level: "trace", base: null, timestamp: false }, createPinoStream({ client }));
      p2.trace("trace"); p2.debug("debug"); p2.info("info"); p2.warn("warn"); p2.error("error"); p2.fatal("fatal");
      const w = winston.createLogger({ level: "silly", format: winston.format.colorize(), transports: [] });
      attachWinston(w, client);
      w.error("error"); w.warn("warn"); w.info("info"); w.http("http"); w.verbose("verbose"); w.debug("debug"); w.silly("silly");
      await finishWinston(w);
      const w2 = winston.createLogger({ levels: winston.config.syslog.levels, level: "debug", transports: [] });
      attachWinston(w2, client);
      w2.log("emerg", "urgent"); w2.log("warning", "warn"); w2.log("notice", { item: 2 });
      await finishWinston(w2);
      await client.flush();
      const all = records(server);
      assert.deepEqual(all.map(r => r.severity), [1,5,9,13,17,21,9,1,5,9,13,17,21,17,13,9,9,5,5,1,21,13,9]);
      assert.deepEqual(all[6]?.body, { fields: { event: "object-only", id: 4 } });
      assert.deepEqual(all[13]?.body, { message: "error", fields: {} });
      assert.deepEqual(all[22]?.body, { fields: { item: 2 } });
      assert.ok(all.every(r => r.tpl === undefined && r.callsite === undefined));
      assert.equal(client.getCallSiteStats().stackCaptures, 0);
    } finally { await client.shutdown(); await server.close(); }
  });

  it("does not recapture a diagnostic written to the same real Winston logger", async () => {
    const server = new FakeIngestServer();
    let logger: winston.Logger | undefined;
    const errors: TransportError[] = [];
    const client = fixtureClient(await server.start(), {
      onError(error) {
        errors.push(error);
        logger?.warn("SDK diagnostic");
      },
    });
    const diagnosticMessages: unknown[] = [];
    const otherOutput = new Writable({ objectMode: true, write(info: unknown, _encoding, callback) {
      if (info && typeof info === "object" && "message" in info) diagnosticMessages.push(info.message);
      callback();
    } });
    try {
      logger = winston.createLogger({
        format: winston.format(info => info)(),
        transports: [],
      });
      attachWinston(logger, client);
      logger.add(new winston.transports.Stream({ stream: otherOutput }));
      logger.info("application", { nested: { get hostile() { throw new Error("getter"); } } });
      await new Promise<void>(resolve => queueMicrotask(resolve));
      await finishWinston(logger);
      await client.flush();
      assert.deepEqual(diagnosticMessages, ["application", "SDK diagnostic"]);
      assert.equal(errors.length, 1);
      assert.equal(client.getStats().totalEnqueued, 1);
      assert.deepEqual(records(server).map(r => r.body), [
        { message: "application", fields: { nested: { hostile: "[Unserializable]" } } },
      ]);
    } finally { await client.shutdown(); await server.close(); }
  });

  it.each([
    { change: "unchanged", reuse: false },
    { change: "reassign", reuse: false },
    { change: "configure", reuse: false },
    { change: "unchanged", reuse: true },
    { change: "reassign", reuse: true },
    { change: "configure", reuse: true },
  ])("preserves diagnostic provenance across a real backpressured Winston sibling ($change, reuse=$reuse)", async ({ change, reuse }) => {
    const server = new FakeIngestServer();
    const endpoint = await server.start();
    const diagnostics: TransportError[] = [];
    const visible: unknown[] = [];
    const repeated = { level: "warn", message: "SDK diagnostic" };
    // Exercise both a new result and the same result object for the two
    // identical messages, even when their input object is also reused.
    const makeFormat = () => {
      const shared = { ...repeated, [Symbol.for("level")]: repeated.level };
      return winston.format(info => reuse && info.message === repeated.message ? shared : { ...info })();
    };
    const logger = winston.createLogger({ format: makeFormat(), transports: [] });
    const originalFormat = logger.format;
    const originalMethods = {
      write: logger.write, _transform: logger._transform, push: logger.push,
      configure: logger.configure, log: logger.log, info: logger.info,
    };
    const descriptors = Object.getOwnPropertyDescriptors(logger);
    const client = fixtureClient(endpoint, {
      onError(error) {
        diagnostics.push(error);
        logger.log(repeated);
      },
    });
    let releaseFirst: (() => void) | undefined;
    const firstVisible = new Promise<void>(resolve => {
      const slowOptions = { highWaterMark: 1, log(info: unknown, callback: () => void) {
        const message = info && typeof info === "object" && "message" in info ? info.message : undefined;
        visible.push(message);
        if (message === "application") {
          releaseFirst = callback;
          resolve();
        } else callback();
      } };
      const slow = new Transport(slowOptions);
      const stream = createWinstonStream({ logger, client });
      const bindTransport = new winston.transports.Stream({ stream });
      logger.add(bindTransport);
      logger.add(slow);
      assert.equal(logger.format, originalFormat);
      const replacement = makeFormat();
      if (change === "reassign") logger.format = replacement;
      if (change === "configure") logger.configure({ format: replacement, transports: [bindTransport, slow] });
      assert.equal(logger.format, change === "unchanged" ? originalFormat : replacement);
    });
    const configuredFormat = logger.format;
    try {
      assert.equal(logger.configure, originalMethods.configure);
      assert.equal(logger.log, originalMethods.log);
      assert.equal(logger.info, originalMethods.info);
      logger.info("application", { nested: { get broken() { throw new Error("fixture getter"); } } });
      await firstVisible;
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.equal(diagnostics.length, 1);
      assert.deepEqual(visible, ["application"]);
      assert.equal(client.getStats().totalEnqueued, 1);
      // Identical body AND reused input object must remain an ordinary log.
      logger.log(repeated);
      logger.child({ component: "fixture" }).info("queued ordinary");
      assert.equal(client.getStats().totalEnqueued, 1);
      assert.ok(releaseFirst);
      releaseFirst(); releaseFirst = undefined;
      await new Promise<void>(resolve => setImmediate(resolve));
      logger.info("later ordinary");
      await finishWinston(logger);
      await client.flush();
      assert.deepEqual(visible, ["application", "SDK diagnostic", "SDK diagnostic", "queued ordinary", "later ordinary"]);
      assert.equal(diagnostics.length, 1);
      assert.deepEqual(records(server).map(r => r.body), [
        { message: "application", fields: { nested: { broken: "[Unserializable]" } } },
        { message: "SDK diagnostic", fields: {} },
        { message: "queued ordinary", fields: { component: "fixture" } },
        { message: "later ordinary", fields: {} },
      ]);
      assert.equal(logger.format, configuredFormat);
      for (const key of ["write", "_transform", "push", "configure", "log", "info"] as const) {
        assert.equal(logger[key], originalMethods[key]);
        assert.deepEqual(Object.getOwnPropertyDescriptor(logger, key), descriptors[key]);
      }
    } finally { releaseFirst?.(); await client.shutdown(); await server.close(); }
  });

  it.each([
    { change: "reassign", proxy: false },
    { change: "configure", proxy: false },
    { change: "reassign", proxy: true },
    { change: "configure", proxy: true },
  ])("preserves provenance when root format changes while diagnostic input is still buffered ($change, proxy=$proxy)", async ({ change, proxy }) => {
    const server = new FakeIngestServer();
    const repeated = { level: "warn", message: "SDK diagnostic" };
    const originalFormatted: unknown[] = [];
    const replacementFormatted: unknown[] = [];
    const visible: unknown[] = [];
    let releaseFirst: (() => void) | undefined;
    let diagnostics = 0;
    let lastVisible: (() => void) | undefined;
    const drained = new Promise<void>(resolve => { lastVisible = resolve; });
    const logger = winston.createLogger({
      format: winston.format(info => { originalFormatted.push(info.message); return { ...info }; })(),
      transports: [],
    });
    const client = fixtureClient(await server.start(), {
      onError() { diagnostics++; logger.log(repeated); },
    });
    const slowOptions = { highWaterMark: 1, log(info: unknown, callback: () => void) {
      const message = info && typeof info === "object" && "message" in info ? info.message : undefined;
      visible.push(message);
      if (message === "application") releaseFirst = callback;
      else {
        callback();
        if (message === "later ordinary") lastVisible?.();
      }
    } };
    const slow = new Transport(slowOptions);
    try {
      const stream = createWinstonStream({ logger, client });
      const bindTransport = new winston.transports.Stream({ stream });
      logger.add(bindTransport);
      logger.add(slow);
      logger.info("application", { nested: { get broken() { throw new Error("fixture getter"); } } });
      // Fill the logger's readable buffer and its writable queue, not just the
      // sibling's highWaterMark. The diagnostic write must await _transform.
      const queued = Array.from({ length: 40 }, (_, i) => `queued ${i}`);
      for (const message of queued) logger.info(message);
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.ok(releaseFirst);
      assert.equal(diagnostics, 1);
      assert.deepEqual(visible, ["application"]);
      assert.equal(client.getStats().totalEnqueued, 1);
      assert.ok(originalFormatted.length < queued.length + 1);
      assert.ok(!originalFormatted.includes(repeated.message));

      const sameResult = { ...repeated, [Symbol.for("level")]: repeated.level };
      let sameMessageCount = 0;
      let descriptorTraps = 0;
      const replacement = winston.format(info => {
        replacementFormatted.push(info.message);
        if (info.message !== repeated.message) return { ...info };
        if (++sameMessageCount === 1 && proxy) {
          return new Proxy(sameResult, {
            ownKeys() { descriptorTraps++; throw new Error("fixture descriptor trap"); },
            getPrototypeOf() { descriptorTraps++; throw new Error("fixture prototype trap"); },
          });
        }
        return sameResult;
      })();
      if (change === "reassign") logger.format = replacement;
      else logger.configure({ format: replacement, transports: [bindTransport, slow] });
      assert.equal(logger.format, replacement);
      logger.log(repeated);
      logger.info("later ordinary");
      releaseFirst(); releaseFirst = undefined;
      await drained;
      await finishWinston(logger);
      await client.flush();
      assert.equal(logger.format, replacement);
      assert.deepEqual(replacementFormatted.filter(message => message === repeated.message), [repeated.message, repeated.message]);
      assert.deepEqual(visible, ["application", ...queued, repeated.message, repeated.message, "later ordinary"]);
      assert.deepEqual(records(server).map(r => r.body), [
        { message: "application", fields: { nested: { broken: "[Unserializable]" } } },
        ...[...queued, repeated.message, "later ordinary"].map(message => ({ message, fields: {} })),
      ]);
      assert.equal(diagnostics, 1);
      assert.equal(descriptorTraps, 0);
      stream.end();
    } finally { releaseFirst?.(); await client.shutdown(); await server.close(); }
  });

  it.each([
    { printf: false, buffered: false },
    { printf: true, buffered: false },
    { printf: false, buffered: true },
    { printf: true, buffered: true },
  ])("preserves native Winston Error delivery ($printf, buffered=$buffered)", async ({ printf, buffered }) => {
    const server = new FakeIngestServer();
    const endpoint = await server.start();
    try {
      for (const attached of [false, true]) {
        const diagnostic = new Error("fixture diagnostic", { cause: new Error("fixture cause") });
        const ordinary = new Error("ordinary error");
        const diagnosticStack = diagnostic.stack;
        const ordinaryStack = ordinary.stack;
        const errors = winston.format.errors({ stack: true, cause: true });
        const format = printf ? winston.format.combine(errors, winston.format.printf(info => {
          if (info.level !== "error") return String(info.message);
          assert.ok(typeof info.stack === "string");
          return info.stack.split("\n")[0] ?? "";
        })) : errors;
        const logger = winston.createLogger({ format, transports: [] });
        const originalEmit = logger.emit;
        const originalPipe = logger.pipe;
        let diagnostics = 0;
        let callbackCount = 0;
        const client = fixtureClient(endpoint, {
          service: attached ? "attached" : "plain",
          onError() { diagnostics++; logger.error(diagnostic); },
        });
        const visible: unknown[] = [];
        const stream = attached ? createWinstonStream({ logger, client }) : new Writable({
          objectMode: true, write(_info, _encoding, callback) { callback(); },
        });
        const transport = new winston.transports.Stream({ stream });
        const originalWrite = transport.write;
        const originalLog = transport.log;
        const local = new Writable({ objectMode: true, write(info: unknown, _encoding, callback) {
          assert.ok(info && typeof info === "object");
          visible.push({
            message: Reflect.get(info, "message"),
            stack: Reflect.get(info, "stack"),
            printed: Reflect.get(info, Symbol.for("message")),
          });
          callback();
        } });
        try {
          logger.add(transport);
          logger.add(new winston.transports.Stream({ stream: local }));
          if (buffered) { logger.cork(); transport.cork(); stream.cork(); }
          logger.info("application");
          createPinoStream({ client }).write("malformed fixture line");
          await new Promise<void>(resolve => setImmediate(resolve));
          assert.equal(diagnostics, 1);
          logger.error(ordinary);
          logger.write({ level: "info", message: "later ordinary" }, () => { callbackCount++; });
          if (buffered) { logger.uncork(); transport.uncork(); stream.uncork(); }
          await new Promise<void>(resolve => setImmediate(resolve));
          await finishWinston(logger);
          await client.flush();
          assert.equal(callbackCount, 1);
          assert.equal(diagnostics, 1);
          assert.deepEqual(visible, [
            { message: "application", stack: undefined, printed: printf ? "application" : undefined },
            { message: "fixture diagnostic", stack: diagnosticStack, printed: printf ? "Error: fixture diagnostic" : "fixture diagnostic" },
            { message: "ordinary error", stack: ordinaryStack, printed: printf ? "Error: ordinary error" : "ordinary error" },
            { message: "later ordinary", stack: undefined, printed: printf ? "later ordinary" : undefined },
          ]);
          assert.equal(logger.format, format);
          assert.equal(logger.emit, originalEmit);
          assert.equal(logger.pipe, originalPipe);
          assert.equal(transport.write, originalWrite);
          assert.equal(transport.log, originalLog);
          if (attached) {
            assert.deepEqual(records(server).map(r => r.body), [
              { message: "application", fields: {} },
              { message: "ordinary error", fields: { stack: ordinaryStack } },
              { message: "later ordinary", fields: {} },
            ]);
          }
        } finally { await client.shutdown(); }
      }
    } finally { await server.close(); }
  });

  it.each(["before", "after"])("retains accepted detached Winston writes until drain %s root finish", async (drain) => {
    const server = new FakeIngestServer();
    const endpoint = await server.start();
    const messageOf = (info: unknown) => {
      assert.ok(info && typeof info === "object" && "message" in info);
      return info.message;
    };
    try {
      for (const attached of [false, true]) {
        const format = winston.format(info => info)();
        const logger = winston.createLogger({ format, transports: [] });
        const rootKeys = ["write", "_transform", "push", "emit", "pipe"] as const;
        const rootMethods = rootKeys.map(key => logger[key]);
        const rootDescriptors = rootKeys.map(key => Object.getOwnPropertyDescriptor(logger, key));
        const repeated = { level: "warn", message: "same" };
        let diagnostics = 0;
        const client = fixtureClient(endpoint, {
          service: attached ? "attached" : "plain",
          onError() { diagnostics++; logger.log(repeated); },
        });
        const local: unknown[] = [];
        const oldDelivered: unknown[] = [];
        const stream = attached ? createWinstonStream({ logger, client }) : new Writable({
          objectMode: true, write(_info, _encoding, callback) { callback(); },
        });
        const old = new winston.transports.Stream({ stream });
        const current = new winston.transports.Stream({ stream });
        const methods = [old, current].map(transport => ({
          write: transport.write, log: transport.log,
          writeDescriptor: Object.getOwnPropertyDescriptor(transport, "write"),
          logDescriptor: Object.getOwnPropertyDescriptor(transport, "log"),
        }));
        const sibling = new winston.transports.Stream({ stream: new Writable({
          objectMode: true, write(info: unknown, _encoding, callback) { local.push(messageOf(info)); callback(); },
        }) });
        old.on("logged", (info: unknown) => oldDelivered.push(info));
        const assertRestored = (transport: typeof old, index: number) => {
          const original = methods[index];
          assert.ok(original);
          assert.equal(transport.write, original.write);
          assert.equal(transport.log, original.log);
          assert.deepEqual(Object.getOwnPropertyDescriptor(transport, "write"), original.writeDescriptor);
          assert.deepEqual(Object.getOwnPropertyDescriptor(transport, "log"), original.logDescriptor);
        };
        try {
          logger.add(old); logger.add(sibling); old.cork();
          logger.info("first");
          createPinoStream({ client }).write("malformed fixture");
          await new Promise<void>(resolve => setImmediate(resolve));
          logger.log(repeated);
          assert.equal(diagnostics, 1);
          assert.deepEqual(local, ["first", "same", "same"]);
          assert.equal(old.writableLength, 3);
          logger.configure({ format, transports: [current, sibling] });
          logger.info("new ordinary");
          if (drain === "after") await finishWinston(logger);
          assert.equal(old.writableLength, 3);
          const oldStillBound = old.write !== methods[0]?.write && old.log !== methods[0]?.log;
          if (drain === "after") {
            assert.deepEqual(rootKeys.map(key => logger[key]), rootMethods);
            assert.deepEqual(rootKeys.map(key => Object.getOwnPropertyDescriptor(logger, key)), rootDescriptors);
            assertRestored(current, 1);
          }
          old.uncork();
          await new Promise<void>(resolve => setImmediate(resolve));
          assert.equal(old.writableLength, 0);
          assertRestored(old, 0);
          if (drain === "before") await finishWinston(logger);
          await client.flush();
          assert.equal(diagnostics, 1);
          assert.deepEqual(local, ["first", "same", "same", "new ordinary"]);
          assert.deepEqual(oldDelivered.map(messageOf), ["first", "same", "same"]);
          assert.equal(oldDelivered[1], repeated);
          assert.equal(oldDelivered[2], repeated);
          if (attached) {
            assert.deepEqual(records(server).map(r => r.body), [
              { message: "new ordinary", fields: {} },
              { message: "first", fields: {} },
              { message: "same", fields: {} },
            ]);
          }
          assert.equal(oldStillBound, attached);
          assert.equal(logger.format, format);
          assert.deepEqual(rootKeys.map(key => logger[key]), rootMethods);
          assert.deepEqual(rootKeys.map(key => Object.getOwnPropertyDescriptor(logger, key)), rootDescriptors);
          assertRestored(current, 1);
        } finally { old.uncork(); stream.end(); await client.shutdown(); }
      }
    } finally { await server.close(); }
  });

  it("contains malformed records, hostile values, and throwing diagnostics without recursive console or transport capture", async () => {
    const server = new FakeIngestServer();
    const url = await server.start();
    const errors: TransportError[] = [];
    const { target, output } = localConsole();
    const restore = patchConsole({ target });
    const p = createPinoStream();
    const logger = winston.createLogger({ transports: [] });
    const w = attachWinston(logger);
    try {
      target.log("before init");
      p.write("malformed before init");
      const client = init({ key: "fixture-only", endpoint: url, envSource: {}, maxRetries: 0,
        onError(error) {
          errors.push(error);
          target.error("diagnostic");
          p.write('{"level":50,"msg":"diagnostic"}');
          throw new Error("diagnostic callback");
        },
      });
      assert.doesNotThrow(() => p.write("malformed"));
      const hostile = { level: "warn", message: "hostile", get value() { throw new Error("getter"); } };
      w.write(hostile);
      target.log("ok %s", "value");
      assert.equal(client.getStats().totalEnqueued, 2);
      await client.flush();
      assert.deepEqual(records(server)[0]?.body, { message: "hostile", fields: { value: "[Unserializable]" } });
      assert.equal(records(server).length, 2);
      server.enqueueResponse({ status: 500 });
      p.write('{"level":30,"msg":"failed send"}');
      await client.flush();
      assert.equal(client.getStats().totalEnqueued, 3);
      assert.equal(client.getStats().queuedRecords, 0);
      assert.equal(records(server).length, 3);
      assert.ok(errors.some(e => e.code === "capture_error"));
      assert.ok(errors.some(e => e.code === "http_error"));
      assert.match(output(), /diagnostic/);
      await shutdown();
      target.log("after shutdown");
      p.write('{"level":30,"msg":"after shutdown"}');
      w.write({ level: "info", message: "after shutdown" });
      assert.equal(records(server).length, 3);
    } finally { restore(); await finishWinston(logger); w.end(); await shutdown(); await server.close(); }
  });
});
