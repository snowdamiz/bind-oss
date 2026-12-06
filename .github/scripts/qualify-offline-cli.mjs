import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const [phase, scratchArg, expectedNode] = process.argv.slice(2);
assert.ok(scratchArg && ["build", "check"].includes(phase), "usage: qualify-offline-cli.mjs build|check SCRATCH [NODE_VERSION]");
const scratch = resolve(scratchArg);
const packed = join(scratch, "pack");
const cli = join(root, "cli");
const lockPath = join(cli, "package-lock.json");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
const env = {
  PATH: dirname(process.execPath) + ":/usr/bin:/bin",
  HOME: join(scratch, "npm-home"),
  npm_config_cache: join(scratch, "cache"),
  npm_config_registry: "https://registry.npmjs.org/",
  npm_config_audit: "false",
  npm_config_fund: "false",
  npm_config_update_notifier: "false",
  npm_config_userconfig: join(scratch, "npm-home", ".npmrc"),
  npm_config_globalconfig: join(scratch, "npm-home", "global-npmrc"),
};

function run(command, args, cwd, childEnv, expectedExit = 0) {
  const result = spawnSync(command, args, { cwd, env: childEnv, encoding: "utf8" });
  console.log(`${command} ${args.join(" ")}: exit=${result.status}`);
  process.stdout.write(result.stdout ?? "");
  process.stderr.write(result.stderr ?? "");
  if (result.error) throw result.error;
  assert.equal(result.signal, null);
  assert.equal(result.status, expectedExit);
  return result;
}

function npm(cwd, ...args) {
  return run("npm", args, cwd, env);
}

if (phase === "build") {
  assert.equal(process.version, "v22.23.5");
  mkdirSync(scratch);
  mkdirSync(env.HOME);
  mkdirSync(packed);
  console.log(`Build runtime: ${process.version}`);
  npm(root, "--version");
  npm(join(root, "runtime-ts"), "ci", "--ignore-scripts");
  npm(cli, "ci", "--ignore-scripts");
  npm(cli, "run", "build");
  npm(cli, "pack", "--offline", "--pack-destination", packed);
} else {
  assert.ok(["20.20.2", "22.23.5"].includes(expectedNode));
  assert.equal(process.version, `v${expectedNode}`);
  console.log(`Test runtime: ${process.version}`);
  npm(root, "--version");

  // The runtime's development tools require Node 22. Run the already compiled
  // CLI test on the selected runtime without invoking another build.
  const install = join(scratch, "install", expectedNode);
  mkdirSync(install, { recursive: true });
  const home = join(install, "empty-home");
  mkdirSync(home);
  const cliEnv = { PATH: env.PATH, HOME: home };
  run(process.execPath, ["--test", "test/offline.test.mjs"], cli, cliEnv);

  // Install the real tarball with precisely the production entries from the
  // checkout lock. npm ci verifies their integrities without fresh resolution.
  const [tarball, ...extra] = readdirSync(packed);
  assert.ok(tarball?.endsWith(".tgz") && extra.length === 0);
  const sourceLock = readJson(lockPath);
  const { devDependencies, ...packageEntry } = sourceLock.packages[""];
  const packagePath = join(packed, tarball);
  const integrity = "sha512-" + createHash("sha512").update(readFileSync(packagePath)).digest("base64");
  console.log(`Packed artifact: ${tarball} ${integrity}`);
  const localSpec = `file:../../pack/${tarball}`;
  const consumer = {
    name: "bind-cli-qualification", version: "1.0.0",
    dependencies: { [packageEntry.name]: localSpec },
  };
  const production = Object.fromEntries(Object.entries(sourceLock.packages)
    .filter(([path, entry]) => path !== "" && !entry.dev));
  for (const entry of Object.values(production)) {
    assert.ok(entry.version && entry.resolved && entry.integrity);
  }
  const installLock = {
    name: consumer.name, version: consumer.version, lockfileVersion: 3, requires: true,
    packages: {
      "": consumer,
      [`node_modules/${packageEntry.name}`]: { ...packageEntry, resolved: localSpec, integrity },
      ...production,
    },
  };
  const consumerLock = join(install, "package-lock.json");
  writeJson(join(install, "package.json"), { ...consumer, private: true });
  writeJson(consumerLock, installLock);
  const original = readFileSync(consumerLock);
  npm(install, "ci", "--offline", "--omit=dev", "--ignore-scripts");
  assert.deepEqual(readFileSync(consumerLock), original);
  for (const [path, entry] of Object.entries(installLock.packages)) {
    if (path !== "") {
      assert.equal(readJson(join(install, path, "package.json")).version, entry.version);
    }
  }

  const bin = join(install, "node_modules", ".bin", "bind");
  assert.equal(realpathSync(bin), realpathSync(join(install, "node_modules", packageEntry.name, packageEntry.bin.bind)));
  const fixtures = join(install, "fixture");
  cpSync(join(cli, "test", "fixtures"), fixtures, { recursive: true });
  function invoke(args, exit = 0) {
    return run(bin, ["test", ...args], fixtures, cliEnv, exit);
  }
  function success(args, specs, passed) {
    const result = invoke(["--json", ...args]);
    assert.equal(result.stderr, "");
    assert.deepEqual(JSON.parse(result.stdout), { specs, passed, failed: 0, failures: [] });
  }
  const plain = invoke([]);
  assert.equal(plain.stderr, "");
  assert.equal(plain.stdout, "3 spec(s), 4 passed, 0 failed\n");
  success(["--project", "example-warehouse", "log-schemas"], 3, 4);
  success(["log-schemas/dispatch.yaml"], 1, 2);
  success(["log-schemas/packing.yaml"], 1, 1);
  success(["log-schemas/warehouse/restock.yml"], 1, 1);

  const mismatch = "mismatch/dispatch.yaml";
  function checkMismatch(message) {
    assert.match(message, /mismatch\/dispatch\.yaml:20:/);
    assert.ok(message.includes("shipment north dispatched in 128ms"));
    assert.ok(message.includes('expected {"route":"north","duration_ms":120}; actual {"duration_ms":128,"route":"north"}'));
  }
  const text = invoke([mismatch], 1);
  assert.equal(text.stdout, "1 spec(s), 0 passed, 1 failed\n");
  assert.ok(text.stderr.includes("spec_test_failed:"));
  checkMismatch(text.stderr);
  assert.match(text.stderr, /Fix: .+/);
  assert.match(text.stderr, /Docs: .+#spec_test_failed/);
  const json = invoke([mismatch, "--json"], 1);
  assert.equal(json.stderr, "");
  const report = JSON.parse(json.stdout);
  assert.equal(report.specs, 1);
  assert.equal(report.passed, 0);
  assert.equal(report.failed, 1);
  assert.equal(report.failures.length, 1);
  const issue = report.failures[0].error;
  assert.deepEqual(Object.keys(issue).sort(), ["code", "docs", "fix", "message"]);
  assert.equal(issue.code, "spec_test_failed");
  checkMismatch(issue.message);
  assert.ok(issue.fix.length > 0);
  assert.ok(issue.docs.endsWith("#spec_test_failed"));
  assert.deepEqual(readdirSync(home), []);
  console.log("Installed ordinary CLI checks passed; HOME remains empty.");
}
