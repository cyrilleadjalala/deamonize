# Daemonize

**Live demo:** [Daemonize Studio](https://cyrilleadjalala.github.io/deamonize/), sample data only.

**Turn software that has no API into tools an AI agent can call.**

You use a legacy web admin or a terminal program once. Daemonize records what you did, lets you mark the fields that change as typed
inputs, and compiles an MCP server, an OpenAPI 3.1 document and a Kiro Power. Kiro can then run the same task on its own, with a
validated payload, in a fresh browser or terminal, and get back structured data. Actions that change data can wait for your approval.

Built with [Kiro](https://kiro.dev) for Kiroween 2026, category **Frankenstein**: a headless browser, a terminal emulator, a recorded
workflow model and a server compiler stitched into one tool.

## Contents

- Start here: [Install](#install), [Your first tool in Kiro](#your-first-tool-in-kiro), [Try it with a terminal program](#try-it-with-a-terminal-program)
- Use it: [Studio](#the-studio), [Recording a web application](#recording-a-web-application), [Recording a terminal program](#recording-a-terminal-program), [Connect a tool to Kiro](#connect-a-tool-to-kiro), [Credentials and secrets](#credentials-and-secrets), [Approvals and activity](#approvals-and-activity), [The Daemonize agent](#the-daemonize-agent), [Command line](#command-line)
- Options: [Docker sandbox](#docker-sandbox), [Options that use an AI model](#options-that-use-an-ai-model)
- When something fails: [Troubleshooting](#troubleshooting), [Known limitations](#known-limitations)
- Project: [Why](#why), [Examples](#works-on-real-software), [Replay model](#replay-model), [Testing](#testing), [Built with Kiro](#built-with-kiro)

## Why

An agent can call an MCP tool or an HTTP API. It cannot call a PHP admin page, a vendor console or a command-line shell that only
exists as a screen. Rewriting those tools is not an option, and asking a model to click through them on every run is slow, costly and
unsafe. Daemonize records the path once and replays it deterministically.

```
record  ->  compile  ->  add the tool to Kiro  ->  the agent calls it
```

1. **Record.** Use the application in a browser window (web) or in your terminal (`--type tui`). Mark inputs as **Variables**; passwords are kept as **secrets**. The path is a **Workflow**.
2. **Compile.** Daemonize infers a JSON Schema per workflow and writes the output folder.
3. **Call.** The server validates the payload first, then starts fresh at the recorded start state, replays every step, and returns `data`, `text` and flags such as `drifted`.

## Install

### What you need

| Need | For |
| --- | --- |
| [Node.js](https://nodejs.org) 20 or newer, and [git](https://git-scm.com) | Everything |
| [Kiro](https://kiro.dev) | Using your tools in chat, the extension and the agent. Daemonize also runs without it |
| Docker | Only the [Docker sandbox](#docker-sandbox) and the Docker examples |
| Python 3, `make` and a C++ compiler | Linux only: the terminal support (`node-pty`) is compiled during the install |

These steps were checked on Windows 11. macOS and Linux have not been checked.

### 1. The program

Install it from this repository. Run these commands one after the other, in any terminal (PowerShell works):

```bash
git clone https://github.com/cyrilleadjalala/deamonize.git
cd deamonize
npm ci                               # installs the dependencies and builds the program
npx playwright install chromium      # the browser used to record and replay; on Linux add --with-deps
npm link                             # makes the `daemonize` command available everywhere
daemonize --version
```

Without `npm link`, write `node dist/cli/index.js` wherever this page says `daemonize`, from the repository folder. The extension and
the agent need the `daemonize` command, or its path in the extension setting `daemonize.cliPath`.

If Chromium cannot be installed, an installed Google Chrome or Microsoft Edge is used instead. `DAEMONIZE_CHROMIUM_PATH` chooses another browser.

### 2. The Kiro extension

From the repository folder:

```bash
cd kiro-extension
npm ci
npm run package
kiro --install-extension daemonize-kiro-0.1.0.vsix --force
cd ..
```

No `kiro` command? In Kiro, open the Extensions view, choose **...**, then **Install from VSIX...** and pick
`kiro-extension/daemonize-kiro-0.1.0.vsix`. Then run **Developer: Reload Window**. A Daemonize icon appears in the activity bar, with
four panels: **Actions**, **Credentials**, **Kiro** and **Activity**.

If you skipped step 1, the extension offers **Install Daemonize**: it downloads this repository from GitHub (git is needed) and builds
it in a folder of its own, for the extension only; the Daemonize agent still needs the `daemonize` command of step 1. Settings and
details: [kiro-extension/README.md](kiro-extension/README.md).

### Update or remove

- Update: `git pull`, then `npm ci`; for the extension, repeat step 2 and reload the window.
- Remove: first **Remove from Kiro** for each tool you added, then `npm rm -g daemonize` and `kiro --uninstall-extension daemonize.daemonize-kiro`.

## Your first tool in Kiro

Open a new, empty folder in Kiro (**File > Open Folder**) and click the Daemonize icon. Opening the panels starts Daemonize.

1. **New action.** Press **+** on the **Actions** panel. Give a name (for example `Find a customer`) and the web address where the task starts, then say whether to reuse your sign-in.
2. **Do the task once** in the browser window that opens. A small panel follows you:
   - for each value that changes from one call to the next, press **Make variable** right after typing or choosing it;
   - password fields are kept as secrets, never as values;
   - **Choose the result to capture** (or `Alt+Shift+R`), then click the table, list or text the tool must return. Skip it to return the whole page.
3. **Finish and save**, then **Save and add to Kiro**. **Test first** and **Save only** are also there.
4. **Credentials.** In the **Credentials** panel, set a value for each password the tool needs.
5. **Check.** **Actions** labels the tool *Reads only*, *Changes data* or *Deletes data*; **Kiro** shows where it was added and whether **Ask before changes** is on.
6. **Use it.** Reload the Kiro window if the tool is not listed yet, then ask in chat, for example: `Use the <tool name> power: find the customer Ada Lovelace.` The name is the one shown in the **Kiro** panel.
7. **Approve.** When a tool changes data, a notification asks first: **Approve** or **Deny**. Every call appears in **Activity**.

Without Kiro, run `daemonize` in an empty folder: the [Studio](#the-studio) opens in your browser and offers the same steps.

## Try it with a terminal program

This needs no website and no account. From the repository folder:

```bash
daemonize record --type tui -l greet_someone -n "Greeter" -- node tests/fixtures/greeter.mjs
```

1. At `Your name:`, type `Ada` and **do not** press Enter.
2. Press `Ctrl+]`, then `v`, to make it a Variable. Press Enter three times to accept the name, "required" and "text". (On a French keyboard, `Ctrl+]` is typed with `Ctrl+$`.)
3. Press Enter to send the name. At the menu, type `2` and press Enter. The program ends and the recording is saved.

```bash
daemonize compile --install
daemonize studio daemonize-out --open
```

In the page that opens, go to **Playground**, give another name and press **Call tool**. `Ctrl+C` in the terminal stops the Studio.

## The Studio

```bash
daemonize                     # no command: the same as `daemonize studio --open`; Ctrl+C stops it
daemonize studio --sample     # look around with fictitious data; prints the address to open
```

You can run the whole cycle from the Studio, without a terminal after the first command. With no workflow file yet, the first screen is a
welcome screen. Nothing is created on disk until you record.

| Page | What you do there |
| --- | --- |
| Overview | **+ New action**, the applications of the folder, **Recompile**, **Connect to Kiro** |
| Workflows | Every step of a tool, its risk and how it will be replayed; rename, describe, delete |
| Graph | The screens learned from the recordings |
| Schemas | The inputs and outputs of each tool, as JSON Schema |
| Tests | Run the generated property-based tests of each tool |
| Playground | Call a tool with your own values and see data, drift and the screen |
| Activity | Who asked for what, your answers, and each step |
| Credentials | Type each password or key once |

- **New action** asks for a name and a start address. Tick **Reuse my signed-in session** to keep your sign-in between recordings.
- **Build.** A recording is turned into a tool at once.
- **Test it** opens the playground with the new tool selected. It shows which credentials are configured or missing.
- **Several applications.** One folder can hold several sites: an address on another site starts a separate tool (kept in `daemonize.apps/`), and the Overview shows one button per application to switch. Each has its own name, derived from its address (for example `cycyly-vercel-app`), its own credentials and its own Kiro entry.

Options of `daemonize studio [dir]`: `--workflows`, `--graph`, `--port`, `--host`, `--allow-remote`, `--open`, `--sample`. Open the printed address; it carries the token.
Details, routes and guard rules: [docs/studio.md](docs/studio.md). Colours and components: [docs/design-tokens.md](docs/design-tokens.md).

Static demo with no server: `npm run build && npm run studio:build` writes `dist-demo/` (git-ignored). The playground there is a simulation and says so.
`.github/workflows/studio-demo.yml` publishes it to GitHub Pages on a push to `main`; Pages must be enabled once in the repository
(Settings > Pages > Source: GitHub Actions).
Live demo: [https://cyrilleadjalala.github.io/deamonize/](https://cyrilleadjalala.github.io/deamonize/) (sample data and a simulated playground: no real application is driven).

## Recording a web application

From the Studio or the extension (above), or from a terminal:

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

## Connect a tool to Kiro

**From the Studio.** **Connect to Kiro** asks where Kiro should offer the tool:

- **All my projects** (the default when you have a `~/.kiro` folder) writes into `~/.kiro`, as a **Kiro Power** or as a **Direct connection** (your Kiro settings plus one skill file).
- **Only this project** writes a direct connection into the `.kiro/` folder of the project you type.

The Studio previews the exact folder and files, says whether a settings file is backed up, and writes only after you confirm. Your other
Kiro tools are kept as they are. Reload the tool servers panel of Kiro or restart it. **Remove from Kiro** undoes one install.
**Keep Kiro up to date** (off by default) repeats the install after each successful try in the playground. **Copy MCP configuration** gives
the settings for another assistant.

The generated tool reads the credentials you saved in the Studio from the encrypted vault, so Kiro's files hold placeholders and never a value.

**By hand.** In Kiro, open the **Powers** panel, **Add Custom Power**, **Import power from a folder**, and choose the compiled folder
(`daemonize-out`). `mcp.json` holds the absolute path of `mcp-server.js`, so compile again if you move the folder. A folder imported this
way does not ask before changes, and takes its secrets from `DAEMONIZE_SECRET_<NAME>` environment variables, not from the values saved
for an application.

## Credentials and secrets

Detail: [docs/secrets.md](docs/secrets.md).

- Workflows and compiled files hold secret **names** only, never values.
- Type each value once, in **Credentials** (extension or Studio). Values are write-only and encrypted on your computer. An authenticator key (the key or the full `otpauth://` text) can be saved too: the code is computed at each call.
- At each call a secret comes from, in this order: the environment variable `DAEMONIZE_SECRET_<NAME>` of the server **when it is not empty**, then the value saved for this application, then a general value.
- A saved login (`storageState`) is referenced by path, and mounted read-only in Docker. It is never copied into the output.
- `npm run check:secrets` scans tracked and to-be-committed files for credential shapes and prints file, line and rule, never the value.

Saved sessions and the credential vault live in a per-user folder outside your project: Windows `%LOCALAPPDATA%\Daemonize`, macOS
`~/Library/Application Support/Daemonize`, Linux `$XDG_DATA_HOME/daemonize` or `~/.local/share/daemonize`. `DAEMONIZE_DATA_DIR` (an absolute
path) chooses another one. The folder is refused when it is the current directory, inside it, inside a git repository or inside the output
folder; sessions and credentials are then unavailable and the Studio says so.

## Approvals and activity

- A tool added to Kiro from the Studio or the extension has **Ask before changes** on when one of its actions changes or deletes data. Reading actions never ask.
- The question shows in Kiro (a notification and the **Activity** panel of the extension) and in the Studio. **Daemonize must be running**: keep the Daemonize sidebar or the Studio open. If nobody can be asked, or nobody answers within 90 seconds, the call is refused and nothing changes.
- Turn it on or off in the extension: in the **Kiro** panel, press the shield button on the line of the tool (**Change "Ask before changes"**).
- A server you start yourself asks only when `DAEMONIZE_ASK_BEFORE_CHANGES=true` is set.
- Each call is written to an audit log (`audit/audit.jsonl` in the data folder), shown by **Activity**. Secret values are not written.

## The Daemonize agent

A Kiro agent that builds a tool with you in chat: it starts a recording, you do the task, then it builds, tests and adds the tool. It
cannot write files or run commands, and compiling, testing, installing and changing an action each need your approval. It needs the
`daemonize` command on your PATH (`npm link`).

**With the extension.** Press **Build a tool with the Daemonize agent** (the **Actions** panel). The first time, accept **Add the Daemonize
agent** and choose *All projects* or *This project only*. Then choose `daemonize` in the agent list at the bottom of the chat, if it is not
already chosen.

**With the Power.** In Kiro, open the **Powers** panel, choose **Install from folder** and pick the `power` folder of this repository (or
**Install from repository URL** with the address of this repository), or run the extension command **Install the Daemonize Power**. Reload
the window if the server `daemonize-studio` is not listed in the MCP settings, and keep Daemonize open for the approvals.

**In this repository only,** you can instead copy `.kiro/settings/mcp.json.example` to `.kiro/settings/mcp.json` (the copy is ignored by git).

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
- **Repair (heal).** `daemonize compile --heal-support`, then `daemonize serve --heal`: when no locator finds the control of a step, a vision model looks for it on a screenshot, which is sent to the provider. Heal has been tested with scripted healers and a fake model only.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| `daemonize` is not recognized | Run `npm link` in the repository, then open a new terminal. In Kiro, restart it, or set `daemonize.cliPath` |
| PowerShell says that running scripts is disabled | Write `npm.cmd`, `npx.cmd` and `daemonize.cmd` instead, or use the Command Prompt |
| The browser does not start | `npx playwright install chromium`, or set `DAEMONIZE_CHROMIUM_PATH` |
| The extension says Daemonize is not installed | Install the program (step 1) or press **Install Daemonize** (git is needed), then run **Daemonize: Restart Daemonize** from the command palette |
| A call fails to sign in although the password is saved | A `DAEMONIZE_SECRET_<NAME>` variable of your system wins over the saved value. Remove it, then restart Kiro |
| `missing_secret` | Save the value in **Credentials** |
| "Daemonize could not ask you" | Open the Daemonize sidebar in Kiro (or the Studio), then ask again |
| The tool does not appear in Kiro | Reload the window, or the tool servers panel |
| `Ctrl+]` does nothing while recording a terminal program | Use the key at that position on a US keyboard (`Ctrl+$` on a French one) |
| A terminal tool fails with `pattern_timeout` and shows "Cannot find module" or "No such file" | Compile again from the folder where you recorded, or record with full paths |
| `drifted: true` | The last screen differs from the recorded one: other data, or a changed page. Check the result |
| Credentials are unavailable | Your data folder is inside a git repository or the project: set `DAEMONIZE_DATA_DIR` outside it |

## Works on real software

Two programs we did not write, each recorded, compiled and called over MCP.

| Example | Target | Outcome |
| --- | --- | --- |
| [`examples/adminer`](examples/adminer/README.md) | Adminer 6.1.1 on PostgreSQL 16, started with Docker Compose | Four tools: `list_customers`, `find_customers`, `open_customer_for_edit`, `rename_customer`. **Every step replays at Level 2 only**: Adminer is server-rendered, so there is no fetch/XHR to record and `--http auto` produces no Level 1 recipe. The password is a secret reference, rows are found by name (`AMBIGUOUS_ROW` on duplicates), and `status` is limited to an enum |
| [`examples/cli-sqlite`](examples/cli-sqlite/README.md) | The real `sqlite3` shell | Three tools: `add_note`, `list_notes`, `count_notes`. Screen-pattern waits on the `sqlite>` prompt, a 300x40 recorded size, a regex result zone. Values are validated by `pattern` and `maxLength` before any SQL is typed. `data` values are strings, and an empty table gives `result_zone_not_found` |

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

## Replay model

Detail: [docs/replay-model.md](docs/replay-model.md).

Each step is replayed by the most stable means available:

1. **Level 1, HTTP recipe.** The recorded fetch/XHR request with Variables and secrets bound in. Web only, with `compile --http`.
2. **Level 2, accessibility.** Role and name, with relational anchors and row bindings (a table row is found by a Variable, never by position).
3. **Level 3, vision.** Only with `--heal`, when Levels 1 and 2 failed or the page has no DOM.

| | STRICT (default, `--strict`) | HEAL (opt-in, `--heal`) |
| --- | --- | --- |
| A step that no locator can perform | Fails the call cleanly: `drifted: true`, `error: "step_failed"`, a diagnostic and a screenshot. Later steps do not run | Cache, recorded coordinates, then a vision model look for the element |
| Flag | `mode: "strict"` | `mode: "heal"`, `healed: true` |
| Write or delete steps | Never healed | Healed only with `allowHeal` on the step |
| Needs | Nothing | `compile --heal-support`, and `DAEMONIZE_MODEL_PROVIDER`, `_NAME`, `_API_KEY`, `_BASE_URL` |

| Result field | Meaning |
| --- | --- |
| `success`, `error` | Outcome and, on failure, a code |
| `drifted`, `driftChecked` | Final screen differs from the recorded one; `false` when no final screen was recorded to compare with |
| `healed`, `levels`, `mode` | Heal flag, level used per step, strict or heal |
| `data`, `text`, `title` | Structured result, visible text, page title |
| `failure` | Diagnostic: step, locators tried, screenshot path, last text, missing secret name |

Error codes: `validation`, `missing_secret`, `storage_state_missing`, `step_failed`, `pattern_timeout`, `http_failed`, `heal_unavailable`,
`result_zone_not_found`, `result_extraction_failed`, `sandbox_unavailable`, `timeout`. Their causes are in the detail page.

## Security

- Workflows hold secret names only. Recorded HTTP requests are redacted. Typed text you did not mark is stored as typed, and the CLI warns about it.
- `--sandbox docker`: one container per call, memory and CPU limits, capabilities dropped, no new privileges, no implicit image pull, no network for terminal targets, only the folders you `--mount`.
- Strict is the default. In heal mode the model only locates an element; it never decides the workflow and never edits the workflow file.
- Studio: loopback by default, per-run token, Host and Origin checks, no CORS header, CSP `default-src 'self'`.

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

## Built with Kiro

The [`.kiro/`](.kiro) folder is part of the repository. The table lists each Kiro feature the project used. Every number in the last column was counted in the repository on 25 November 2026 and can be checked with the command given under the table.

| Kiro feature | What we did | Why it mattered | Numbers |
| --- | --- | --- | --- |
| Spec: `daemonize` (`.kiro/specs/daemonize/`) | The first spec: record, schema, compile to an MCP server, OpenAPI and a Kiro Power, replay in a sandbox. A second round (strict and heal, secrets, real software) was added to the spec before it was built. | Everything else builds on it. Tasks ran one at a time against the requirements. | 19 requirements, 116 task lines (115 checked), 21 properties |
| Spec: `studio-first-flow` | The Studio: record, mark variables, compile and test in one browser page. | Gave a person without a terminal a way to use the tool. | 14 requirements, 104 task lines (104 checked), 25 properties |
| Spec: `studio-first-recording-fixes` (bugfix spec) | Bug conditions for the first-recording path of the Studio. | A bugfix spec states the defect before the fix. | 15 current-behaviour defects listed, 49 task lines (4 checked), 11 properties. Most tasks are not done. |
| Spec: `nextjs-spa-replay-fixes` (bugfix spec) | Bug conditions for replaying Next.js single-page applications. | Same bugfix method, on replay. | 12 current-behaviour defects listed, 33 task lines (33 checked), 8 properties |
| Spec: `kiro-global-connect-vault-bridge` | Connecting a tool to Kiro for all projects and sharing the secret vault with the generated server. | Credentials stay out of Kiro's settings files. | 10 requirements, 96 task lines (96 checked), 21 properties |
| Spec: `kiro-thin-extension` | The small Kiro extension (`kiro-extension/`). | The Studio is reachable from the Kiro sidebar. | 17 requirements, 66 task lines (66 checked), 22 properties |
| Spec: `user-journey-improvements` | Plain-language screens, first-action help, activity views. | Reduced the steps a new user needs. | 24 requirements, 118 task lines (118 checked), 33 properties |
| Spec: `kiro-native-agent-and-firewall` | The Builder_Agent, the Builder_Skill, the Studio_MCP, the Daemonize_Power, and the firewall of generated servers (approvals, audit log, trace). This README section is its last task group (G-Z). | Lets Kiro build and run tools with a person approving each write. | 30 requirements, 102 task lines (97 checked when counted), 36 properties |
| Spec: `result-zone-selector-robustness` | Makes the selector of the result zone short and stable when a person marks it while recording, and checks it again at generation and replay. | The result zone keeps working when the page changes a little. | 11 requirements, 47 task lines (43 checked when counted), 22 properties |
| Spec: `studio-kiro-power-install` | Lets the Studio install and remove a generated Power in Kiro's own folders (a Connect mode next to Direct_Mode). The property tests found a real bug: removing two Powers that share Kiro's files gave a different result depending on the removal order. It was fixed. | Installing in Kiro no longer needs manual copying. Of the real-Kiro checks T1-T7 (`docs/kiro-power-install-manual-test.md`), T1, T5 and T6 and the substitution part of T2 were run on 25 November 2026, mostly with Kiro CLI. T3, T4, T7 and the Powers panel of the Kiro window are not verified. | 16 requirements, 58 task lines (43 checked when counted), 18 properties |
| Steering (`.kiro/steering/`) | `product.md`, `tech.md`, `structure.md`, `testing-pbt.md`, always loaded. | Fixed the rules (strict by default, ES modules, how to write properties) so each task did not restate them. | 4 files |
| Hooks (`.kiro/hooks/`) | `typecheck-on-save`, `tests-on-core-change`, `keep-spec-in-sync`, `secret-scan-on-save`. | Type errors, broken core tests, spec drift and committed secrets showed up at save time. | 4 files |
| Property-based testing defects | Properties written from the specs found real defects (listed below). | They were not found by the example tests. | 5 defects listed below. 146 test files carry a `Feature:` tag, 144 use `fast-check`, 117 files sit in `tests/property/`. |
| Parallel sub-agents (spec-task-execution) | The `kiro-native-agent-and-firewall` design splits the work into one serial seam group and fifteen groups that run in parallel, each owning disjoint files. A conductor dispatches one sub-agent per group, and G-Z runs last. | Disjoint file ownership let groups run at the same time without edit conflicts. | 1 plan, 16 groups (`design.md`, the work-split section). Each group's task lines are in `tasks.md`. |
| Builder_Agent (`.kiro/agents/daemonize.md`) | A custom Kiro agent that builds a tool by calling the Studio_MCP. It cannot write files or run commands. Reads and recording are allowed. Compile, test and install ask first. | A person can say what they want and approve the risky steps. | 1 agent file, 7 tools allowed, 6 tools ask, shell and file writes denied |
| Builder_Skill (`.kiro/skills/daemonize-builder/SKILL.md`) | A skill with the journey the agent follows and the secret rules. | The agent loads the guide only when the task needs it. | 1 file |
| Studio_MCP (`daemonize mcp`, `src/studio/mcp/`) | An MCP server over the Studio: list, record, compile, test and install actions. It is Daemonize's own use of Kiro's MCP feature. | The agent drives the same Studio a person uses, so the approvals are the same. | 13 tools, 6 source files |
| Daemonize_Power (`power/`) | A Kiro Power: `POWER.md`, `mcp.json`, the agent, the skill and a steering file. | One install gives Kiro the server, the agent and the rules. | 6 files |

Commands used: spec folders `Get-ChildItem .kiro/specs -Directory`; requirements `Select-String -Pattern '^### Requirement \d+'` on `requirements.md`; task lines `Select-String -Pattern '^\s*- \[[ x~-]\]'` on `tasks.md` (sub-tasks included), checked lines `'^\s*- \[x\]'`; properties are the distinct `Property N` numbers in `design.md`; bugfix defects are the `1.N` items of "Current Behavior" in `bugfix.md`; test files `Get-ChildItem tests -Recurse -Filter *.test.ts` (382 files, of which 159 unit, 117 property, 70 integration and 36 extension); Studio_MCP tool names in `src/studio/mcp/tool-names.ts`; the repository has 139 commits (`git rev-list --count HEAD`), 14 of them start with `fix`. The task counts of `kiro-native-agent-and-firewall` change while it is being built.

Defects found by property tests, fixed in the code and kept as tests:
- Graph merge was not commutative when one graph already held duplicate edges (first checkpoint).
- Run-time screen hashing and DOM normalization: the idempotence and equals-`ScreenHasher` properties (P9) guard it. Changing hidden CSRF token values (seen on Adminer) do not change the hash (`tests/unit/adminer-regressions.test.ts`).
- A pattern wait could be stalled by a regular expression that backtracks catastrophically. The matcher is now time-boxed and refuses such patterns (P16).
- The heal cache path could alias the workflow file through a junction or symlink. Aliasing paths are refused (P15).
- The recorder's own UI caused false drift on replay. It is excluded from the hash (commit `9aee1e9`).

## How MCP extended Kiro while we built this

Daemonize gives Kiro an MCP server of its own, `daemonize mcp` (the Studio_MCP). The Daemonize agent (`.kiro/agents/daemonize.md`) uses it to record, compile and test a tool on a real application, Adminer in `examples/adminer`. The agent lists existing actions, starts a recording, reads its status, builds the tool and tests it. Compile, test and install each raise an approval request in the Studio (or in the Activity panel of the Kiro extension) that only a person can answer. The agent never receives a secret value.

The steps are in [docs/dogfooding.md](docs/dogfooding.md). That page has a table of the calls made during development, and the table is still empty. The steps have been written and checked against the tool names in the code, but the maintainers have not yet run them with the agent and copied the Audit Log into the table. Until they do, this README makes no claim about what the agent built.

## What Kiro did not do

- The commits that start with `fix` are repairs made after the first version of a feature.
- The Adminer workflows in `examples/adminer/daemonize.workflows.json` come from `examples/adminer/record-workflows.mjs`, a script that drives the recorder. The Daemonize agent did not record them.
- Docker for the Adminer stack, and every approval and every typed password, are done by a person.
- Agent output was sometimes wrong and was corrected or discarded by hand. No log of these cases was kept, so there is no count and no list, and we do not claim one.
- Kiro features not used: the Kiro Crew application (out of scope in the spec of `kiro-native-agent-and-firewall`), and a full visual unification of the Studio and the extension beyond what the specs needed.
- Two assumptions are not verified:
  1. Whether Kiro applies the `requestTimeout` of a settings entry (set to 300000 in `.kiro/agents/daemonize.md`) to the per-call timeout of an MCP server. The documented default is 120000. A long compile or test could time out if it does not.
  2. The working directory of a server that Kiro starts. The Studio_MCP is started with `daemonize mcp` and may assume a folder that Kiro does not use.

## Known limitations

- Adminer has no Level 1: server-rendered pages give no HTTP recipe. Every step runs at Level 2.
- Recording happens on the host. Recording inside a container is not implemented.
- Terminal Variables are whole typed texts. A value inside an SQL statement is typed in pieces, and the safety comes from the `pattern` and `maxLength` of the Variable.
- Terminal `data` values are strings. An empty result gives `result_zone_not_found`, not an empty array.
- Heal mode is tested with scripted healers and a fake model only, not against a real model.
- Canvas steps (no DOM) only replay in heal mode, through recorded coordinates or the model.
- Replay in Docker of a web target that listens on the host loopback was verified on Docker Desktop for Windows only.
- Windows `sqlite3.exe` was not tried. The generated server drives Docker with the `docker` command; `SandboxManager` (dockerode) is a library tested against a fake Docker.
- On Windows, `node-pty` prints an `AttachConsole failed` trace when it stops a process. It is harmless.
- The first call in Docker is slow (a container and a Node process per call).
- The install steps and the guides of this page were checked on Windows 11 only.
- **Ask before changes** is changed from the Kiro extension; the Studio has no switch for it.

## License

[MIT](LICENSE)
