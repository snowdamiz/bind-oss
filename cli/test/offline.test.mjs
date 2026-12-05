import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const cwd = fileURLToPath(new URL("./fixtures/", import.meta.url));

function cli(...args) {
  return spawnSync(process.execPath, [bin, "test", ...args], {
    cwd, env: {}, encoding: "utf8",
  });
}

test("runs default local YAML directory through the compiled CLI", () => {
  const result = cli();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.equal(result.stdout, "3 spec(s), 4 passed, 0 failed\n");
});

test("uses explicit local paths and accepts project without credentials", () => {
  const result = cli("--project", "example-warehouse", "--json", "log-schemas");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.deepEqual(JSON.parse(result.stdout), { specs: 3, passed: 4, failed: 0, failures: [] });
});

test("reports a normal expectation mismatch in text and JSON with exit 1", () => {
  const file = "mismatch/dispatch.yaml";
  const plain = cli(file);
  assert.equal(plain.status, 1, plain.stderr);
  assert.match(plain.stderr, /spec_test_failed: mismatch\/dispatch.yaml:20:/);
  assert.match(plain.stderr, /expected \{"route":"north","duration_ms":120\}; actual \{"duration_ms":128,"route":"north"\}/);
  assert.match(plain.stderr, /shipment north dispatched in 128ms/);
  const result = cli(file, "--json");
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stderr, "");
  const report = JSON.parse(result.stdout);
  assert.equal(report.failed, 1);
  assert.equal(report.passed, 0);
  assert.equal(report.failures.length, 1);
  const issue = report.failures[0].error;
  assert.deepEqual(Object.keys(issue).sort(), ["code", "docs", "fix", "message"]);
  assert.equal(issue.code, "spec_test_failed");
  assert.match(issue.message, /mismatch\/dispatch.yaml:20:/);
  assert.match(issue.message, /expected \{"route":"north","duration_ms":120\}; actual \{"duration_ms":128,"route":"north"\}/);
  assert.match(issue.message, /shipment north dispatched in 128ms/);
  assert.ok(issue.fix.length > 0);
  assert.ok(issue.docs.endsWith("#spec_test_failed"));
});
