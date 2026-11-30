# Daemonize

**Live demo:** [Daemonize Studio](https://cyrilleadjalala.github.io/deamonize/) (sample data, simulated playground).

**Turn software that has no API into tools an AI agent can call.**

You use a legacy web admin or a terminal program once. Daemonize records what you did, lets you mark the fields that change as typed
inputs, and compiles an MCP server, an OpenAPI 3.1 document and a Kiro Power. Kiro can then run the same task on its own, with a
validated payload, in a fresh browser or terminal, and get back structured data. Actions that change data can wait for your approval.

Built with [Kiro](https://kiro.dev) for Kiroween 2026, category **Frankenstein**: a headless browser, a terminal emulator, a recorded
workflow model and a server compiler stitched into one tool.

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
| Docker | Only the [Docker sandbox](docs/recording.md#docker-sandbox) and the Docker examples |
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

In Kiro, open the **Extensions** view, search for `Daemonize` and press **Install**. The extension is published on
[Open VSX](https://open-vsx.org/extension/daemonize/daemonize-kiro). A Daemonize icon appears in the activity bar, with
four panels: **Actions**, **Credentials**, **Kiro** and **Activity**.

To install it from a file, download `daemonize-kiro-0.1.0.vsix` from the
[release page](https://github.com/cyrilleadjalala/deamonize/releases/tag/v0.1.0), or build it from the repository folder:

```bash
cd kiro-extension
npm ci
npm run package
kiro --install-extension daemonize-kiro-0.1.0.vsix --force
cd ..
```

No `kiro` command? In Kiro, open the Extensions view, choose **...**, then **Install from VSIX...** and pick the file. Then run
**Developer: Reload Window**.

If you skipped step 1, the extension offers **Install Daemonize**: it downloads this repository from GitHub (git is needed) and builds
it in a folder of its own, for the extension only; the Daemonize agent still needs the `daemonize` command of step 1. Settings and
details: [kiro-extension/README.md](kiro-extension/README.md).

### Update or remove

- Update: `git pull`, then `npm ci`; for the extension, update it in the Extensions view, or build it again as in step 2 and reload the window.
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

Without Kiro, run `daemonize` in an empty folder: the [Studio](docs/studio.md) opens in your browser and offers the same steps.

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

## The Daemonize agent

A Kiro agent that builds a tool with you in chat. It cannot write files or run commands, and compiling, testing and installing need
your approval. It needs the `daemonize` command on your PATH (`npm link`).

With the extension:

1. In the **Actions** panel, press **Build a tool with the Daemonize agent**.
2. The first time, accept **Add the Daemonize agent** and choose *All projects* or *This project only*.
3. Choose `daemonize` in the agent list at the bottom of the chat, if it is not already chosen.

With the Power instead:

1. In Kiro, open the **Powers** panel.
2. Choose **Install from folder** and pick the `power` folder of this repository, or **Install from repository URL** with its address.
3. Choose `daemonize` in the agent list, and keep Daemonize open for the approvals.

## Documentation

| Page | What is in it |
| --- | --- |
| [The Studio](docs/studio.md) | Record, review, test and connect from a browser page |
| [Recording and the command line](docs/recording.md) | Web and terminal recording, every command, the Docker sandbox, the options that use an AI model |
| [Daemonize in Kiro](docs/kiro.md) | Connecting a tool, approvals, activity, the agent and the Power |
| [Credentials and secrets](docs/secrets.md) | What is never stored, where values are kept, how a call gets them |
| [Replay model](docs/replay-model.md) | How a step is replayed, strict and heal modes, results and error codes |
| [Testing and examples](docs/testing.md) | The test suite, and two programs we did not write: Adminer on PostgreSQL and the `sqlite3` shell |
| [Troubleshooting](docs/troubleshooting.md) | What to do when something fails |

## Security

- Workflows hold secret names only. Recorded HTTP requests are redacted. Typed text you did not mark is stored as typed, and the CLI warns about it.
- `--sandbox docker`: one container per call, memory and CPU limits, capabilities dropped, no new privileges, no implicit image pull, no network for terminal targets, only the folders you `--mount`.
- Strict is the default. In heal mode the model only locates an element; it never decides the workflow and never edits the workflow file.
- Studio: loopback by default, per-run token, Host and Origin checks, no CORS header, CSP `default-src 'self'`.

## Built with Kiro

The [`.kiro/`](.kiro) folder is part of the repository. The table lists each Kiro feature the project used. The numbers were counted on 30 November 2026.

| Kiro feature | What we did | Why it mattered | Numbers |
| --- | --- | --- | --- |
| Spec: `daemonize` (`.kiro/specs/daemonize/`) | Record, schema, compiler, Kiro Power and sandbox; a second round added strict and heal modes and secrets. | Everything else builds on it. | 19 requirements, 116 task lines (115 checked), 21 properties |
| Spec: `studio-first-flow` | Record, mark variables, build and test in one browser page. | Usable without a terminal. | 14 requirements, 104 task lines (104 checked), 25 properties |
| Spec: `studio-first-recording-fixes` (bugfix spec) | Bug conditions of the first recording in the Studio. | States each defect before the fix. | 15 defects, 49 task lines (4 checked), 11 properties |
| Spec: `nextjs-spa-replay-fixes` (bugfix spec) | Replay of Next.js single-page applications. | Same bugfix method. | 12 defects, 33 task lines (33 checked), 8 properties |
| Spec: `kiro-global-connect-vault-bridge` | A tool for all projects, sharing the secret vault. | Credentials stay out of Kiro's settings. | 10 requirements, 96 task lines (96 checked), 21 properties |
| Spec: `kiro-thin-extension` | The Kiro extension (`kiro-extension/`). | The tools are in the Kiro sidebar. | 17 requirements, 66 task lines (66 checked), 22 properties |
| Spec: `user-journey-improvements` | Plain-language screens, first-action help, activity views. | Fewer steps for a new user. | 24 requirements, 118 task lines (118 checked), 33 properties |
| Spec: `kiro-native-agent-and-firewall` | Agent, skill, Studio MCP, Power, approvals and audit log. | Kiro builds and runs tools; a person approves each write. | 30 requirements, 102 task lines (102 checked), 36 properties |
| Spec: `result-zone-selector-robustness` | Short, stable selectors for the result of an action. | The result survives small page changes. | 11 requirements, 47 task lines (47 checked), 22 properties |
| Spec: `studio-kiro-power-install` | Install and remove a Power from the Studio. | No manual copying. Checks T1, T5, T6 and part of T2 (`docs/kiro-power-install-manual-test.md`) ran on 25 November 2026, mostly with Kiro CLI. | 16 requirements, 58 task lines (47 checked), 18 properties |
| Steering (`.kiro/steering/`) | `product.md`, `tech.md`, `structure.md` always loaded; `testing-pbt.md` for tests, `src/pbt/` and `src/validator/`. | Rules stated once, not in each task. | 4 files |
| Hooks (`.kiro/hooks/`) | `typecheck-on-save`, `tests-on-core-change`, `keep-spec-in-sync`, `secret-scan-on-save`. | Errors, spec drift and committed secrets show up at save time. | 4 files |
| Property-based testing defects | Properties written from the specs, tested with fast-check. | Found defects that example tests missed. | 5 listed below; 146 test files carry a `Feature:` tag, 147 use `fast-check` |
| Parallel sub-agents (spec-task-execution) | One serial group, then fifteen groups with disjoint files, one sub-agent each. | Parallel work without edit conflicts. | 1 plan, 16 groups |
| Builder_Agent (`.kiro/agents/daemonize.md`) | A custom agent that builds tools through the Studio MCP, with no shell and no file writes. | You say what you want and approve the risky steps. | 7 tools allowed, 6 tools ask |
| Builder_Skill (`.kiro/skills/daemonize-builder/SKILL.md`) | The journey the agent follows and the secret rules. | Loaded only when needed. | 1 file |
| Studio_MCP (`daemonize mcp`, `src/studio/mcp/`) | An MCP server over the Studio. | The agent and the person share the same approvals. | 13 tools, 6 source files |
| Daemonize_Power (`power/`) | `POWER.md`, `mcp.json`, agent, skill and steering. | One install gives Kiro everything. | 6 files |

To check the counts: requirements are the `### Requirement` headings of `requirements.md`, task lines the checkboxes of `tasks.md`, properties the distinct `Property N` of `design.md`.

Defects found by property tests, fixed and kept as tests:
- Graph merge was not commutative when one graph already held duplicate edges.
- Screen hashing is guarded by idempotence and equality properties, and a regression test keeps changing hidden tokens (seen on Adminer) out of the hash.
- A pattern wait could be stalled by a regular expression that backtracks catastrophically.
- The heal cache path could alias the workflow file through a junction or symlink.
- The recorder's own panel caused false drift on replay.

## How MCP extends Kiro

Daemonize gives Kiro an MCP server of its own, `daemonize mcp` (the Studio_MCP). It lets the Daemonize agent (`.kiro/agents/daemonize.md`) drive the same Studio a person uses: list the existing actions, start a recording, read its status, build the tool and test it. Compile, test and install each raise an approval request in the Studio (or in the Activity panel of the Kiro extension) that only a person can answer. The agent never receives a secret value.

[docs/dogfooding.md](docs/dogfooding.md) gives the steps on a real application, Adminer in `examples/adminer`.

## What Kiro did not do

- The commits that start with `fix` are repairs made after the first version of a feature.
- The Adminer workflows in `examples/adminer/daemonize.workflows.json` come from `examples/adminer/record-workflows.mjs`, a script that drives the recorder. The Daemonize agent did not record them.
- Docker for the Adminer stack, and every approval and every typed password, are done by a person.
- Agent output was sometimes wrong and was corrected or discarded by hand. No log of these cases was kept, so there is no count and no list, and we do not claim one.
- Kiro features not used: the Kiro Crew application (out of scope in the spec of `kiro-native-agent-and-firewall`), and a full visual unification of the Studio and the extension beyond what the specs needed.
- Two assumptions are not verified:
  1. Whether Kiro applies the `requestTimeout` of a settings entry (set to 300000 in `.kiro/agents/daemonize.md`) to the per-call timeout of an MCP server. The documented default is 120000. A long compile or test could time out if it does not.
  2. The working directory of a server that Kiro starts. The Studio_MCP is started with `daemonize mcp` and may assume a folder that Kiro does not use.

## License

[MIT](LICENSE)
