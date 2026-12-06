#!/usr/bin/env node
import { readdirSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { parseArgs } from "node:util";
import { readSpec } from "./spec-file.js";
import { runTests } from "./test-command.js";

type ErrorCode = "cli_arguments_invalid" | "spec_file_invalid" | "spec_test_failed";
interface CliError {
  readonly error: {
    readonly code: ErrorCode;
    readonly message: string;
    readonly fix: string;
    readonly docs: string;
  };
}

const usage = "Usage: bind test [--project <project>] [--json] [<spec.yaml|directory> ...]";

function error(code: ErrorCode, message: string, fix: string): CliError {
  return { error: { code, message, fix,
    docs: `https://github.com/snowdamiz/bind-oss/tree/main/cli#${code}` } };
}

function printError(issue: CliError, json: boolean): void {
  if (json) {
    process.stdout.write(JSON.stringify(issue) + "\n");
  } else {
    const { code, message, fix, docs } = issue.error;
    process.stderr.write(`${code}: ${message}\nFix: ${fix}\nDocs: ${docs}\n`);
  }
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function yamlFile(path: string): boolean {
  return [".yaml", ".yml"].includes(extname(path).toLowerCase());
}

function discover(path: string): string[] {
  if (!statSync(path).isDirectory()) {
    if (!yamlFile(path)) throw new Error(`Expected a .yaml or .yml spec: ${path}`);
    return [path];
  }
  return readdirSync(path, { withFileTypes: true }).flatMap(entry => {
    const child = join(path, entry.name);
    if (entry.isDirectory()) return discover(child);
    return entry.isFile() && yamlFile(child) ? [child] : [];
  }).sort();
}

function main(argv: string[]): number {
  const jsonRequested = argv.includes("--json");
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        project: { type: "string" },
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
    if (parsed.positionals[0] !== "test") throw new Error("Only bind test is implemented.");
    if (parsed.values.project === "") throw new Error("--project must have a value.");
  } catch (cause) {
    printError(error("cli_arguments_invalid", message(cause), usage), jsonRequested);
    return 2;
  }

  const json = parsed.values.json === true;
  if (parsed.values.help) {
    process.stdout.write(json ? JSON.stringify({ usage }) + "\n" : usage + "\n");
    return 0;
  }
  const requested = parsed.positionals.slice(1);
  const roots = requested.length > 0 ? requested : ["log-schemas"];

  // --project is accepted for CI invocation compatibility but local files
  // are the sole authority here. No credential lookup or remote fallback.
  let files: string[];
  try {
    files = [...new Set(roots.flatMap(discover))].sort();
    if (files.length === 0) throw new Error("No local ParserSpec YAML files found.");
  } catch (cause) {
    printError(error("spec_file_invalid", message(cause),
      "Put ParserSpec YAML files in log-schemas/ or pass local files or directories."), json);
    return 2;
  }

  let checked = 0;
  let failed = 0;
  const failures: CliError[] = [];
  for (const file of files) {
    try {
      const tests = readSpec(file);
      const mismatches = runTests(tests);
      checked += tests.length;
      failed += mismatches.length;
      for (const mismatch of mismatches) {
        failures.push(error("spec_test_failed",
          `${file}:${mismatch.line}: input ${mismatch.input}; expected ${mismatch.expected}; actual ${mismatch.actual}. ${mismatch.differences.join("; ")}`,
          "Correct the parser or the expected field values in this local test, then run bind test again."));
      }
    } catch (cause) {
      printError(error("spec_file_invalid", `${file}: ${message(cause)}`,
        "Correct the local ParserSpec YAML to match the ParserSpec schema and runtime."), json);
      return 2;
    }
  }

  const summary = { specs: files.length, passed: checked - failed, failed, failures };
  if (json) {
    process.stdout.write(JSON.stringify(summary) + "\n");
  } else {
    for (const failure of failures) printError(failure, false);
    process.stdout.write(`${summary.specs} spec(s), ${summary.passed} passed, ${summary.failed} failed\n`);
  }
  return failed > 0 ? 1 : 0;
}

process.exitCode = main(process.argv.slice(2));
