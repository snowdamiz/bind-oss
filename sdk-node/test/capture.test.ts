import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "vitest";
import {
  createClient,
  flush,
  getClient,
  init,
  log,
  Severity,
  shutdown,
  type BindClient,
  type LogRecordInput,
  type TransportError,
} from "../src/index.js";
import { FakeIngestServer } from "./fake-server.js";

const exactNs = 1_795_636_277_987_654_321n;

describe("Node capture API against the fake ingest gateway", () => {
  let server: FakeIngestServer;
  let client: BindClient;
  let clock: bigint;
  let errors: TransportError[];

  beforeEach(async () => {
    await shutdown(0);
    server = new FakeIngestServer();
    await server.start();
    clock = exactNs;
    errors = [];
    client = init({
      key: "fixture-only",
      endpoint: server.url,
      service: "capture",
      env: "test",
      release: "local",
      envSource: {},
      nowNs: () => clock++,
      callsite: { enabled: false },
      onError: (err) => errors.push(err),
      flushIntervalMs: 60_000,
    });
  });

  afterEach(async () => {
    try {
      await shutdown(1_000);
    } finally {
      await server.close();
    }
  });

  it("keeps cooked literal parts and typed values separate in the gzip envelope", async () => {
    const fields = { nested: [1, false, null], label: "before" };
    const accepted = log.info`order ${"o-42"} paid ${1999}\nactive=${true}; meta=${fields}; ${null}`;
    assert.equal(accepted, true);
    fields.label = "after";
    await flush();

    assert.equal(server.requests.length, 1);
    const request = server.requests[0]!;
    assert.equal(request.method, "POST");
    assert.equal(request.url, "/v1/batch");
    assert.equal(request.headers.authorization, "Bearer fixture-only");
    assert.equal(request.headers["content-encoding"], "gzip");
    assert.equal(request.envelope.service, "capture");
    assert.equal(request.envelope.env, "test");
    assert.equal(request.envelope.release, "local");
    const [record] = request.envelope.records;
    assert.ok(record);
    assert.equal(record.ts, exactNs.toString(10));
    assert.equal(record.severity, Severity.INFO);
    assert.equal(record.body, 'order o-42 paid 1999\nactive=true; meta={"nested":[1,false,null],"label":"before"}; null');
    assert.deepEqual(record.tpl, {
      strings: ["order ", " paid ", "\nactive=", "; meta=", "; ", ""],
      args: ["o-42", 1999, true, { nested: [1, false, null], label: "before" }, null],
    });
    assert.equal("project_id" in record, false);
    assert.equal("observed_ts" in record, false);
  });

  it("preserves the event name and typed structured fields, including nested values", async () => {
    const fields = { orderId: "o-42", cents: 1999, ok: false, items: [1, "2"], meta: { note: null }, event: "wrong" };
    assert.equal(client.log.warn("order.paid", fields), true);
    fields.cents = 0;
    fields.items.push(3);
    await client.flush();
    const record = server.requests[0]!.envelope.records[0]!;
    assert.equal(record.severity, Severity.WARN);
    assert.equal(record.ts, exactNs.toString(10));
    assert.deepEqual(record.tpl, { strings: ["order.paid"], args: [] });
    assert.deepEqual(record.body, {
      event: "order.paid",
      fields: { orderId: "o-42", cents: 1999, ok: false, items: [1, "2"], meta: { note: null }, event: "wrong" },
    });
  });

  it("transmits exact typed capture and metadata with child and per-call precedence", async () => {
    const mappedSite = { file: "src/orders.ts", line: 30, column: 9, function: "placeOrder" };
    const explicitSite = { file: "src/orders.ts", line: 44, column: 7, function: "confirmOrder" };
    const bound = createClient({
      key: "fixture-metadata",
      endpoint: server.url,
      service: "orders",
      env: "test",
      release: "sha-fixture",
      envSource: {},
      compression: "gzip",
      nowNs: () => exactNs,
      flushIntervalMs: 60_000,
      callsite: {
        captureFrame: () => ({
          fileName: "/compiled/orders.js", lineNumber: 4, columnNumber: 2,
          functionName: "placeOrder",
        }),
        resolveSourceMap: () => ({ file: mappedSite.file, line: mappedSite.line, column: mappedSite.column }),
      },
    });
    try {
      const child = bound.log.child({
        attrs: { component: "orders", scope: "root" },
        trace_id: "000000000000000000000000000000ab",
        fields: { region: "eu", duplicate: "root" },
      }).child({
        attrs: { scope: "child", peer: "billing" },
        span_id: "00000000000000cd",
        fields: { duplicate: "child", currency: "EUR" },
      });
      assert.equal(child.info`${false}${0}`, true);
      assert.equal(child.warn("order.confirmed", {
        event: "caller.event", fields: { preserved: true },
        duplicate: "call", cents: 1299, paid: false, nested: [null, 2, "2"],
      }, {
        ts: exactNs + 77n,
        attrs: { scope: "call" },
        trace_id: "000000000000000000000000000000ef",
        span_id: "00000000000000ff",
        callsite: explicitSite,
      }), true);
      await bound.flush();

      assert.equal(server.requests.length, 1);
      const request = server.requests[0]!;
      assert.equal(request.headers.authorization, "Bearer fixture-metadata");
      assert.equal(request.headers["content-encoding"], "gzip");
      assert.equal(request.envelope.service, "orders");
      assert.equal(request.envelope.env, "test");
      assert.equal(request.envelope.release, "sha-fixture");
      assert.deepEqual(request.envelope.records, [
        {
          ts: exactNs.toString(10),
          severity: Severity.INFO,
          body: "false0",
          tpl: { strings: ["", "", ""], args: [false, 0] },
          attrs: { component: "orders", scope: "child", peer: "billing" },
          trace_id: "000000000000000000000000000000ab",
          span_id: "00000000000000cd",
          callsite: mappedSite,
        },
        {
          ts: (exactNs + 77n).toString(10),
          severity: Severity.WARN,
          body: {
            event: "order.confirmed",
            fields: {
              region: "eu", duplicate: "call", currency: "EUR",
              event: "caller.event", fields: { preserved: true },
              cents: 1299, paid: false, nested: [null, 2, "2"],
            },
          },
          tpl: { strings: ["order.confirmed"], args: [] },
          attrs: { component: "orders", scope: "call", peer: "billing" },
          trace_id: "000000000000000000000000000000ef",
          span_id: "00000000000000ff",
          callsite: explicitSite,
        },
      ]);
      assert.equal(bound.getCallSiteStats().stackCaptures, 1);
    } finally {
      await bound.shutdown();
    }
  });

  it("keeps direct enqueue, plain logging, all severity methods and client/default lifecycle compatible", async () => {
    assert.equal(getClient(), client);
    const direct = {
      ts: 42n,
      severity: Severity.DEBUG,
      body: { original: true },
      tpl: { strings: ["", ""], args: [false] },
      callsite: { file: "app.ts", line: 77 },
      attrs: { fixture: "yes" },
    } satisfies LogRecordInput;
    assert.equal(client.enqueue(direct), true);
    assert.equal(log.trace`trace`, true);
    assert.equal(log.debug`debug`, true);
    assert.equal(log.info("plain message"), true);
    assert.equal(log.warn`warn`, true);
    assert.equal(log.error`error`, true);
    assert.equal(log.fatal`fatal`, true);
    await flush();
    const records = server.requests[0]!.envelope.records;
    assert.equal(records.length, 7);
    assert.deepEqual(records[0], { ...direct, ts: "42" });
    assert.deepEqual(records.slice(1).map((record) => record.severity), [
      Severity.TRACE, Severity.DEBUG, Severity.INFO, Severity.WARN, Severity.ERROR, Severity.FATAL,
    ]);
    assert.deepEqual(records[1]?.tpl, { strings: ["trace"], args: [] });
    assert.deepEqual(records[3], {
      ts: (exactNs + 2n).toString(10), severity: Severity.INFO,
      body: { event: "plain message", fields: {} },
      tpl: { strings: ["plain message"], args: [] },
    });

    await shutdown();
    assert.equal(getClient(), undefined);
    assert.equal(log.info`not initialized`, false);
    assert.equal(client.log.info("closed"), false);

    const independent = createClient({
      key: "fixture-independent",
      endpoint: server.url,
      service: "secondary",
      env: "test",
      release: "local",
      envSource: {},
      nowNs: () => exactNs,
      flushIntervalMs: 60_000,
    });
    try {
      assert.equal(independent.log.info`independent`, true);
      assert.equal(log.info("still not initialized"), false);
      await independent.flush();
      assert.equal(server.requests[1]?.envelope.service, "secondary");
    } finally {
      await independent.shutdown();
    }
  });

  it("routes capture through existing record bounds and drop accounting", async () => {
    const bounded = createClient({
      key: "fixture-bounded",
      endpoint: server.url,
      service: "bounded",
      env: "test",
      release: "local",
      envSource: {},
      nowNs: () => exactNs,
      flushIntervalMs: 60_000,
      maxRecordBytes: 512,
      maxQueueBytes: 1024,
    });
    try {
      assert.equal(bounded.log.info`too big ${"x".repeat(1024)}`, false);
      assert.equal(bounded.getStats().totalDropped, 1);
      assert.equal(bounded.log.info`small ${0}`, true);
      await bounded.flush();
      assert.equal(server.requests.length, 1);
      const envelope = server.requests[0]!.envelope;
      assert.equal(envelope.dropped, 1);
      assert.equal(envelope.records.length, 1);
      assert.deepEqual(envelope.records[0]?.tpl, { strings: ["small ", ""], args: [0] });
    } finally {
      await bounded.shutdown();
    }
  });

  it("normalizes unsupported JS values without throwing or poisoning following logs", async () => {
    const bad = { get field(): string { throw new Error("fixture"); } };
    const cyclic: Record<string, unknown> = { value: 7 };
    cyclic.self = cyclic;
    assert.equal(log.info`bad ${bad}`, true);
    assert.equal(log.info("bad.event", bad), true);
    assert.equal(log.info`values ${undefined} ${12345678901234567890n} ${NaN} ${cyclic}`, true);
    await flush();
    const records = server.requests[0]!.envelope.records;
    assert.deepEqual(records[0]?.tpl, {
      strings: ["bad ", ""],
      args: [{ field: "[Unserializable]" }],
    });
    assert.deepEqual(records[1]?.body, { event: "bad.event", fields: { field: "[Unserializable]" } });
    assert.deepEqual(records[2]?.tpl, {
      strings: ["values ", " ", " ", " ", ""],
      args: [null, "12345678901234567890", "NaN", { value: 7, self: "[Circular]" }],
    });
    assert.deepEqual(errors.map((err) => err.code), ["capture_error", "capture_error"]);
  });
});
