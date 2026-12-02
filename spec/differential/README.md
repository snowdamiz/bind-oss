# Differential parser conformance

This is the shared, Python 3.10+ standard-library source for the T2.1.6
cross-runtime conformance harness. The golden corpus is in [`../vectors/`](../vectors/).
Consumers use this directory from the same checked-out revision as the corpus
and runtime; do not maintain a separate copy of these modules.

| Module | Responsibility |
| --- | --- |
| `canonical.py` | Lossless numeric transport, strict typed/status validation, SQL refusal classification |
| `generator.py` | Deterministic synthetic spec and input generation, direct seed/index replay |
| `constructed.py` | Expected field values from original chosen bindings, independent of all runtimes |
| `comparer.py` | Strict typed comparisons, diagnostics, documented refusal handling, failure minimization/replay |
| `check_ts.py` | Execute the compiled TypeScript CLI and compare its actual outputs with the shared core |

## Every-pull-request TypeScript check

From the repository root, after building `runtime-ts/dist/cli.js`, run:

```sh
LC_ALL=C python3 -B -m unittest discover -s spec/differential -v
LC_ALL=C python3 -B spec/differential/check_ts.py
```

CI runs both commands after the existing runtime build, typecheck and tests.
The second command requires Node and the compiled CLI; a missing binary,
process failure, malformed output, missing case, mismatch or missed negative
control fails the job. It passes the original golden suite files to Node so
even intentional duplicate-member input records retain their source text.
Generated inputs use lossless JSON and do not include expected outputs.

The shared comparer checks each golden vector, including those whose SQL
compiler disposition is a documented refusal, with strict diagnostic codes.
The generated cases use fixed seeds starting at index zero:

| Seed | Cases |
| --- | ---: |
| `bind-t216-v1` | 200 |
| `bind-t216-v2` | 100 |
| `bind-t216-v3` | 200 |
| `bind-t216-current` | 200 |

Every generated case runs the CLI and validates its canonical result envelope
and typed fields. For constructed cases the runner also checks the independent
match expectation, field set, and each non-excluded field value. It reports
the counts of constructed cases, expected fields, and every exclusion reason.
Mutated and otherwise non-oracled cases cannot establish semantic correctness
in a single-runtime lane; they are not skipped, but only their canonical
outputs are validated here. The cross-runtime consumers still compare them
and all excluded values against the other runtimes.

Negative controls modify copies of a passing, actual generated CLI result:
a typed value mismatch, a false match decision, an invalid unmatched envelope,
and a malformed typed value. The control succeeds only when the ordinary
comparison or boundary validation rejects the altered result.

The generator and all its fixture data are synthetic. Its deterministic HMAC
strings are the same public conformance test keys used in the golden manifest,
not configured service credentials.

Mesh and ClickHouse runner execution, full multi-runtime comparison,
minimization and PR/nightly time budgets remain in Bind. The Swift parser
runtime joins in P9 (T9.8); there is no Swift parser runtime in this stage.

## Source provenance

The four core modules are transferred byte-for-byte from
`evals/parser-diff/` at Bind source revision
`087c044b0eec699b633be4a6975e9c264c784532`. Their import interfaces, seed
mapping, comparison and refusal semantics are unchanged.

| File (same basename at source and destination) | SHA-256 of source bytes |
| --- | --- |
| `canonical.py` | `8bac90d34b4d19cbefa8311bab522fb9d0b189da07824e95d1936fed0c498339` |
| `constructed.py` | `e7cc5d86f25cd2be823dc248d984ae4837fc51b7189adabfec8c90b94d4f6434` |
| `generator.py` | `3f1680840d44e69df49e4ea431d6aed81aa4434015bb5c159a9e4832df4858e7` |
| `comparer.py` | `369aefefcf97834deb53d313f9db097f1a8799f65325214c796281d2d1a070f4` |

Add the pinned checkout's `spec/differential` directory to `PYTHONPATH`
to import the shared modules by those existing names. Use the same pin
for the vectors and packaged TypeScript runtime, and record it with the
comparison receipts. For example, to generate a single historical case:

```sh
PYTHONPATH="$BIND_OSS_CHECKOUT/spec/differential" LC_ALL=C python3 -B -c \
  'from generator import generate_case; from canonical import dumps_lossless; print(dumps_lossless(generate_case("bind-t216-v1", 177)))'
```
