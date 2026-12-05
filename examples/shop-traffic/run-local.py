#!/usr/bin/env python3
"""Replay owned synthetic traffic through actual demo processes and receive their public SDK/OTLP requests."""
import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import queue
import random
import subprocess
import threading
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
KEY = "shop-local-demo"
SEED = 1931
INTERVAL = 0.12
STAGES = ("signup", "browse", "checkout", "payment")


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def encode(value):
    return (json.dumps(value, sort_keys=True, indent=2) + "\n").encode()


def events(seed):
    rng = random.Random(seed)
    result = []
    for service in ("shop-node", "shop-swift"):
        for release, days in (("v1", ("2026-01-01", "2026-01-02")),
                              ("v2", ("2026-01-03", "2026-01-04"))):
            for day in days:
                for index in range(8):
                    visitor = f"{service}-{day}-{index}"
                    cents = rng.choice((599, 1299, 2499, 3999))
                    sku = rng.choice(("demo-mug", "demo-book", "demo-pen"))
                    # Keep an ordinary baseline, plus three consecutive simulated declines
                    # in the second release. Later payments also deliberately sleep longer.
                    burst = release == "v2" and day == days[0] and 2 <= index <= 4
                    browses = index < 6 or rng.randrange(2) == 0
                    checks_out = browses and (index < 5 or rng.randrange(2) == 0)
                    pays = checks_out and (index < 5 or rng.randrange(2) == 0)
                    fail = burst or (index == 0 and day == days[0])
                    for stage, present in zip(STAGES, (True, browses, checks_out, pays)):
                        if not present:
                            break
                        payment = stage == "payment"
                        result.append({
                            "service": service, "release": release, "stage": stage,
                            "expected_status": 402 if payment and fail else 200,
                            "input": {
                                "id": f"{visitor}-{stage}", "day": day, "visitor": visitor,
                                "sku": sku, "cents": cents, "fail": payment and fail,
                                "latency_ms": (80 if release == "v2" else 5) if payment else 0
                            }
                        })
    return result


def known_answers(plan):
    by_day = {}
    for event in plan:
        key = (event["service"], event["release"], event["input"]["day"])
        row = by_day.setdefault(key, dict.fromkeys((*STAGES, "orders", "revenue_cents", "error_count"), 0))
        row[event["stage"]] += 1
        if event["stage"] == "payment":
            if event["expected_status"] == 200:
                row["orders"] += 1
                row["revenue_cents"] += event["input"]["cents"]
            else:
                row["error_count"] += 1
    rows = []
    for (service, release, day), row in sorted(by_day.items()):
        rows.append({
            "service": service, "release": release, "day": day, **row,
            "funnel_conversion": {"numerator": row["orders"], "denominator": row["signup"]}
        })
    return {
        "schema": 1, "seed": SEED, "event_list_sha256": hashlib.sha256(encode(plan)).hexdigest(),
        "units": {"day": "synthetic UTC calendar day (day field, not receipt timestamp)",
                  "orders": "successful payment events", "revenue_cents": "integer USD cents; v2 logs USD dollars",
                  "funnel_conversion": "successful payment events / signup events",
                  "error_count": "declined payment events, one per caught exception",
                  "latency_ms": "requested synthetic payment delay in milliseconds",
                  "replay_interval_seconds": "fixed planned HTTP event spacing per process"},
        "replay_interval_seconds": INTERVAL, "rows": rows,
        "totals": {
            "orders": sum(r["orders"] for r in rows),
            "revenue_cents": sum(r["revenue_cents"] for r in rows),
            "error_count": sum(r["error_count"] for r in rows),
            "funnel_conversion": {"numerator": sum(r["orders"] for r in rows),
                                  "denominator": sum(r["signup"] for r in rows)}
        }
    }


def any_value(value):
    if "intValue" in value:
        return int(value["intValue"])
    for key in ("stringValue", "boolValue", "doubleValue"):
        if key in value:
            return value[key]
    if "kvlistValue" in value:
        return attributes(value["kvlistValue"]["values"])
    if "arrayValue" in value:
        return [any_value(item) for item in value["arrayValue"]["values"]]
    raise AssertionError(f"unexpected OTLP value: {value}")


def attributes(items):
    return {item["key"]: any_value(item["value"]) for item in items}


@contextmanager
def gateway(node, output, prefix, env):
    capture = output / f"{prefix}.captured.json"
    errors = output / f"{prefix}.receiver-errors.json"
    receiver = ROOT / "shop-traffic" / "receiver.mjs"
    with (output / f"{prefix}.receiver.log").open("w") as log:
        process = subprocess.Popen(
            [str(node), str(receiver), str(capture), str(errors)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log, text=True, env=env,
        )
        try:
            line = process.stdout.readline()
            require(line.startswith("GATEWAY_PORT="), f"receiver failed to start: {line}")
            yield int(line.strip().split("=")[1])
        finally:
            process.stdin.close()
            try:
                require(process.wait(timeout=10) == 0, f"receiver exit: {process.returncode}")
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
                raise
    require(not json.loads(errors.read_text()), errors)


def flatten(captured, lane, service, release):
    records = []
    for request in captured:
        envelope = request["envelope"]
        if lane != "otlp":
            require(request["path"] == "/v1/batch", request["path"])
            require((envelope["service"], envelope["release"]) == (service, release), envelope)
            records.extend(envelope["records"])
            continue
        require(request["path"] == "/otlp/v1/logs", request["path"])
        for resource in envelope["resourceLogs"]:
            identity = attributes(resource["resource"]["attributes"])
            require(identity["service.name"] == service and identity["service.version"] == release and
                    identity["deployment.environment.name"] == "fixture", identity)
            for scope in resource["scopeLogs"]:
                for record in scope["logRecords"]:
                    records.append({"body": any_value(record["body"]),
                                    "attrs": attributes(record.get("attributes", [])),
                                    "severity": record["severityNumber"]})
    return records


def message(record):
    body = record["body"]
    if isinstance(body, str):
        return body
    return body.get("event", body.get("message"))


def record_fields(record):
    body = record["body"]
    return {**record.get("attrs", {}), **(body.get("fields", {}) if isinstance(body, dict) else {})}


def verify(records, lane, plan, release):
    def only(text, eid=None):
        matches = [r for r in records if message(r) == text and
                   (eid is None or record_fields(r).get("event_id") == eid)]
        require(len(matches) == 1, (text, eid, matches))
        return matches[0]

    http_message = "shop HTTP completed" if lane != "swift" else None
    if http_message:
        require(sum(message(r) == http_message for r in records) == len(plan), "third-party pino-http request logs")
    else:
        for stage in STAGES:
            require(sum(message(r) == f"POST /{stage}" for r in records) ==
                    sum(e["stage"] == stage for e in plan), f"Vapor {stage} route logs")
    errors = [r for r in records if message(r) == "shop.payment.failed"]
    require(len(errors) == sum(e["expected_status"] == 402 for e in plan), errors)
    for event in plan:
        e = event["input"]
        stage = event["stage"]
        eid = e["id"]
        if stage in ("signup", "browse"):
            r = only(f"shop.{stage}", eid)
            if lane == "sdk" and stage == "browse":
                require("wrapper.ts" in r.get("callsite", {}).get("file", ""), r)
            if lane != "swift" and stage == "browse":
                only("catalog item viewed", eid)
        elif stage == "checkout":
            if lane == "swift":
                only("shop.checkout", eid)
            else:
                r = only(f"checkout {eid} amount {e['cents']} cents")
                if lane == "sdk":
                    require(r["tpl"]["args"] == [eid, e["cents"]], r)
                only("cart checked out", eid)
        elif e["fail"]:
            r = only("shop.payment.failed", eid)
            require(r["severity"] == 17 and record_fields(r)["message"] == "synthetic payment declined", r)
            require(int(record_fields(r)["latency_ms"]) == e["latency_ms"], r)
        else:
            if release == "v1":
                text = f"order {eid} paid {e['cents']} cents"
                key, value = "cents", e["cents"]
            else:
                text = f"payment accepted for order {eid}: {e['cents'] / 100} dollars"
                key, value = "dollars", e["cents"] / 100
            r = only(text)
            if lane == "sdk":
                require(r["tpl"]["args"] == [eid, value], r)
                require(f"release-{release}.ts" in r.get("callsite", {}).get("file", ""), r)
            if lane != "swift":
                r = only("shop.payment", eid)
            if lane == "swift":
                require(r["callsite"]["file"].endswith("ShopServer/main.swift"), r)
                require("tpl" not in r, r)
            fields = record_fields(r)
            require(float(fields[key]) == value, fields)
            require(("dollars" if key == "cents" else "cents") not in fields, fields)
            require(fields["day"] == e["day"] and int(fields["latency_ms"]) == e["latency_ms"], fields)
    return len(records)


def run_process(command, lane, service, release, plan, output, node):
    prefix = f"{lane}-{release}"
    # Do not inherit external provider configuration, ingest credentials or proxies.
    env = {key: os.environ[key] for key in ("PATH", "LD_LIBRARY_PATH", "DYLD_LIBRARY_PATH") if key in os.environ}
    env.update(HOME=str(output), TMPDIR=str(output), NO_PROXY="127.0.0.1", no_proxy="127.0.0.1")
    with gateway(node, output, prefix, env) as gateway_port:
        proc = subprocess.Popen([*command, release, str(gateway_port)],
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, env=env, text=True)
        ready = queue.Queue()

        def pump():
            with (output / f"{prefix}.process.log").open("w") as log:
                for line in proc.stdout:
                    log.write(line)
                    log.flush()
                    if line.startswith("SHOP_PORT="):
                        ready.put(int(line.strip().split("=")[1]))
                ready.put(None)

        reader = threading.Thread(target=pump, daemon=True)
        reader.start()
        responses = []
        try:
            port = ready.get(timeout=45)
            require(port is not None, f"{prefix} exited before startup")
            start = time.monotonic()
            for i, event in enumerate(plan):
                time.sleep(max(0, start + i * INTERVAL - time.monotonic()))
                req = Request(f"http://127.0.0.1:{port}/{event['stage']}", data=encode(event["input"]),
                              headers={"Content-Type": "application/json"}, method="POST")
                before = time.monotonic()
                try:
                    with urlopen(req, timeout=5) as response:
                        status, body = response.status, response.read().decode()
                except HTTPError as error:
                    status, body = error.code, error.read().decode()
                elapsed = time.monotonic() - before
                responses.append({"id": event["input"]["id"], "status": status,
                                  "requested_delay_ms": event["input"]["latency_ms"], "elapsed_ms": elapsed * 1000})
                require(status == event["expected_status"], (event, status, body))
                require(body == ("declined" if status == 402 else "ok"), body)
                require(elapsed * 1000 >= event["input"]["latency_ms"], responses[-1])
            proc.stdin.close()
            require(proc.wait(timeout=60) == 0, f"{prefix} exit {proc.returncode}")
            reader.join(timeout=5)
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=10)
            (output / f"{prefix}.responses.json").write_bytes(encode(responses))
    captured = json.loads((output / f"{prefix}.captured.json").read_text())
    records = flatten(captured, lane, service, release)
    count = verify(records, lane, plan, release)
    print(f"PASS {prefix}: {len(plan)} actual HTTP requests, {count} captured records", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--node", type=Path, default=Path("node"))
    parser.add_argument("--swift", type=Path)
    parser.add_argument("--lane", choices=("all", "node", "swift"), default="all")
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    if args.lane != "node" and not args.swift:
        parser.error("--swift is required unless --lane node")
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    plan = events(SEED)
    manifest = known_answers(plan)
    require(encode(plan) == encode(events(SEED)), "deterministic replay event list")
    require(encode(manifest) == encode(known_answers(events(SEED))), "deterministic manifest")
    (output / "events.json").write_bytes(encode(plan))
    (output / "manifest.json").write_bytes(encode(manifest))
    print(f"Manifest {manifest['event_list_sha256']}: {manifest['totals']}", flush=True)
    commands = []
    if args.lane != "swift":
        for lane in ("sdk", "otlp"):
            commands.append((lane, "shop-node", [str(args.node), "--enable-source-maps", str(ROOT / "shop-node" / "dist" / f"{lane}.js")]))
    if args.lane != "node":
        commands.append(("swift", "shop-swift", [str(args.swift.resolve())]))
    for lane, service, command in commands:
        for release in ("v1", "v2"):
            subset = [e for e in plan if e["service"] == service and e["release"] == release]
            run_process(command, lane, service, release, subset, output, args.node)


if __name__ == "__main__":
    main()
