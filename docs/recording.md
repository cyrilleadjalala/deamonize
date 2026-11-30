# Recording and the command line

Back to the [README](../README.md).

## Recording a web application

From the [Studio](studio.md) or the [extension](kiro.md), or from a terminal:

```bash
daemonize record http://localhost:3000 -l create_customer -n "Legacy CRM"
daemonize compile --install --http auto      # --http auto uses the recorded requests when the application has any
```

Do the task, then press **Finish and save** in the page panel, press Enter in the terminal, or close the window. Closing early, or a crash,
keeps a recovery file. Repeat `record` with other labels to add workflows to the same file (`daemonize.workflows.json`);
`daemonize merge <base> <newer>` combines two files.

- **Variables** have a name, a type (text, number, yes or no) and may be optional.
- **Risk.** A step that deletes is *delete*. Sending a form, clicking something named like a save, a creation or a payment, and Enter in a text field are *write*, unless they belong to a search or a filter. Signing in does not make a tool write. In doubt a step is *write*.
- **Result.** A table, a list, fields, text, JSON or an attribute can be returned as `data`.
- **Typed text** that you did not mark is stored as typed, and Daemonize warns you. Check that none of it is secret.

| `record` option | Effect |
| --- | --- |
| `--storage-state <file>` | Start already signed in (Playwright storage state) |
| `--result-zone <css>`, `--result-kind <kind>` | Choose the result from the command line: `text`, `table`, `list`, `fields`, `json`, `attribute` |
| `--final-zone <css>` | Judge drift on this part of the last page only |
| `--no-capture-network` | Do not record HTTP requests (they are recorded by default) |
| `--no-visual` | Do not keep thumbnails of the controls |
| `--headless` | Run the browser without a window |
| `-o <file>`, `-n <name>`, `-t <type>` | Workflow file, application name, `web` (default) or `tui` |

## Recording a terminal program

```bash
daemonize record --type tui -l <tool_name> -n "<application>" -- <program> <arguments>
```

- **Files.** The compiled tool starts the program from the output folder. A file named relatively in the command is looked for there, then in the folder of the workflow file and the folder you compiled from: compile again if you move them. In Docker, a file must be where the container sees it.
- **Recording menu.** `Ctrl+]`, then `v` (the last typed text becomes a Variable), `e` (end), `w` (set a wait pattern). Only whole typed text can be a Variable.
- **Size.** The terminal size is recorded (`--cols`, `--rows`, default: your terminal, or 80x24) and replayed. A different size reports drift.
- **Waits.** After each step the replay waits for a screen pattern instead of a silence timer. `--wait-after <regex>` sets it, `--wait-timeout <ms>` bounds it (default 15000). Without the flag the prompt seen after each step is stored. Patterns that can backtrack catastrophically are refused. A miss returns `pattern_timeout`.
- **Result.** `--result-rect` and `--result-regex` (named groups become `data`, flag `g` in `--result-regex-flags` gives an array), `--final-rect` for the drift region.

## Command line

Every command has `--help`.

| Command | What it does |
| --- | --- |
| `daemonize` | Open the Studio on the current folder |
| `daemonize record <url>` or `--type tui -- <program>` | Record a workflow |
| `daemonize compile [file]` | Write the MCP server, OpenAPI document and Kiro Power |
| `daemonize serve [dir]` | Run the compiled MCP server over stdio |
| `daemonize studio [dir]` | Open the Studio |
| `daemonize merge <base> <newer>` | Merge two workflow files |
| `daemonize sandbox build [dir]` | Build the Docker image used for replay |
| `daemonize mcp` | The Studio as an MCP server, used by the agent (`--workspace <dir>`) |

Generated in the output folder (default `daemonize-out/`):

| File | What it is |
| --- | --- |
| `mcp-server.js`, `package.json` | One MCP tool per workflow, with run-time modules; does not import from `src/` |
| `openapi.json` | OpenAPI 3.1 document, validated against the official meta schema |
| `plugin.json`, `mcp.json`, `POWER.md`, `skills/<name>/SKILL.md` | The Kiro Power |
| `tests/` | A fast-check property suite per tool: valid payloads pass, invalid ones fail |
| `name-map.json` | Which workflow became which tool name |
| `sandbox/` | Dockerfile inputs for `--sandbox docker` |

- `compile`: `-o <dir>`, `--install` (run `npm install` in the output folder; needed when that folder is outside the repository), `--http [auto|off]`, `--suggest`, `--heal-support`, and the sandbox options below.
- `serve`: `--timeout <ms>` (default 30000), `--step-timeout <ms>` (default 8000), `--strict` (default) or `--heal`, `--sandbox docker`.

## Docker sandbox

One throw-away container per call:

```bash
daemonize sandbox build daemonize-out               # build the image once
daemonize serve daemonize-out --sandbox docker
```

- Limits: `--memory` (MB, default 512), `--cpus` (default 1), all capabilities dropped, no new privileges, no implicit image download.
- Only the folders you share are visible: `--mount host:container[:ro]`. A terminal program gets no network; a web page gets a bridge network.
- `record` and `compile` store `--sandbox-image`, `--sandbox-package`, `--sandbox-install`, `--sandbox-network` in the workflow file. `sandbox build [dir]` accepts `--image`, `--package`, `--install`, `--network`, `--tag`, `--no-cache` and `--print` (prints the Dockerfile and builds nothing).
- `--sandbox-command` and `--sandbox-url` of `serve` change what is started or opened in the container.

## Options that use an AI model

Daemonize works without any API key: recording, building, replaying, approvals and tests call no model. Two options, off by default, can
use one. Set these in the environment of the command:

| Variable | Value |
| --- | --- |
| `DAEMONIZE_MODEL_PROVIDER` | `anthropic`, `openai` or `openai-compatible` |
| `DAEMONIZE_MODEL_NAME` | The model to call |
| `DAEMONIZE_MODEL_API_KEY` | The key (else `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`) |
| `DAEMONIZE_MODEL_BASE_URL` | Required for `openai-compatible` |

- **Suggestions.** `daemonize compile --suggest` writes `<file>.suggestions.json` with proposed names, descriptions, Variables and a result zone for you to review. With a model configured it asks it; otherwise fixed rules make the proposals.
- **Repair (heal).** `daemonize compile --heal-support`, then `daemonize serve --heal`: when no locator finds the control of a step, a vision model looks for it on a screenshot, which is sent to the provider.
