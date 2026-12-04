#!/usr/bin/env python3
"""Run the real Vapor executable against a disposable local HTTP gateway."""
import gzip
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import uuid


def require(condition, message):
    if not condition:
        raise AssertionError(message)


class Gateway(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            require(self.path == "/v1/batch", self.path)
            require(self.headers.get("Authorization") == "Bearer bind-vapor-fixture", "fixture key")
            require(self.headers.get("Content-Encoding") == "gzip", "gzip encoding")
            require(self.headers.get("Content-Type") == "application/json", "JSON content type")
            raw = self.rfile.read(int(self.headers["Content-Length"]))
            envelope = json.loads(gzip.decompress(raw))
            require(envelope["service"] == "vapor-example", "service")
            require(envelope["env"] == "fixture" and envelope["release"] == "local", "envelope identity")
            uuid.UUID(envelope["batch_id"])
            self.server.batches.append(envelope)
        except Exception as exc:
            self.server.errors.append(str(exc))
            self.send_error(400)
            return
        self.send_response(200)
        self.send_header("Content-Length", "0")
        self.end_headers()


def verify(executable):
    with ThreadingHTTPServer(("127.0.0.1", 0), Gateway) as gateway:
        gateway.batches = []
        gateway.errors = []
        worker = threading.Thread(target=gateway.serve_forever, daemon=True)
        worker.start()
        try:
            with tempfile.TemporaryDirectory(prefix="bind-vapor-fixture-") as scratch:
                env = {key: os.environ[key] for key in ("PATH", "LD_LIBRARY_PATH", "DYLD_LIBRARY_PATH")
                       if key in os.environ}
                env.update(HOME=scratch, TMPDIR=scratch, NO_PROXY="127.0.0.1", no_proxy="127.0.0.1")
                subprocess.run([str(executable), "--fixture", str(gateway.server_port)],
                               cwd=scratch, env=env, check=True, timeout=60)
        finally:
            gateway.shutdown()
            worker.join()
        require(not gateway.errors, gateway.errors)
        records = [record for batch in gateway.batches for record in batch["records"]]

    require(len({batch["batch_id"] for batch in gateway.batches}) == len(gateway.batches), "duplicate batches")
    require(all(not batch.get("dropped") for batch in gateway.batches), "dropped records")
    require(all("tpl" not in record for record in records), "fabricated template")
    require(not any(record["body"] == "fixture filtered" for record in records), "threshold leak")

    def only(body):
        hits = [record for record in records if record["body"] == body]
        require(len(hits) == 1, f"expected exactly one {body!r}, got {hits!r}")
        return hits[0]

    route = only("GET /fixture")
    require(route["severity"] == 9, route)
    require(route["attrs"]["request-id"] == "fixture-request", route)
    require(route["attrs"]["swift-log.source"] == "Vapor", route)
    require(route["callsite"]["file"] == "Vapor/RouteLoggingMiddleware.swift", route)
    require(route["callsite"]["function"] == "respond(to:chainingTo:)", route)
    require(route["callsite"]["line"] == 14, route)

    order = only("order 42 paid")
    require(order["severity"] == 10, order)
    attrs = order["attrs"]
    require(attrs["request-id"] == "fixture-request", order)
    require(attrs["component"] == "checkout" and attrs["collision"] == "call", order)
    require(attrs["amount"] == "1999" and attrs["swift-log.source"] == "fixture.checkout", order)
    require(attrs["swift-log.label"] == route["attrs"]["swift-log.label"], order)
    source = Path(__file__).parent / "Sources/BindVaporExample/main.swift"
    expected_line, = (i for i, line in enumerate(source.read_text().splitlines(), 1)
                      if 'logger.notice("order ' in line)
    require(order["callsite"] == {
        "file": "BindVaporExample/main.swift", "function": "order(_:)", "line": expected_line
    }, order)
    print(f"PASS: {len(records)} records in {len(gateway.batches)} gzip HTTP batch(es)")
    print(json.dumps({"vapor": route, "application": order}, indent=2, sort_keys=True))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: verify.py <path-to-BindVaporExample>")
    verify(Path(sys.argv[1]).resolve())
