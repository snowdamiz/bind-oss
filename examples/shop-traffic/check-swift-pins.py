#!/usr/bin/env python3
"""Check the Linux build's actual SwiftPM checkout revisions against the lock."""
import json
from pathlib import Path
import subprocess
import sys


def main():
    lock = Path(sys.argv[1])
    checkouts = Path(sys.argv[2])
    pins = json.loads(lock.read_text())["pins"]
    if len(pins) != 30:
        raise ValueError("Expected the 30 locked ShopServer dependencies")
    for pin in pins:
        name = pin["identity"]
        checkout = checkouts / name
        revision = subprocess.check_output(
            ["git", "-C", str(checkout), "rev-parse", "HEAD"], text=True
        ).strip()
        if revision != pin["state"]["revision"]:
            raise ValueError(f"{name}: checkout {revision} differs from lock")
        if subprocess.check_output(
            ["git", "-C", str(checkout), "status", "--porcelain", "--untracked-files=all"]
        ):
            raise ValueError(f"{name}: dirty dependency checkout")
        print(f"{name}: {revision}")


if __name__ == "__main__":
    main()
