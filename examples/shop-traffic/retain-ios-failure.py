#!/usr/bin/env python3
"""After a failed fixture exits, retain only its owned synthetic evidence."""
from pathlib import Path
import shutil
import subprocess
import sys

MAX_FILE_BYTES = 4 * 1024 * 1024
PREDICATE = (
    'process == "ShopApp" AND subsystem == "dev.bind.example.shop" '
    'AND category == "synthetic-checkout" '
    'AND eventMessage == "shop OSLog checkout 1299 cents"'
)


def main():
    simulator, fixture_name, evidence_name = sys.argv[1:]
    fixture, evidence = Path(fixture_name), Path(evidence_name)
    evidence.mkdir(parents=True, exist_ok=False)
    with (evidence / "retention-status.txt").open("w") as status:
        launched = False
        for release in ("v1", "v2"):
            for suffix in ("captured.json", "receiver-errors.json", "receiver.log", "process.log"):
                source = fixture / f"ios-{release}.{suffix}"
                if source.is_file() and not source.is_symlink():
                    launched = launched or suffix == "process.log"
                    if source.stat().st_size <= MAX_FILE_BYTES:
                        shutil.copyfile(source, evidence / source.name)
                        print(f"Retained {source.name}", file=status)
                    else:
                        print(f"Omitted {source.name}: size limit", file=status)
        if not launched:
            print("No owned process log; skipping simulator log query", file=status)
            return
        # Do not read the global/host log, app store, or other app categories.
        # The fixture has already terminated the app and receiver before asserting.
        try:
            result = subprocess.run(
                ["xcrun", "simctl", "spawn", simulator, "log", "show", "--last", "5m",
                 "--style", "compact", "--predicate", PREDICATE],
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=20, check=False,
            )
            print(f"Owned simulator log query exit: {result.returncode}", file=status)
            if len(result.stdout) <= MAX_FILE_BYTES:
                (evidence / "owned-oslog.log").write_bytes(result.stdout)
            else:
                print("Omitted owned-oslog.log: size limit", file=status)
        except (OSError, subprocess.TimeoutExpired) as error:
            print(f"Owned simulator log query unavailable: {type(error).__name__}", file=status)


if __name__ == "__main__":
    main()
