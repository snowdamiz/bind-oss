"""Every-PR TypeScript lane: actual compiled CLI and the shared Python comparer."""

from __future__ import annotations

from collections import Counter
from copy import deepcopy
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryFile
from typing import Any

from canonical import (
    INT64_MAX,
    ValidationError,
    dumps_lossless,
    loads_lossless,
    validate_field_result,
    validate_match_result,
)
from comparer import compare_case, summarize_disagreement_line
from generator import generate_batch

ROOT = Path(__file__).resolve().parents[2]
VECTORS = ROOT / "spec" / "vectors"
CLI = ROOT / "runtime-ts" / "dist" / "cli.js"
SEED_COUNTS = (
    ("bind-t216-v1", 200),
    ("bind-t216-v2", 100),
    ("bind-t216-v3", 200),
    ("bind-t216-current", 200),
)


def _unique_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    obj: dict[str, Any] = {}
    for key, value in pairs:
        if key in obj:
            raise ValidationError(f"TS result contains duplicate key {key!r}")
        obj[key] = value
    return obj


def _reject_constant(token: str) -> None:
    raise ValidationError(f"TS result contains nonfinite number {token}")


def decode_results(text: str, cases: list[dict[str, Any]]) -> list[dict[str, Any]]:
    # Only results must have unique members. Golden inputs deliberately include
    # duplicate-member records, and the CLI receives the original suite bytes.
    raw = json.loads(text, parse_float=Decimal, object_pairs_hook=_unique_object,
                     parse_constant=_reject_constant)
    if not isinstance(raw, list) or len(raw) != len(cases):
        raise ValidationError(f"TS result must be an array of {len(cases)} entries")
    results = []
    for item, case in zip(raw, cases):
        cid = case["id"]
        if not isinstance(item, dict) or item.get("id") != cid:
            raise ValidationError(f"TS result missing or out of order: expected {cid}")
        result = validate_match_result(
            {key: value for key, value in item.items() if key != "id"}, case_id=f"ts:{cid}"
        )
        try:
            dumps_lossless(result).encode("utf-8")
        except UnicodeEncodeError as error:
            raise ValidationError(f"ts:{cid}: result is not valid UTF-8") from error
        results.append(result)
    return results


def run_cli(cases: list[dict[str, Any]], *, suite: Path | None = None) -> list[dict[str, Any]]:
    command = ["node", str(CLI), "--input", str(suite) if suite else "-", "--format", "vector"]
    # A regular file descriptor avoids Node's synchronous stdin read racing
    # a nonblocking pipe. Keep temporary data under the current checkout.
    with TemporaryFile(mode="w+", encoding="utf-8", dir=ROOT) as stdin:
        if suite is None:
            # Never send oracle, golden expectations or comparer metadata to the runtime.
            stdin.write(dumps_lossless({
                "schema_version": 1,
                "suite": "generated",
                "context": {},
                "vectors": [{key: case[key] for key in ("id", "spec", "input", "context")}
                            for case in cases],
            }))
            stdin.seek(0)
        completed = subprocess.run(
            command, stdin=stdin, capture_output=True, encoding="utf-8",
            timeout=120, check=False,
        )
    if completed.returncode:
        raise ValidationError(f"TS CLI failed ({completed.returncode}): {completed.stderr[:800]}")
    return decode_results(completed.stdout, cases)


def compare_ts(case: dict[str, Any], result: dict[str, Any]) -> dict[str, Any]:
    return compare_case(case, {"ts": {"outcome": "evaluated", "result": result}},
                        strict_error_codes=True)


def oracle_coverage(cases: list[dict[str, Any]]) -> tuple[int, int, Counter[str]]:
    constructed = fields = 0
    excluded: Counter[str] = Counter()
    for case in cases:
        oracle = case.get("constructed_oracle")
        if case["oracle_expect_match"] is not True:
            if oracle is not None:
                raise ValidationError(f"{case['id']}: unexpected constructed oracle")
            continue
        if oracle is None:
            raise ValidationError(f"{case['id']}: missing constructed-value oracle")
        wanted, omitted = oracle["fields"], oracle["excluded"]
        declared = {field["name"] for field in case["spec"]["fields"]}
        if set(wanted) & set(omitted) or set(wanted) | set(omitted) != declared:
            raise ValidationError(f"{case['id']}: oracle does not account for every field")
        for name, result in wanted.items():
            validate_field_result(result, field_name=f"{case['id']}.{name}")
        constructed += 1
        fields += len(wanted)
        excluded.update(omitted.values())
    if not constructed or not fields:
        raise ValidationError("seed has no independent constructed-value coverage")
    return constructed, fields, excluded


def check_batch(label: str, cases: list[dict[str, Any]], results: list[dict[str, Any]]) -> tuple[
    int, tuple[dict[str, Any], dict[str, Any]] | None
]:
    failures = 0
    witness = None
    for case, result in zip(cases, results, strict=True):
        comparison = compare_ts(case, result)
        if comparison["evaluated_runtimes"] != ["ts"]:
            raise ValidationError(f"{case['id']}: TypeScript was not evaluated")
        if not comparison["passed"]:
            failures += 1
            print(summarize_disagreement_line(case, comparison))
            for diff in comparison["diffs"][1:]:
                print(f"  {diff}")
            continue
        oracle = case.get("constructed_oracle")
        if witness is None and oracle and any(
            v["status"] == "ok" and v["type"] in ("int", "float")
            for v in oracle["fields"].values()
        ):
            witness = (case, result)
    print(f"{label}: {len(cases) - failures}/{len(cases)} passed applicable checks")
    return failures, witness


def check_controls(case: dict[str, Any], actual: dict[str, Any]) -> None:
    # A real, passing generated result is the source of every negative control.
    if not compare_ts(case, actual)["passed"] or not actual["matched"]:
        raise ValidationError("negative-control baseline must be a passing actual match")
    name = next(name for name, field in sorted(case["constructed_oracle"]["fields"].items())
                if field["status"] == "ok" and field["type"] in ("int", "float"))
    changed = deepcopy(actual)
    field = changed["fields"][name]
    if field["type"] == "float":
        field["value"] = f"{int(field['value'], 16) ^ 1:016x}"
        expected_diff = "IEEE binary64 mismatch"
    else:
        value = int(field["value"])
        field["value"] = str(value + 1 if value < INT64_MAX else value - 1)
        expected_diff = "int64 mismatch"

    def decode(result: dict[str, Any]) -> dict[str, Any]:
        return decode_results(dumps_lossless([{"id": case["id"], **result}]), [case])[0]

    comparison = compare_ts(case, decode(changed))
    if comparison["passed"] or not any(
        expected_diff in diff and "constructed oracle" in diff for diff in comparison["diffs"]
    ):
        raise ValidationError("benign typed-value mismatch was not caught by the constructed oracle")
    if compare_ts(case, decode({"matched": False}))["passed"]:
        raise ValidationError("benign matched=false mismatch was not caught by the match oracle")

    invalid_value = deepcopy(actual)
    invalid_value["fields"][name]["value"] = True
    for label, malformed in (
        ("unmatched with fields", {**actual, "matched": False}),
        ("malformed typed value", invalid_value),
    ):
        try:
            decode(malformed)
        except ValidationError:
            print(f"Control caught: {label}")
        else:
            raise ValidationError(f"control was not rejected: {label}")
    print(f"Controls caught: value and match disagreement (seed={case['seed']} index={case['case_index']})")


def main() -> int:
    manifest = loads_lossless((VECTORS / "manifest.json").read_text(encoding="utf-8"))
    seen: set[str] = set()
    failures = 0
    suite_files = [VECTORS / entry["file"] for entry in manifest["suites"]]
    if len(set(suite_files)) != len(suite_files) or set(suite_files) != set(
        (VECTORS / "suites").glob("*.json")
    ):
        raise ValidationError("golden manifest does not enumerate every suite exactly once")
    for entry in manifest["suites"]:
        path = VECTORS / entry["file"]
        data = path.read_bytes()
        if sha256(data).hexdigest() != entry["sha256"]:
            raise ValidationError(f"golden suite digest mismatch: {path.name}")
        suite = loads_lossless(data.decode("utf-8"))
        cases = suite["vectors"]
        if suite["suite"] != entry["suite"] or len(cases) != entry["count"]:
            raise ValidationError(f"golden suite identity/count mismatch: {path.name}")
        for case in cases:
            if case["id"] in seen:
                raise ValidationError(f"duplicate golden ID: {case['id']}")
            seen.add(case["id"])
            validate_match_result(case["expected"], case_id=case["id"])
        count, _ = check_batch(entry["suite"], cases, run_cli(cases, suite=path))
        failures += count
    if not seen or len(seen) != manifest["total_vectors"]:
        raise ValidationError("golden manifest vector count mismatch")
    print(f"Golden: {len(seen) - failures}/{len(seen)} passed")

    witness = None
    for seed, count in SEED_COUNTS:
        cases = generate_batch(seed, 0, count)
        if len(cases) != count or len({case["id"] for case in cases}) != count:
            raise ValidationError(f"{seed}: incorrect generated case count or duplicate IDs")
        constructed, fields, excluded = oracle_coverage(cases)
        seed_failures, seed_witness = check_batch(seed, cases, run_cli(cases))
        failures += seed_failures
        print(f"{seed}: {constructed} constructed match checks; {fields} independent field "
              f"expectations; {len(cases) - constructed} cases without constructed oracle "
              f"(canonical envelope/type validation only); exclusions={dict(sorted(excluded.items()))}")
        if witness is None:
            witness = seed_witness
    if witness is None:
        raise ValidationError("no passing generated typed-value witness for negative controls")
    check_controls(*witness)
    print(f"TS conformance: {len(seen)} golden, {sum(n for _, n in SEED_COUNTS)} generated, "
          f"{failures} disagreements")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
