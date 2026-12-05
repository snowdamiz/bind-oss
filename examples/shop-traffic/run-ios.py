#!/usr/bin/env python3
"""Verify real SwiftUI demo delivery on an explicitly supplied disposable simulator."""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import queue
import subprocess
import threading

spec = importlib.util.spec_from_file_location("shop_traffic", Path(__file__).with_name("run-local.py"))
traffic = importlib.util.module_from_spec(spec)
spec.loader.exec_module(traffic)
BUNDLE = "dev.bind.example.shop"


def verify(records, release):
    def only(body):
        matches = [record for record in records if record["body"] == body]
        traffic.require(len(matches) == 1, (body, matches))
        return matches[0]

    order = "ios-demo-order"
    signup = only(f"signup {order}")
    traffic.require(signup["tpl"]["args"] == [order], signup)
    wrapper = only(f"browse {order} sku demo-mug")
    source = traffic.ROOT / "shop-swift/Sources/ShopApp/ShopApp.swift"
    line = next(i for i, text in enumerate(source.read_text().splitlines(), 1)
                if 'ShopWrapper.info("browse' in text)
    traffic.require(wrapper["tpl"]["args"] == [order], wrapper)
    traffic.require(wrapper["callsite"]["file"].endswith("ShopApp/ShopApp.swift") and
                    wrapper["callsite"]["line"] == line, wrapper)
    only(f"checkout {order}")
    message, amount = ((f"order {order} paid 1299 cents", 1299) if release == "v1"
                       else (f"payment accepted for order {order}: 12.99 dollars", 12.99))
    payment = only(message)
    traffic.require(payment["tpl"]["args"] == [order, amount], payment)
    captured = only("shop OSLog checkout 1299 cents")
    traffic.require(captured["attrs"]["oslog.subsystem"] == "dev.bind.example.shop" and
                    captured["attrs"]["oslog.category"] == "synthetic-checkout" and
                    captured["attrs"]["oslog.format_string"] and
                    captured["tpl"]["args"] == [1299] and "callsite" not in captured, captured)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--node", type=Path, required=True)
    parser.add_argument("--simulator", required=True)
    parser.add_argument("--app", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    simctl = ["xcrun", "simctl"]
    subprocess.run([*simctl, "install", args.simulator, str(args.app.resolve())], check=True)
    env = {key: os.environ[key] for key in ("PATH", "HOME", "TMPDIR", "DEVELOPER_DIR") if key in os.environ}
    for release in ("v1", "v2"):
        prefix = f"ios-{release}"
        with traffic.gateway(args.node, output, prefix, env) as port:
            run_env = {**env, "SIMCTL_CHILD_SHOP_AUTO_RUN": "1",
                       "SIMCTL_CHILD_SHOP_RELEASE": release, "SIMCTL_CHILD_SHOP_GATEWAY_PORT": str(port)}
            process = subprocess.Popen(
                [*simctl, "launch", "--console", args.simulator, BUNDLE],
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=run_env, text=True)
            lines = queue.Queue()

            def pump():
                with (output / f"{prefix}.process.log").open("w") as log:
                    for line in process.stdout:
                        log.write(line)
                        log.flush()
                        if f"SHOP_IOS_COMPLETE={release}" in line:
                            lines.put(True)
                    lines.put(False)

            reader = threading.Thread(target=pump, daemon=True)
            reader.start()
            try:
                traffic.require(lines.get(timeout=75), f"{prefix} exited before delivery completed")
            finally:
                subprocess.run([*simctl, "terminate", args.simulator, BUNDLE], check=False)
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.terminate()
                    process.wait(timeout=10)
                reader.join(timeout=5)
        captured = json.loads((output / f"{prefix}.captured.json").read_text())
        records = traffic.flatten(captured, "ios", "shop-ios", release)
        verify(records, release)
        print(f"PASS {prefix}: {len(records)} actual captured records", flush=True)


if __name__ == "__main__":
    main()
