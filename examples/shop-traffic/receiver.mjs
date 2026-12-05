// Disposable loopback receiver for ordinary SDK and official OTLP exports.
import { createServer } from "node:http";
import { gunzipSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const [capturePath, errorsPath] = process.argv.slice(2);
const captured = [];
const errors = [];
const server = createServer(async (request, response) => {
  try {
    assert.equal(request.method, "POST");
    assert.equal(request.headers.authorization, "Bearer shop-local-demo");
    assert.ok(["/v1/batch", "/otlp/v1/logs"].includes(request.url), request.url);
    assert.ok(request.headers["content-type"]?.startsWith("application/json"), "JSON body");
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const wire = Buffer.concat(chunks);
    const raw = request.headers["content-encoding"] === "gzip" ? gunzipSync(wire) : wire;
    const envelope = JSON.parse(raw.toString("utf8"));
    if (request.url === "/v1/batch") {
      assert.equal(request.headers["content-encoding"], "gzip", "SDK gzip");
      assert.equal(envelope.env, "fixture");
      assert.ok(!envelope.dropped, "SDK dropped records");
    }
    captured.push({
      path: request.url,
      framing: {
        http_version: request.httpVersion,
        content_length: request.headers["content-length"] ?? null,
        transfer_encoding: request.headers["transfer-encoding"] ?? null,
        content_encoding: request.headers["content-encoding"] ?? null,
        content_type: request.headers["content-type"],
        body_bytes: wire.length
      },
      wire_body_base64: wire.toString("base64"),
      envelope
    });
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(request.url === "/otlp/v1/logs" ? "{}" : "");
  } catch (error) {
    errors.push(String(error));
    response.writeHead(400).end();
  }
});

server.listen(0, "127.0.0.1", () => {
  console.log(`GATEWAY_PORT=${server.address().port}`);
});
process.stdin.resume();
process.stdin.on("end", () => {
  server.close(() => {
    writeFileSync(capturePath, JSON.stringify(captured, null, 2) + "\n");
    writeFileSync(errorsPath, JSON.stringify(errors, null, 2) + "\n");
  });
});
