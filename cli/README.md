# @bind/cli

Run the tests embedded in developer-owned ParserSpec YAML files locally, using the
same TypeScript runtime as the Bind SDK. Node.js 20 and later are supported.

## Build from a checkout

Use the checked-in npm locks for the CLI and runtime. Build the runtime with
Node.js 22.12 or later (its development dependencies require it).

```sh
npm --prefix runtime-ts ci --ignore-scripts
npm --prefix cli ci --ignore-scripts
npm --prefix cli run build
npm --prefix cli test
```

The CLI build packages the compiled public runtime and the authoritative ParserSpec
JSON Schemas from the same checkout in `dist/`. The npm package declares the
`bind` executable; `npm pack` in `cli/` builds the package without publishing it.

## Local tests

Run from the project directory, where `log-schemas/` contains exported or
developer-edited ParserSpec YAML files. No login is needed.

```sh
bind test
bind test log-schemas/dispatch.yaml
bind test --project example-warehouse --json log-schemas/
```

When running from a source checkout, replace `bind` with
`node /absolute/path/to/bind-oss/cli/dist/main.js`.

- With no paths, the command finds all `.yaml` and `.yml` files recursively in
  `log-schemas/`. Explicit paths can be files or directories. A missing or empty
  local selection is a configuration error, not a request to fetch specs.
- `--project <project>` is accepted for compatibility with CI invocations.
  For local files it does not change the selection or request project metadata.
- `--json` emits one JSON document to stdout, with spec, passed and failed
  counts and any errors. Without it, failures go to stderr and the count to
  stdout.
- The command does not read Bind tokens or credentials, load a service client,
  make any network requests, or modify the files. Only local tests are run.
- Test inputs follow the ParserSpec test variants: `line` (text), `object`
  (structured log), and `args` (captured argument list). Expectations are
  field values, not conformance-vector result descriptors. YAML must represent
  a canonical JSON ParserSpec. Numeric tokens are translated without rounding
  before the runtime's typed fixture conversion; metadata which cannot be
  represented unchanged by the runtime reports a configuration error.
- Runtime numeric-domain and key-dependent transform behavior remain those of
  the pinned TypeScript runtime. This command neither changes numerical domain
  rules nor supplies project hash keys. It does not qualify cross-runtime
  equivalence or the registry publish gate.

For a test failure the report identifies the local spec path, YAML test line,
input, expected values, actual values, and the runtime differences. A non-match
is reported as such. Error objects have the four fields `code`, `message`,
`fix` and `docs`.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Every selected local test passed. |
| 1 | At least one spec test did not produce its expected result. |
| 2 | Bad arguments, missing local specs, or invalid spec/configuration. |
| 3 | Missing or invalid token (not used in local mode). |
| 4 | Reserved for the drift timeout; not used here. |
| 5 | Service unavailable or failure (not used in local mode). |

## Errors

<a id="cli_arguments_invalid"></a>
### cli_arguments_invalid

Use `bind test --help` for the supported command and options.

<a id="spec_file_invalid"></a>
### spec_file_invalid

Supply a local ParserSpec YAML file or directory. Correct any schema, file or
runtime-configuration issue named in the message.

<a id="spec_test_failed"></a>
### spec_test_failed

Correct the parser or its expected field values at the reported spec path and
line. Run `bind test` again before publishing the spec.

The links currently point to this reference in the OSS repository; the planned
documentation site is not part of this component. The other seven CLI commands,
remote fetching, standalone binaries, and staging checks are not implemented or
qualified by this slice.
