# Testing and examples

Back to the [README](../README.md).

## Works on real software

Two programs we did not write, each recorded, compiled and called over MCP.

| Example | Target | Outcome |
| --- | --- | --- |
| [`examples/adminer`](../examples/adminer/README.md) | Adminer 6.1.1 on PostgreSQL 16, started with Docker Compose | Four tools: `list_customers`, `find_customers`, `open_customer_for_edit`, `rename_customer`. The password is a secret reference, rows are found by name (`AMBIGUOUS_ROW` on duplicates), and `status` is limited to an enum |
| [`examples/cli-sqlite`](../examples/cli-sqlite/README.md) | The real `sqlite3` shell | Three tools: `add_note`, `list_notes`, `count_notes`. Screen-pattern waits on the `sqlite>` prompt, a 300x40 recorded size, a regex result zone. Values are validated by `pattern` and `maxLength` before any SQL is typed |

What the end-to-end tests cover: `adminer-e2e.test.ts` records the four workflows with Playwright, compiles, calls the server over MCP and checks data,
drift and the absence of the password in every artifact. `cli-sqlite-e2e.test.ts` does the same for `sqlite3` on the host (needs `sqlite3` on the PATH) and
in Docker. `examples-no-leak.test.ts` searches the outputs for secret values.

Reproduce:

```bash
npm run build
DAEMONIZE_DOCKER_TESTS=1 npx vitest run tests/integration/adminer-e2e.test.ts      # starts its own Adminer + PostgreSQL stack
DAEMONIZE_DOCKER_TESTS=1 npx vitest run tests/integration/cli-sqlite-e2e.test.ts
```

Step-by-step commands (record, compile, serve) are in each example's README.

## Testing

```bash
npx tsc --noEmit
npx vitest run                                  # everything; Docker tests are skipped
npm run test:unit
npm run test:property
npm run test:integration
DAEMONIZE_DOCKER_TESTS=1 npx vitest run tests/integration/docker-sandbox.test.ts   # needs Docker
```

`vitest.config.ts` has two projects. `fast` (unit and property) runs at full parallelism. `integration` starts browsers, pseudo-terminals,
MCP servers and containers, so it runs with `maxWorkers: 2` after the fast group; under heavier load, time-based assertions can still flake, and
re-running the one file is the first thing to try.

Properties with a test labelled `// Feature: daemonize, Property N` (`tests/property/`):

| P | Meaning |
| --- | --- |
| 1 | State_Graph serialize/deserialize round-trip |
| 2 | Screen ID is deterministic |
| 3, 4 | The validator gives the same answer on repeat, for valid and invalid payloads |
| 5, 6 | Graph merge is commutative and idempotent |
| 9 | The generated server's screen hash equals `ScreenHasher` |
| 10 | The generated Zod schema accepts exactly what AJV accepts |
| 11 | Redaction removes sensitive values from recorded requests |
| 12 | No env-supplied secret value appears in any compiled artifact |
| 13 | Row resolution does not depend on row order |
| 14 | A strict failure never runs later steps |
| 15 | Heal never changes the workflow file |
| 16 | A pattern wait returns as soon as the pattern appears; catastrophic patterns are refused |
| 17 | Visual-anchor rectangles stay within [0, 1] |
| 18 | Variables in a recorded HTTP recipe are bound exactly where the recorded value was |
| 19 | Applying suggestions never changes the replayed steps |
| 20 | Studio responses never contain secret values |
| 21 | Playground responses never contain secret values |

Properties 7 and 8 (valid payloads pass, invalid ones fail, for the generated suite) have no `// Feature:` tag. They are exercised by the suite that
`compile` writes into each output folder and by `tests/unit/pbt.test.ts` and `tests/integration/pbt-generated.test.ts`. The design document numbers the
secret-leak and redaction properties 11 and 12 the other way round from the test labels above; the table follows the test labels.
