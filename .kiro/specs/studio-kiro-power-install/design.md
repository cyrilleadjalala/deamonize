# Design Document: studio-kiro-power-install

## Overview

This design adds a second install mode, Kiro Power mode, to the Studio's Power_Installer. Today "Connect to Kiro" writes one MCP entry and one skill (Direct connection mode). In Kiro Power mode the Studio registers the Compiled_Folder as a local Kiro Power: it adds one entry to `~/.kiro/powers/registries/user-added.json`, one entry to `~/.kiro/powers/installed.json`, and writes a small, sanitized copy into `~/.kiro/powers/installed/<name>/`. It uses the same all-or-nothing transaction (`power-fs.ts`), the same install records and the same placeholder rules as Direct mode.

Everything is an addition. A request with no `mode` is a Direct connection request and produces the same files, the same Preview and the same answer as today. `daemonize-power.ts`, its routes and its record slugs keep their behavior. The Kiro file formats are an undocumented, observed detail (assumption A1), so the writer is built to refuse anything it does not recognize and to change nothing it does not own.

The work has seven parts:

1. **Pure registry helpers** (`src/studio/power-registry.ts`): parse, upsert and remove entries of the two Kiro files, preserving every unknown field.
2. **Power_Copy builder** (`src/studio/power-copy.ts`): an allow-list copy of the Compiled_Folder with a rebuilt, placeholder-only `mcp.json`, and a structural check for plain secrets.
3. **Shared confinement** (`src/studio/kiro-confine.ts`): the `confineKiro` and `checkTargets` logic that `power-installer.ts` and `daemonize-power.ts` each carry today, extracted once, plus a "move aside" transaction step for large folders in `power-fs.ts`.
4. **Power mode engine** (`src/studio/power-mode.ts`): plan, preview, perform (including the exclusive-mode switch), remove, `setApproval` and auto-update for Power mode. `power-installer.ts` delegates to it.
5. **Records and settings**: `install-records.ts` and `auto-add-store.ts` gain an optional `mode` and, for Power mode, a small extra part. Old files load unchanged.
6. **Routes and contracts**: `mode` is the only new request field. `info` gains `mode` and `kiroPowersExists`.
7. **Studio UI**: a "Kiro Power / Direct connection" choice in `connect.js`, a file list that shows every outcome including `remove`, and no "Add as a Kiro Power instead" button.

### Decisions in one place

| # | Question | Decision | Rejected alternatives |
|---|---|---|---|
| 1 | Open question 1: write Kiro files directly? | Yes, with a fail-safe. The writer changes only the entry of the Power_Name, refuses (409, nothing written) on any shape it does not recognize, and the refusal message points to Direct connection. | Keeping the manual "Open the Powers panel" steps button: forbidden by Requirement 12.4 and it is the problem being solved. Writing nothing and only opening the panel: not one click. |
| 2 | Open question 2: content of `installed/<name>/` | Allow-list: `POWER.md`, `plugin.json`, a rebuilt `mcp.json`, and the regular files under `skills/`. `args` keeps the absolute path of the Compiled_Folder `mcp-server.js` (A4). No `.js` or `.ts` file is copied. | A full copy like Kiro's own: large, carries `node_modules`, `.daemonize`, saved logins. Copying `mcp-server.js` and the replay files as proposed in the requirements: the copy would never run (args point to the Compiled_Folder) and it would drift from it. Needs a real Kiro check, see T6. |
| 3 | Open question 3: does Kiro re-copy? | Cannot be decided from code. The design does not depend on the answer: the Compiled_Folder `mcp.json` is already placeholder-only and is never changed (Requirement 5.3), so a re-import by Kiro cannot leak more than the source holds. Checked on a real Kiro, see T2. | Making Daemonize watch and re-sanitize `installed/<name>/mcp.json`: a background process that fights Kiro. |
| 4 | Open question 4: project Direct next to global Power | Accepted. The Preview carries a notice that the project copy remains (Requirement 4.8). A project install never removes a global Power, and a global install never removes a project entry. | Blocking: it would stop a user who wants a project-only setting next to the global Power. |
| 5 | Open question 5: wording | "Direct connection" for the mcp mode, "Kiro Power" for the power mode. | A test change to allow "MCP server": `TECHNICAL_TEXTS` is pinned by an exact test and Requirement 13.4 forbids growing it. |
| 6 | Open question 6: auto-update file version | `mode: "power"` is written with `v: 2`. `mode: "mcp"` is written with `v: 1` and no `mode` field, byte-compatible with today. The reader accepts `v` 1 or 2. An older Studio reads `v: 2` as invalid, so it reports auto-update as off. That fails closed: an older Studio never writes a Direct entry for a setting that means Power. | No bump, an extra `mode` field in `v: 1`: an older Studio would ignore `mode` and write Direct entries next to the Power, which breaks the exclusive rule A3. |
| 7 | Open question 7: Kiro running during writes | A "reload Kiro" message (existing `connectedReload`), plus a re-read of both Kiro files immediately before the commit. If their bytes changed since the plan, the install stops with 409 and a plain "Kiro changed these files, try again". No lock detection. | Lock files or process detection: Kiro documents neither, and a stale lock would block installs. |
| 8 | Open question 8: remote and agent | No change. Every route keeps `remote: 'blocked'`. The agent allow-list stays as it is. See RC-1. | A read-only status route for the extension: not asked, not needed (the extension never sends `mode`). |
| 9 | Open question 9: `waitUntil: 'commit'` | Kept as its own optional group (G-R16) with the fallback of leaving `mcp-generator.ts` unchanged. Locators wait for their element, so a step does not need `load`. Whether another site needs `load` before the first step needs a real run, see T7. | Folding it into the Power work: the change touches the generated server of every user. |
| 10 | Order of writes and where the record goes | Power mode stores the Install_Record before the commit and restores the prior record if the commit fails. | The Direct order (commit, then record, then undo by a second transaction): undoing a removed folder tree or an exclusive-mode switch by a second transaction is not reliable. A record whose files are absent is harmless (removal handles it). Files without a record are not. |
| 11 | Creating and removing `installed/<name>/` inside `beginTransaction` | Creation: plain `write` of each file. `beginTransaction` already creates missing folders and removes the ones it created on failure. Update: only files whose bytes differ are written, plus removal of files the previous record owns and the new copy no longer has. Removal: a new `removeDirAside` step renames the folder aside and deletes it after the commit succeeded. | `removeDir` as it is: it reads every file of the folder into memory before deleting, and Kiro's own copy has `node_modules`. Deleting the whole folder and rewriting it on every update: rewrites Kiro-owned files and changes modification times. |
| 12 | Exclusive-mode switch | One transaction. Direct removal and Power removal are extracted from `remove()` into functions that queue operations on a given transaction, so `remove()` and the switch use the same code. | Two transactions in sequence: a crash between them leaves both modes installed or neither. |
| 13 | Sharing the plain-secret check (Requirement 5.7) | A new pure function `findPlainEnvSecrets(config)` in `power-copy.ts`. Tests use `scanForSecretShapes` from `scripts/lib/secret-scan.mjs` as an independent oracle on the written bytes. See RC-2. | Importing `scripts/lib/secret-scan.mjs` from `src/`: `tsconfig.json` has `rootDir: src` and the script is not in the npm package. Moving the scanner into `src/`: it changes `check:secrets`, which is out of scope. |
| 14 | Shared confinement | `kiro-confine.ts` exports `confineKiro`, `confineRecordRoot` and `checkTargets` with one option object. `power-installer.ts` and `daemonize-power.ts` keep thin private wrappers that call it, so their behavior and error codes stay identical. | A copy in the Power writer (Requirement 15.2 forbids it). `power-installer.ts` importing from `daemonize-power.ts`: wrong dependency direction. |
| 15 | Default mode in the UI | `power` when scope is `global` and `kiroPowersExists` or `kiroHomeExists` is true. Otherwise `mcp`. The API default stays `mcp`. | The same default in the API: it would change every existing caller. |

### Research summary

The code was read before designing. Facts that shape the design:

- `power-installer.ts` (735 lines) already has the pieces to reuse: `plan` and `perform` with a single transaction, `readSource` (rebuilds the entry with `buildServerEntry`), `resolveAsk`, confirmations with a 10-minute single-use TTL, `remove` that restores a backup only when the hash still matches, and `runAutoAdd` that returns `unchanged` when the bytes already match. Power mode follows the same shape and lives in a new file so that this file does not grow past reading size.
- `power-fs.ts` `beginTransaction`: `write` creates missing folders with `mkdir` and records the first folder created, so a rollback removes exactly the folders the transaction created. `removeDir` snapshots every file under the folder in memory before removing it. It writes through a temporary file and a rename.
- `install-records.ts` validates a record strictly in `toRecord` and drops every field it does not list. An older Studio that rewrites the file would drop the new Power part. This is a downgrade hazard and is stated in Error Handling. The file keeps `v: 1`: an older Studio rejects any other value and would then list no install at all.
- `info()` lists the records of the active application only, filtered by slug. Requirement 10.5 says "every stored record". See RC-7.
- `src/studio/agent-access.ts` already lists `GET /api/power/info`, `POST /api/power/preview` and `POST /api/power/install` for the agent principal. Requirement 11.1 says none of these routes is in the allow-list. See RC-1.
- `findPlainSecrets` (`src/workflow/workflow-set.ts:451`) takes a `WorkflowSet`. It is not what `npm run check:secrets` calls (that script calls `scanFiles` from `scripts/lib/secret-scan.mjs`). See RC-2.
- `package.json` has no `typecheck` script. Requirement 14.8 names `npm run typecheck`. G0 adds `"typecheck": "tsc --noEmit"`.
- The existing UI test counts radios with `fieldset#connect-scope input[type=radio]` (`connect-view.test.ts:120`). A second fieldset `#connect-mode` does not change that count, so Requirement 14.7 holds.
- `kiro-extension` calls `/api/power/info`, `/api/power/preview`, `/api/power/install` and `/api/power/remove` and never sends `mode`. Its requests keep the Direct behavior, so it never receives the outcome `remove`.
- Kiro documents only the user flow ([Install powers](https://kiro.dev/docs/powers/installation)). The two JSON files are observed on one machine, 2026-11-21 (the latest date in the tests folder listing, used as the A1 observation date for the code comment; the implementer replaces it with the date of the real check in T1).

### Behavior changes named by the requirements

1. `POST /api/power/preview` and `POST /api/power/install` accept `mode`. Without it nothing changes.
2. The button "Add as a Kiro Power instead" and `COPY.powerInstead`, `powerLead`, `powerSteps1` to `powerSteps3` are removed. The key list of `tests/property/connect-copy.property.test.ts` is updated in the same commit (the list is data, no assertion changes).
3. `GET /api/power/info` answers `kiroPowersExists` and each install carries `mode`.
4. `PowerFilePlan.outcome` gains `remove` (shown only in a Preview that removes the other mode).

## Architecture

```mermaid
flowchart TD
  UI[connect.js: mode radios, file list] -->|POST preview/install with mode| R[routes/power.ts: validate mode, unknown fields]
  R --> I[power-installer.ts: StudioPowerInstaller]
  I -->|mode mcp or no mode| D[Direct path, unchanged]
  I -->|mode power| M[power-mode.ts: PowerModeEngine]
  M --> C[power-copy.ts: Power_Copy + findPlainEnvSecrets]
  M --> G[power-registry.ts: parse, upsert, remove]
  M --> K[kiro-confine.ts: confineKiro, checkTargets]
  D --> K
  DP[daemonize-power.ts] --> K
  M --> T[power-fs.ts: beginTransaction, removeDirAside]
  D --> T
  M --> S[install-records.ts, auto-add-store.ts]
  D --> S
```

### Install in Power mode

```mermaid
sequenceDiagram
  participant UI
  participant I as StudioPowerInstaller
  participant M as PowerModeEngine
  participant FS as Kiro files
  UI->>I: preview(scope=global, mode=power)
  I->>M: plan(app, allowForeign=false)
  M->>FS: read registry, installed (lstat, size, parse)
  M-->>I: Plan (no write)
  I-->>UI: Preview + confirmationId(mode=power)
  UI->>I: install(confirmationId, mode=power)
  I->>M: plan again, check confirmation facts
  M->>FS: re-read both files, compare with plan
  M->>I: records.put(new record)
  M->>FS: one transaction: backups, removals, copy, registry, installed
  alt commit fails
    M->>I: restore prior record
    M-->>UI: 500, files as before
  end
  M-->>UI: written paths, placeholders, missing secrets
```

### Security analysis

- **Where writes can go.** Only inside `~/.kiro/powers/` (Power mode), `~/.kiro` (Direct mode) and the App_Data_Dir. The real `~/.kiro` is confined to the real home by `confineKiro`. The `powers` folder must not be a link and its real path must lie inside the real `~/.kiro`. Each target goes through `checkTargets` with the real powers folder as root and `walkParents` on, so a link at any level is refused with `POWER_TARGET_LINK`, and a real path outside is refused with `POWER_KIRO_OUTSIDE`.
- **Names.** The Power_Name is checked against `^[a-z0-9][a-z0-9-]{0,63}$` before any path is built, so `..`, separators and drive letters cannot reach a path.
- **Secrets.** `mcp.json` of the copy is rebuilt by `buildServerEntry`, never copied. The copy builder reads only the allow-listed names, and refuses links and deny-listed names under `skills/`. `findPlainEnvSecrets` runs on the rebuilt config and a failure writes nothing.
- **No execution.** Nothing in the Compiled_Folder is executed or imported (Requirement 11.9). The builder reads bytes only.
- **Race with Kiro.** The two Kiro files are re-read right before the commit. A change aborts the install.
- **Agent principal.** See RC-1: the allow-list keeps `preview` and `install`. A Power install by an agent still needs the confirmation id issued by a preview and bound to the mode. Removal stays owner only.

## Components and Interfaces

### 1. Contracts (`src/studio/contracts.ts`, `src/studio/messages/power.ts`, group G0)

```ts
export type InstallMode = 'power' | 'mcp';

export interface PowerFilePlan {
  /** Relative to `~/.kiro`, forward slashes. */
  path: string;
  outcome: 'create' | 'merge' | 'replace' | 'remove';
}
export interface PowerBackupPlan {
  /** Relative to `~/.kiro`, ends in `.bak`. */
  path: string;
  /** False when the file does not exist or the backup already exists. */
  willWrite: boolean;
}
export interface PowerNotice {
  code: 'kiro-missing' | 'powers-folder-created' | 'replaces-foreign' | 'removes-direct' | 'removes-power' | 'project-copy-remains' | 'adopts-existing';
  /** Plain-language sentence from `messages/power.ts`. May name a path, never a value. */
  text: string;
}
export interface InstallSummary {
  scope: InstallScope; slug: string; kiroPath: string; askBeforeChanges?: boolean;
  /** Added: `mcp` for every record written before this change. */
  mode: InstallMode;
}
export interface PowerInfo {
  // every field it has today, plus:
  kiroPowersExists: boolean;
}
export interface PowerPreview {
  // every field it has today, plus (present only when mode is `power`):
  mode?: 'power';
  backups?: PowerBackupPlan[];
  alreadyInstalled?: boolean;
  notices?: PowerNotice[];
  /** `source.path` of the entry that would be replaced (Requirement 3.4). */
  replacedSourcePath?: string;
}
export interface PowerInstaller {
  preview(request: { scope: unknown; workspacePath?: unknown; mode?: unknown }): Promise<PowerPreview>;
  install(request: { confirmationId: unknown; kiroPath: unknown; scope: unknown; mode?: unknown; autoAdd?: unknown; askBeforeChanges?: unknown }): Promise<PowerInstallAnswer>;
  // info, remove, setApproval, getAutoAdd, disableAutoAdd, runAutoAdd, snippet: signatures unchanged
}
```

Messages added to `messages/power.ts` (plain language, no banned word outside a path):

| Constant | Used for |
|---|---|
| `POWER_MODE_INVALID` | `mode` not exactly `power` or `mcp`. Names both values. |
| `POWER_MODE_NEEDS_GLOBAL` | `power` with scope `project`. Says a Kiro Power is added for all projects. |
| `powerFileNotText(path)` | Kiro file not valid settings text. Names the path, says to fix or remove it. |
| `powerFileWrongShape(path)` | Top-level value not an object, or `powers` / `installedPowers` not a list. |
| `powerFileTooLarge(path)` | More than 2 MiB. States the limit. |
| `POWER_NAME_TAKEN` | Another Power with this name is installed from another source (see decision in section 4). |
| `POWER_FOREIGN_NEEDS_CONFIRM` | A foreign entry with this name exists and the confirmation did not list it. |
| `POWER_PLAIN_SECRET(name)` | `findPlainEnvSecrets` found a value. Names the setting, never the value. |
| `POWER_CHANGED_WHILE_WRITING` | The two Kiro files changed between plan and commit. |
| `POWER_COPY_TOO_LARGE` | The allow-listed files exceed the caps (see section 3). |
| `POWER_REMOVE_FAILED_POWER` | Removal failed. Says files were left as they were and to close Kiro and try again. |
| `POWER_AUTO_ADD_MODE_CONFLICT` | Auto-update would have to switch modes, which only an interactive install may do. |
| Notice texts | One constant per `PowerNotice.code`. |

### 2. Registry helpers (`src/studio/power-registry.ts`, group G-A)

Pure, no file access. The file header carries the A1 comment required by Requirement 6.12: the format is assumption A1, observed on `YYYY-MM-DD`, source `https://kiro.dev/docs/powers/installation`.

```ts
export const KIRO_FILE_CAP = 2 * 1024 * 1024; // bytes, inclusive
export type KiroFileReason = 'json' | 'not-object' | 'list-not-array';
export type ParsedKiroFile = { ok: true; root: Record<string, unknown> } | { ok: false; reason: KiroFileReason };

export function parseRegistry(bytes: Buffer): ParsedKiroFile;   // `powers`, when present, must be an array
export function parseInstalled(bytes: Buffer): ParsedKiroFile;  // `installedPowers`, when present, must be an array
export const emptyRegistry: () => Record<string, unknown>;      // { powers: [] }
export const emptyInstalled: () => Record<string, unknown>;     // { version: '1.0.0', installedPowers: [], dismissedAutoInstalls: [] }

export interface RegistryEntryInput { name: string; compiledPath: string }
export interface UpsertResult { root: Record<string, unknown>; /** The entry that was there before, if any. */ previous?: Record<string, unknown> }
/** Sets `name`, `description` ("Custom power from <path>"), `source.type` "local" and `source.path`. Keeps every other field. */
export function upsertRegistryEntry(root: Record<string, unknown>, input: RegistryEntryInput): UpsertResult;
export function removeRegistryEntry(root: Record<string, unknown>, name: string, expectedSourcePath?: string): { root: Record<string, unknown>; removed: boolean; kept?: 'source-changed' };
export function upsertInstalledEntry(root: Record<string, unknown>, name: string): Record<string, unknown>;
export function removeInstalledEntry(root: Record<string, unknown>, name: string): { root: Record<string, unknown>; removed: boolean };
/** Same value after parsing. Used to decide whether a file needs a write at all. */
export function sameDocument(a: Record<string, unknown>, b: Record<string, unknown>): boolean;
export function serializeKiroJson(root: Record<string, unknown>): Buffer; // 2 spaces, trailing newline
```

Rules:

- **In place.** An existing entry with the same `name` is replaced at its index with `{ ...old, name, description, source: { ...oldSourceIfObject, type, path } }`, so `autoInstall` and unknown `source` fields survive. Entries with other names keep value and order. If the same name appears more than once, the first is updated and the later ones are dropped, so `powers[]` holds exactly one entry with that name (Requirement 2.1). The same rule holds for `installedPowers[]` with `{ name, registryId: 'user-added' }`. An entry with the same `name` and another `registryId` is not ours: see section 4.
- **No write when nothing changes.** The caller compares `sameDocument(parsedBefore, next)`. If equal, the original bytes stay and the file is not in the transaction (Requirements 3.8, 9.4, 9.5). Bytes are never compared after serialization, because the first write may change the formatting.
- **Unsafe keys.** Objects are rebuilt with spread, never by assigning to a key taken from the file, so a key named `__proto__` in a Kiro file is copied as data and does not change a prototype.

### 3. Power_Copy (`src/studio/power-copy.ts`, group G-C)

```ts
export interface CopyFile { rel: string /* posix, relative to installed/<name>/ */; bytes: Buffer }
export interface PowerCopy { files: CopyFile[]; config: Record<string, unknown> }

/** Reads only the allow-list. Throws PowerError(409, POWER_NOT_COMPILED) if neither POWER.md nor plugin.json exists. */
export async function buildPowerCopy(input: {
  outDir: string; slug: string; entry: ServerEntry; sourceSchema?: string;
}): Promise<PowerCopy>;

/** Names of settings (never values) that hold a plain value. Empty means the config is placeholder-only. */
export function findPlainEnvSecrets(config: Record<string, unknown>): string[];
```

- **Allow-list.** `POWER.md`, `plugin.json`, `mcp.json` (rebuilt, never copied), and each regular file under `skills/` (depth at most 4, at most 100 files, each at most 1 MiB). Everything else is never read: no `.js`, `.ts`, `node_modules`, `sandbox`, `tests`, vault, saved logins, `.daemonize`, `.env`.
- **Deny names.** Inside `skills/`, a file or folder whose name matches `^\.env`, `^\.daemonize$`, `storage-state`, `\.vault`, or `.key` is skipped. Links are skipped (`lstat`). A skipped entry is not an error.
- **Rebuilt `mcp.json`.** `{ $schema?, mcpServers: { [slug]: entry } }`. `$schema` is kept only when it is a string of at most 200 characters that starts with `https://`. `entry` is the `ServerEntry` the installer already builds with `buildServerEntry`, so Power and Direct carry the same environment keys. A stored secret is omitted from `env`, as in Direct mode; a missing one is a `${NAME}` placeholder.
- **`findPlainEnvSecrets`.** For each `env` key: a name matching `DAEMONIZE_SECRET_*` or `DAEMONIZE_MODEL_(PROVIDER|NAME|API_KEY|BASE_URL)` must have the value `${<same key>}`. Any other key must be one of `DAEMONIZE_MODE`, `DAEMONIZE_DATA_DIR`, `DAEMONIZE_APP_KEY`, `DAEMONIZE_ASK_BEFORE_CHANGES`, `DAEMONIZE_APPROVAL_TIMEOUT_MS`. Anything else is reported by name. It is stricter than a pattern scan, because the shape of the file is known.
- **Caps.** The sum of the copy is at most 8 MiB, else `POWER_COPY_TOO_LARGE` (409).

### 4. Shared confinement (`src/studio/kiro-confine.ts`, `src/studio/power-fs.ts`, group G-B)

```ts
export const sameFold: (a: string, b: string) => boolean;
export const pathExists: (path: string) => Promise<boolean>;
/** `.kiro` must be a folder whose real path lies inside `base`. Returns the real path (or the plain path when absent). Throws PowerError(409, POWER_KIRO_OUTSIDE). */
export function confineKiro(base: string, kiroPath: string): Promise<string>;
/** Re-checks the `.kiro` folder that a record names (absolute, named `.kiro`, equal to the real home for scope global). */
export function confineRecordRoot(record: { scope: InstallScope; kiroPath: string }, home: string): Promise<string>;
export interface CheckOptions {
  /** Folders that must not be links (the skill folder, `installed/<name>`). */
  linkDirs?: string[];
  /** Walk every parent up to `realRoot` and refuse a link at any level (the Daemonize_Power behavior). */
  walkParents?: boolean;
}
/** Every target stays inside `realRoot`, is not a link and is a regular file when it exists. */
export function checkTargets(realRoot: string, files: string[], options?: CheckOptions): Promise<void>;
/** Power mode only: `<realKiro>/powers` is not a link and its real path lies inside `realKiro`. Returns that real path. */
export function confinePowersFolder(realKiro: string): Promise<string>;
```

The bodies are moved from `power-installer.ts` (`confineKiro`, `checkTargets` with `linkDirs: [skillDir]`) and `daemonize-power.ts` (`confineKiro`, `confineRecord`, `checkTargets` with `walkParents: true`). Both classes keep a private method with the same name that calls the shared function with the matching options, so error codes and the order of checks do not change. The Daemonize_Power tests run unmodified.

`power-fs.ts` gets one additive step:

```ts
interface Transaction {
  // existing: write, remove, removeDir, commit
  /** Queued: renames the folder to `<name>.removing-<hex>` in the same parent. A rollback renames it back. After a successful commit the renamed folder is deleted, and a failure to delete it is ignored. */
  removeDirAside(path: string): void;
}
```

`removeDirAside` is used only for removal of `installed/<name>/`. The rename is atomic on one volume and reversible, and it does not read the folder. If the rename fails (a handle held by Kiro on Windows), the commit fails, the transaction restores everything, and the user sees `POWER_REMOVE_FAILED_POWER`.

### 5. Records and settings (group G0)

```ts
// install-records.ts
export interface PowerRecordPart {
  /** `source.path` Daemonize wrote: the Compiled_Folder at install time (Requirement 8.4). */
  compiledPath: string;
  registrySha256: string;
  installedSha256: string;
  /** True when this install (or an earlier one of the same lineage) created the file. */
  registryCreated: boolean;
  installedCreated: boolean;
  /** True when the `.bak` next to the file was written by Daemonize. A `.bak` that was already there is not ours. */
  registryBackup: boolean;
  installedBackup: boolean;
}
export interface InstallRecord {
  // every field it has today, plus:
  mode?: InstallMode;          // absent reads as 'mcp'
  power?: PowerRecordPart;     // present only when mode is 'power'
}
```

For a Power record the existing required fields are filled so an older Studio still parses it: `written` holds the absolute paths of every Kiro file, backup and copy file written, `skillDir` holds `<kiroRoot>/powers/installed/<name>`, `configSha256` holds the registry hash, `backup` is true when any `.bak` was written, `kiroPath` is `<home>/.kiro`. `toRecord` rejects a `mode` other than `power`/`mcp`, a `power` part on a record without `mode: 'power'`, and a malformed part. A file written before this change has neither field and loads as `mcp` without a write (Requirement 10.8). The record holds paths, hashes and booleans, never a value.

```ts
// auto-add-store.ts
export interface AutoAddSetting { enabled: true; scope: InstallScope; workspacePath?: string; mode?: InstallMode }
```

`write` stores `v: 1` with no `mode` for `mcp` and `v: 2` with `mode: "power"` for `power`. `read` accepts `v` 1 or 2 and returns `mode: 'mcp'` when `mode` is absent or is not exactly `power` (Requirement 9.2).

### 6. Power mode engine (`src/studio/power-mode.ts`, group G-D)

```ts
export interface PowerSource { slug: string; applicationKey?: string; outDir: string; entry: ServerEntry; required: string[]; missing: string[]; sourceSchema?: string }
export interface PowerPaths { kiro: string; powers: string; registry: string; registryBak: string; installed: string; installedBak: string; folder: string }
export function powerPaths(realKiro: string, name: string): PowerPaths;

export interface PowerModePlan {
  slug: string; paths: PowerPaths;
  registry: { before?: Buffer; doc: Record<string, unknown>; next: Record<string, unknown>; write: boolean; create: boolean; backup: BackupPlan };
  installed: { before?: Buffer; doc: Record<string, unknown>; next: Record<string, unknown>; write: boolean; create: boolean; backup: BackupPlan };
  copy: Array<{ abs: string; rel: string; bytes: Buffer; existing?: Buffer; outcome: 'create' | 'replace' | 'same' }>;
  staleOwned: string[];                 // files of the previous record that the new copy no longer has
  foreign?: { sourcePath: string };     // entry with this name that no record of Daemonize owns
  switchFrom?: InstallRecord;           // Direct record of the same (slug, global) to remove
  projectCopyRemains: boolean;
  newDirs: string[];
  alreadyInstalled: boolean;
  /** The plan's view of the two Kiro files, to compare right before the commit. */
  baseHashes: { registry?: string; installed?: string };
}
export class PowerModeEngine {
  constructor(deps: PowerInstallerDeps & { removeDirect: DirectRemover });
  plan(app: ActiveApplication, source: PowerSource, opts: { allowForeign: string | false; interactive: boolean }): Promise<PowerModePlan>;
  preview(plan: PowerModePlan): Omit<PowerPreview, 'confirmationId' | 'scope' | 'kiroPath' | 'serverName'>;
  perform(plan: PowerModePlan, app: ActiveApplication, ask: { ask: boolean; chosen: boolean }): Promise<{ written: string[]; changed: boolean }>;
  remove(record: InstallRecord): Promise<{ removed: string[]; restored: string[]; kept: string[] }>;
  setApproval(record: InstallRecord, value: boolean): Promise<void>;
}
/** The Direct removal, extracted from `StudioPowerInstaller.remove` so the switch and `remove` share it. Queues operations; returns the paths it will remove. */
export type DirectRemover = (record: InstallRecord, tx: Transaction) => Promise<string[]>;
```

**Plan.** In this order, all reads, no write:

1. Validate the Power_Name (regex). `parseScope` and mode checks come first in `StudioPowerInstaller` (scope `project` with `power` is 400 `POWER_MODE_NEEDS_GLOBAL`).
2. `realKiro = confineKiro(realHome, join(home, '.kiro'))`, `powers = confinePowersFolder(realKiro)` (when the folder exists), `checkTargets(powers, [registry, registryBak, installed, installedBak, ...copyFiles], { walkParents: true, linkDirs: [folder] })`.
3. Read each Kiro file with `lstat` (not a link, a regular file), size at most 2 MiB, then parse. Failures map to `powerFileNotText`, `powerFileWrongShape`, `powerFileTooLarge` (409, nothing written).
4. Name collision. If `installedPowers[]` has an entry with the same `name` and a `registryId` other than `user-added`, or `installed/<name>/` exists while no Installed_Entry of ours and no record exists, the plan stops with 409 `POWER_NAME_TAKEN`. This case is not in the requirements. It would otherwise give two Powers with one name, or overwrite a folder Kiro installed from another source.
5. Ownership. A Registry_Entry with this name and no Power record for `(slug, global)` is `foreign`. `allowForeign` is the `source.path` the confirmation listed. If `foreign` exists and `allowForeign` is not equal to its `source.path`, `plan` throws `POWER_FOREIGN_NEEDS_CONFIRM` when `interactive` is false (auto-update) or when called at install; `preview` calls it with `allowForeign: 'any'` to build the notice.
6. Build the copy (`buildPowerCopy`), run `findPlainEnvSecrets` on its config (a hit throws `POWER_PLAIN_SECRET`), compare each copy file with the bytes on disk.
7. Next documents: `upsertRegistryEntry`, `upsertInstalledEntry`. `write` is `!sameDocument(...)`; `create` is "file absent". Backup plan: `willWrite` when the file exists, `write` is true and no `.bak` exists.
8. `switchFrom` is the Direct record of `(slug, 'global')` if there is one with `mode` absent or `mcp`. `projectCopyRemains` is true when a Direct record for `(slug, 'project')` exists.
9. `alreadyInstalled` is true when no file would change, nothing would be removed, and a Power record for `(slug, 'global')` exists. If nothing changes and no record exists, the Preview lists 0 files, says so with notice `adopts-existing`, and an install stores the record only. The record's `created` flags are then false.

**Perform.**

1. Re-read both Kiro files and compare their hashes with `baseHashes`. A difference throws `POWER_CHANGED_WHILE_WRITING`.
2. Build the record (hashes of the planned bytes, or of the unchanged bytes). Created flags and backup flags are carried over from the prior Power record when the same lineage exists, else computed from this plan.
3. `records.put(record)`. A failure throws `POWER_WRITE_FAILED` (500). Nothing was written.
4. One transaction in this order: backups of the two Kiro files (only when `willWrite`), Direct removal (`removeDirect(record, tx)`) when `switchFrom` is set, removal of `staleOwned`, copy files (`create` and `replace` only), registry file, installed file (last).
5. A commit failure restores the previous record (`put(prior)` or `delete`), then throws `POWER_WRITE_FAILED`. The transaction has already put every file and folder back.
6. If no file changes, there is no transaction, and the record is written only when it differs (`askBeforeChanges` changed, or no prior record). The record keeps its `installedAt` when nothing else changed, so `runAutoAdd` twice leaves record and files untouched (Requirement 9.4).

**Remove.** `remove(record)` confines the record (`confineRecordRoot`, `confinePowersFolder`, `checkTargets`), then in one transaction:

- Registry: parse the file. If `sha256(bytes) === registrySha256`, `registryBackup` is true and the `.bak` exists, write the `.bak` bytes back and delete the `.bak`. Else remove only the entry (`removeRegistryEntry` with `expectedSourcePath = compiledPath`; if the entry's `source.path` differs it stays and the path goes into `kept`). If the file now has no entry, `registryCreated` is true and the hash matched, delete the file.
- Installed file: the same with `removeInstalledEntry`.
- `installed/<name>/`: `removeDirAside` only when it is exactly `<realPowers>/installed/<slug>` and not a link.
- After the commit: `records.delete(slug, 'global')`.
- A missing Kiro file counts as already removed.

**`setApproval`.** Rewrites `DAEMONIZE_ASK_BEFORE_CHANGES` and `DAEMONIZE_APPROVAL_TIMEOUT_MS` in `installed/<name>/mcp.json` only, in one transaction, then `records.put`. The MCP_Settings_File is not touched, and the Compiled_Folder is not touched.

**Auto-update.** `runAutoAdd` reads `setting.mode`. In power mode it calls `plan(..., { interactive: false, allowForeign: false })` and `perform`. If the plan needs `switchFrom` (a Direct record of the same scope exists) it returns `failed` with `POWER_AUTO_ADD_MODE_CONFLICT`, because a switch needs a Preview the user has seen. Every failure maps to `{ status: 'failed', message }` and never throws.

### 7. `StudioPowerInstaller` changes (`src/studio/power-installer.ts`, group G-D)

- `parseMode(value: unknown): InstallMode`: `undefined` is `mcp`; exactly `'power'` or `'mcp'` pass; anything else throws `PowerError(400, POWER_MODE_INVALID)`. `power` with scope `project` throws `PowerError(400, POWER_MODE_NEEDS_GLOBAL)`. Both run before any path is built and before a confirmation exists.
- `Confirmation` gains `mode: InstallMode` and `foreign?: string` (the `source.path` the Preview listed). `install` compares `mode` with the stored one. A mismatch is 409 `POWER_CONFIRM_INVALID`, and the confirmation stays unused like a scope mismatch does today.
- `preview` and `install` delegate to the engine for `power`. The Direct path is the existing code. A Direct install in scope `global` over a Power record sets `switchFrom` to that record: its plan lists the Power removal (`remove` outcomes, notice `removes-power`) and `perform` uses the record-first order of section 6 (a different order than the Direct default, only when switching).
- `remove` finds the record for `(app.slug, scope)` and dispatches on `record.mode`.
- `info()` adds `kiroPowersExists` (`~/.kiro/powers` exists as a folder), `mode` on each install, and skips the records with slug `daemonize-power` or `daemonize-agent`. The active-application filter stays (RC-7).
- The private `confineKiro` and `checkTargets` become wrappers of `kiro-confine.ts` (done first, same commit as the engine, after G-B).
- `install` with `autoAdd: true` stores `{ enabled, scope, mode }`.

### 8. Routes (`src/studio/routes/power.ts`, `src/studio/inert-services.ts`, group G-E)

- `/api/power/preview` allows `['scope', 'workspacePath', 'mode']`. `/api/power/install` allows `['confirmationId', 'kiroPath', 'scope', 'mode', 'autoAdd', 'askBeforeChanges']`. The other routes allow no new field.
- A helper `modeField(body)`: if `mode` is a key of the body (including `null` or `''`), the value must be exactly `'power'` or `'mcp'`, else 400 `POWER_MODE_INVALID`. The order of checks is unknown field, scope, mode. `remote: 'blocked'` stays on every route.
- `InertPowerInstaller` accepts and ignores `mode`, and still answers 409 on writes in sample mode.

### 9. Studio UI (`connect.js`, `api.js`, `copy.js`, group G-F)

- `api.powerPreview(scope, workspacePath, mode)` and `api.powerInstall(confirmationId, kiroPath, scope, wantsAutoAdd, mode)` send `mode` always, so the Studio UI never relies on the default.
- A second fieldset `#connect-mode` (name `connect-mode`, ids `connect-mode-power` and `connect-mode-mcp`) with exactly two radios, a one-sentence help text each (at most 160 characters, from `copy.js`) and exactly one checked. Default per decision 15. The user's choice wins afterwards.
- While scope is `project`: the `power` radio is disabled, `mcp` is checked, a reason sentence is shown, and `mode: 'mcp'` is sent. Returning to `global` restores the last choice the user made.
- The preview dialog lists each `preview.files` row as outcome word plus `code.path`, with `remove` as a fourth word. `preview.notices[].text` render as `p.notice`. `preview.backups` render with the existing backup sentences (one line per file that will be backed up, else `backupNone`). `alreadyInstalled === true` shows `COPY.alreadyInstalled`, no list, and no enabled confirm button.
- Rows of `info.installs` show the scope and the mode word, and each row has one "Remove from Kiro" button.
- Removed: `powerButton`, `powerDetails`, and the keys `powerInstead`, `powerLead`, `powerSteps1` to `powerSteps3`. "Copy MCP configuration" is untouched.
- New keys (all plain language): `modeLegend`, `modePower`, `modeDirect`, `modePowerHelp`, `modeDirectHelp`, `modePowerNeedsAll`, `outcomeRemove`, `alreadyInstalled`. No new colour and no new CSS file: the radios reuse `connect-choice` and the sentences reuse `notice` and `muted`.
- Keyboard: native radios give Tab and arrow keys. Escape is handled by `openDialog` as today.

### 10. Optional goto change (`src/compiler/mcp-generator.ts`, group G-R16)

The three `page.goto` sites (lines near 314 and 382) and the two `//#fw` patch lines (near 988 and 1007) get `waitUntil: 'commit'`. Each patch's `at` string is the generated line, so each `at` changes together with its line, and a test applies every patch and asserts that it matched. A new test checks every `page.goto` in the generated source for `waitUntil: 'commit'`. If `tests/unit/regression-fixture.test.ts` fails beyond the `goto` option, or a patch no longer matches, the group is dropped and the file stays unchanged (Requirement 16.5).

## Data Models

### Kiro files (assumption A1)

```jsonc
// <home>/.kiro/powers/registries/user-added.json
{ "powers": [ { "name": "<slug>", "description": "Custom power from <abs path>", "source": { "type": "local", "path": "<abs path>" }, "autoInstall": true /* other entries only, kept */ } ] }
// <home>/.kiro/powers/installed.json
{ "version": "1.0.0", "installedPowers": [ { "name": "<slug>", "registryId": "user-added" } ], "dismissedAutoInstalls": [] }
```

### Install_Record, Power mode

```jsonc
{ "slug": "demo", "scope": "global", "kiroPath": "C:\\Users\\me\\.kiro",
  "written": ["…\\powers\\registries\\user-added.json", "…\\powers\\installed.json", "…\\powers\\installed\\demo\\POWER.md", "…"],
  "skillDir": "…\\powers\\installed\\demo", "configSha256": "<registry hash>", "backup": true,
  "installedAt": "2026-…", "askBeforeChanges": true,
  "mode": "power",
  "power": { "compiledPath": "D:\\out\\demo", "registrySha256": "…", "installedSha256": "…",
            "registryCreated": false, "installedCreated": false, "registryBackup": true, "installedBackup": true } }
```

### Auto-add file

```jsonc
{ "v": 2, "enabled": true, "scope": "global", "mode": "power" }   // power
{ "v": 1, "enabled": true, "scope": "global" }                      // mcp, as today
```

### Preview (Power mode)

```jsonc
{ "confirmationId": "…", "scope": "global", "kiroPath": "C:\\Users\\me\\.kiro", "mode": "power", "serverName": "demo",
  "files": [ { "path": "powers/installed.json", "outcome": "merge" },
             { "path": "powers/installed/demo/POWER.md", "outcome": "create" },
             { "path": "powers/registries/user-added.json", "outcome": "merge" },
             { "path": "settings/mcp.json", "outcome": "remove" } ],
  "backups": [ { "path": "powers/installed.json.bak", "willWrite": true }, { "path": "powers/registries/user-added.json.bak", "willWrite": false } ],
  "backup": true, "replacesEntry": false, "alreadyInstalled": false,
  "notices": [ { "code": "removes-direct", "text": "…" } ],
  "placeholders": ["DAEMONIZE_SECRET_PASSWORD"], "missingSecrets": ["PASSWORD"], "requiredSecrets": ["PASSWORD"],
  "askBeforeChanges": true, "askBeforeChangesTools": ["save"] }
```

`files` is sorted by path (code unit order), has no path twice, and lists only changes. `replacesEntry` is true when a foreign entry would be replaced, and then `replacedSourcePath` names its `source.path`. The confirmation stores `{ scope, kiroPath, slug, mode, workspace?, foreign? }`.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Reflection: the prework criteria on "other entries preserved" (2.9, 3.1, 3.2, 3.3) collapse into one property. "No secret" criteria (5.6, 5.9, 10.4, 11.10) collapse into one byte-search property, and the shape of the config (5.1, 5.2, 5.4, 5.7) into one. Rollback criteria (2.5, 2.6, 4.7, 8.9, 9.7) are one property over an injected failure step. Idempotence of the pure helpers (3.8) and of the whole install (9.4, 9.5, 7.4) stay separate because they fail in different code.

### Property 1: Mode validation

For any request value of `mode`, if it is not exactly the string `power` or `mcp` (including `''`, `'POWER'`, `null`, numbers and objects), the preview and install answer 400 with `POWER_MODE_INVALID`, create no confirmation and write no file. If `mode` is absent, the answer and the written files equal those of `mode: 'mcp'`.

**Validates: Requirements 1.1, 1.2, 1.3, 11.3**

### Property 2: Entries not owned are preserved

For any registry document and installed document (with any other entries, any unknown entry fields, any unknown top-level fields, in any order), after `upsertRegistryEntry` and `upsertInstalledEntry` for a Power_Name, every entry with another name and every field not owned has a parsed value deep-equal to its value before and keeps its relative order. Exactly one entry with the Power_Name exists in each file, with `source.type` `local`, `source.path` equal to the compiled path, and `description` equal to `Custom power from <path>`. A missing file builds the minimal document of Requirements 6.5 and 6.6.

**Validates: Requirements 2.1, 2.2, 2.8, 2.9, 3.1, 3.2, 3.3, 6.5, 6.6**

### Property 3: Add then remove round trip

For any registry and installed document, adding the entry of a Power_Name and then removing it gives a document deep-equal to the original, with the Power_Name absent. Where the original held an entry of that name, the result lacks it and every other entry is unchanged.

**Validates: Requirements 3.7**

### Property 4: Upsert is idempotent

For any registry and installed document, applying the upsert twice gives a document deep-equal to applying it once, and `sameDocument(once, twice)` is true, so the second application queues no write.

**Validates: Requirements 3.8, 2.1, 2.2**

### Property 5: Unrecognized Kiro files are refused

For any bytes that are not valid JSON, any valid JSON whose top-level value is not an object, and any object whose `powers` (or `installedPowers`) is present and not an array, `parseRegistry` (or `parseInstalled`) returns `ok: false` with the matching reason, and the installer writes no file, stores no record and answers 409 naming the path. For any file of up to 2,097,152 bytes the size check passes and for any larger file it fails.

**Validates: Requirements 6.1, 6.2, 6.3, 6.4**

### Property 6: Names are validated before any path is built

For any string that does not match `^[a-z0-9][a-z0-9-]{0,63}$` (including `..`, separators, drive letters, empty and over-long strings), the Power mode plan answers 400 and no path under the Kiro_Powers_Folder is built or touched.

**Validates: Requirements 6.11**

### Property 7: The Power config holds placeholders only

For any Compiled_Folder `mcp.json` with arbitrary `env` values, including plain values under `DAEMONIZE_SECRET_*` names, the rebuilt config contains only keys of the two allowed kinds, each secret name has exactly the value `${NAME}` or is omitted because the vault holds it, and `findPlainEnvSecrets` of it is empty. For any config where a secret-named key holds a value other than its placeholder, `findPlainEnvSecrets` returns that key name and the install writes nothing.

**Validates: Requirements 5.1, 5.2, 5.4, 5.7, 5.8**

### Property 8: No secret value is written or returned

For any Compiled_Folder whose `mcp.json` holds `env` strings of at least 8 characters under secret names, no byte sequence of such a value appears in any file the installer wrote (Kiro files, copy files, backups), in any answer of the preview, install, remove and info routes (success and error), or in the stored record.

**Validates: Requirements 5.6, 5.9, 10.4, 11.10**

### Property 9: The copy stays inside the allow-list

For any Compiled_Folder tree, including files named `.env`, `.daemonize`, vault files and saved logins at any depth and links under `skills/`, every file written to `installed/<name>/` is `POWER.md`, `plugin.json`, the rebuilt `mcp.json`, or a regular file under `skills/` whose name is not on the deny list.

**Validates: Requirements 5.5, 2.3**

### Property 10: Preview lists the exact changes and writes nothing

For any initial Kiro state, the Preview `files` list is sorted by path ascending, has no path twice, uses only `create`, `merge`, `replace` and `remove`, and lists a Kiro file or copy file if and only if its bytes would change. After the Preview, every file and folder in the Kiro folders, the App_Data_Dir and the Compiled_Folder has the same bytes and the same modification time as before.

**Validates: Requirements 7.1, 7.2, 7.4, 7.7**

### Property 11: A failed install or removal leaves everything as it was

For any initial Kiro state and any injected `fsOps` failure at any write step of an install, an exclusive-mode switch or a removal, and for a failing record store, every Kiro file and folder has its previous bytes (or does not exist), every created folder is gone, and the stored records equal the ones before. `runAutoAdd` in the same situation returns `failed` and does not throw.

**Validates: Requirements 2.5, 2.6, 4.7, 8.9, 9.7**

### Property 12: Install then remove restores the Kiro files

For any initial registry and installed documents (or none), and any other installed folders, installing in Power mode and then removing gives Kiro files with the same bytes as before (or absent if they were absent), and `installed/<other>/` folders with the same bytes. This holds when the files were unchanged since the install. When another process changed a Kiro file in between, removal changes only the entry of the Power_Name and keeps every other entry.

**Validates: Requirements 8.1, 8.5, 8.6, 8.7, 3.6**

### Property 13: Removals commute

For any two Power_Names A and B installed in Power mode, removing A then B gives the same bytes in the Kiro files as removing B then A, and every other entry and folder is unchanged.

**Validates: Requirements 8.12, 8.2**

### Property 14: Repeating an update changes nothing

For any Compiled_Folder, scope and mode, running `runAutoAdd` a second time right after a first run that returned `added` or `unchanged` returns `unchanged`, writes no file, leaves the modification time of every Kiro file as the first run left it, and leaves the Install_Record as it was.

**Validates: Requirements 9.3, 9.4, 9.5, 7.4**

### Property 15: The two modes exclude each other

For any sequence of installs of one application in scope `global`, alternating `mcp` and `power` in any order, after each successful install exactly one of the two exists: the MCP_Settings_File entry and skill (mode `mcp`), or the Power entries and folder (mode `power`). The Install_Record for `(slug, global)` names that mode. A `project` Direct record is never changed by a `global` Power install.

**Validates: Requirements 4.5, 4.6, 4.8, 10.9**

### Property 16: The Compiled_Folder is never changed

For any Compiled_Folder, the bytes, names and modification times of all its files are the same after a preview, an install, an update, `setApproval` and a removal, including after an injected failure.

**Validates: Requirements 5.3, 8.13, 11.8, 11.9**

### Property 17: Stored modes read as `power` or `mcp`

For any stored auto-update file and any stored install records file, a `mode` that is absent or is not exactly `power` reads as `mcp`; a file without `mode` loads without a write, and a `mode` of `power` or `mcp` round-trips through write and read.

**Validates: Requirements 9.1, 9.2, 10.1, 10.2, 10.8**

### Property 18: New texts are plain

For any text of the new COPY keys and any new server message (with file paths and `.json` names removed), none of the words `record`, `compile`, `storage state`, `environment variable`, `MCP`, `JSON`, `token`, `CLI` appears as a whole word, ignoring case, and `TECHNICAL_TEXTS` equals `copyMcp` and `copyMcpDone`.

**Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 12.13**

Criteria checked by examples, not properties: 1.4 to 1.6 (confirmation binding, single use, TTL with the injected clock), 2.4 and 2.7 (order and `.bak` rules), 3.4 and 3.5 (foreign entry notice and confirmation), 4.1 to 4.4, 5.10, 6.7 to 6.10, 8.2 to 8.4, 9.8 to 9.12, 10.5 to 10.7, 10.10, 11.1 to 11.7, 12.1 to 12.12, 15.1 to 15.6, 16.1 to 16.7. 6.13 (atomic write) and 14.x are covered by the existing `power-fs` tests and by the process of this spec.

## Error Handling

| Situation | Status | Message | Files | Record |
|---|---|---|---|---|
| `mode` not `power`/`mcp` | 400 | `POWER_MODE_INVALID` | none | none |
| `power` with scope `project` | 400 | `POWER_MODE_NEEDS_GLOBAL` | none | unchanged |
| Power_Name (the application slug) does not match the rule | 400 in Power mode (409 `POWER_NOT_COMPILED` in Direct mode, as today) | a plain message, see RC-14 | none | none |
| Kiro file not valid, wrong shape, over 2 MiB | 409 | `powerFileNotText`, `powerFileWrongShape`, `powerFileTooLarge` (name the path) | none | none |
| Kiro file or folder is a link or not a regular file | 409 | existing `POWER_TARGET_LINK` | none | none |
| Real path outside the real Kiro folder | 409 | existing `POWER_KIRO_OUTSIDE` | none | none |
| Name used by another source | 409 | `POWER_NAME_TAKEN` | none | none |
| Foreign entry, confirmation did not list it, or auto-update | 409 | `POWER_FOREIGN_NEEDS_CONFIRM` | none | none |
| Plain value in the rebuilt config | 409 | `POWER_PLAIN_SECRET(name)` | none | none |
| Kiro files changed after the plan | 409 | `POWER_CHANGED_WHILE_WRITING` | none | none |
| Confirmation unknown, reused, expired, other mode, other scope | 409 | existing `POWER_CONFIRM_INVALID` | none | none |
| Record cannot be stored | 500 | existing `POWER_WRITE_FAILED` | none written (record is first) | none |
| A write fails | 500 | `POWER_WRITE_FAILED` | all restored | prior record restored |
| Removal fails (a handle held by Kiro, a write) | 500 | `POWER_REMOVE_FAILED_POWER` | all restored | kept |
| No record to remove, or a repeated removal | 409 | existing `POWER_NOTHING_TO_REMOVE` | none | none |
| Auto-update would switch modes | `failed` outcome | `POWER_AUTO_ADD_MODE_CONFLICT` | none | unchanged |
| Auto-update fails | `failed` outcome, no throw | `PowerError` message or `POWER_AUTO_ADD_FAILED` | all restored | unchanged |
| Sample mode write | 409 | existing | none | none |

Messages carry paths relative to `~/.kiro` and names, never values. An unexpected exception is mapped to the generic write or remove message by the existing `guarded` wrapper.

**Downgrade hazard.** An older Studio that rewrites `kiro-installs.json` drops the `power` part of a Power record, and its removal would refuse (the `skillDir` does not match a skill folder, so `POWER_KIRO_OUTSIDE`). The Power files are not damaged. The user removes the Power in Kiro. The design does not try to prevent this: bumping `v` would make an older Studio list no install at all.

## Testing Strategy

Property-based testing applies: the registry helpers, the config builder and the confinement rules are pure or run over a temporary home with an injected `fsOps`. The UI, the routes and the Kiro files themselves are tested with examples.

- **Library and runs.** `fast-check` (already a dependency), with the repository's existing property runner. Each property is one test with at least 100 runs and a tag comment: `Feature: studio-kiro-power-install, Property N: <title>`.
- **Property tests** (`tests/property/`): Properties 2 to 4 and 17 in `power-registry.property.test.ts`; 5 and 6 in the same file with document and name generators; 7 to 9 in `power-copy.property.test.ts`; 1, 10 to 16 in `power-install.property.test.ts`; 18 extends `connect-copy.property.test.ts` and `studio-ui-copy.test.ts` (new keys in the list, `powerInstead` and its siblings removed from the list).
- **Generators** in `tests/helpers/power-fixture.ts` (extended in G0): a temp home with `.kiro/powers` files, documents with random extra fields, a Compiled_Folder builder with deny-listed names and secret-named `env` values, and an `fsOps` wrapper that fails at step N of M. Every test uses a temporary home. A guard fails a test whose file operation touches a path under the real `~/.kiro` (Requirement 14.6).
- **Oracle for secrets.** Property 8 also runs `scanForSecretShapes` from `scripts/lib/secret-scan.mjs` over every written file as a second check. This import is in tests only.
- **Unit tests** (`tests/unit/`): `power-registry.test.ts` (the cases of Requirement 14.1, one explicit assertion each, including exactly 2,097,152 bytes accepted); `power-copy.test.ts`; `power-installer-mode.test.ts` (preview outcomes, `.bak` line, already installed, foreign replacement and its confirmation, collision, record-first rollback, switch in both directions, remove, repeated remove 409, auto-update `added` then `unchanged`, `failed` without throw, `setApproval`); `power-confine.test.ts` (the shared module, and the Daemonize_Power tests run unchanged); `power-fs.test.ts` additions for `removeDirAside` (commit, rollback, cleanup failure ignored); `power-routes.test.ts` additions for the cases of Requirement 14.4; `connect-view.test.ts` additions for the cases of Requirement 14.5 (real Chromium, stubbed api).
- **Existing tests.** Every Direct mode test keeps its assertions (Requirement 14.7). The G-D group runs the whole `tests/unit/power-*.test.ts`, `daemonize-power*.test.ts` and `tests/integration/studio-power.test.ts` before its commit.
- **Integration** (`tests/integration/studio-power-mode.test.ts`): a Studio started on a temp home, Power install then info then auto-update then remove, with an `installed.json` that already holds another Power.
- **Checks before each commit:** `npx tsc --noEmit` (the script `npm run typecheck` is added in G0), `npm run check:secrets`, the Vitest files of the group, `tests/unit/regression-fixture.test.ts`, `tests/unit/studio-ui-copy.test.ts`, `tests/unit/studio-ui-contrast.test.ts`.

### Real Kiro tests (cannot be settled from code)

Each is a manual run on a machine with Kiro, recorded in `docs/kiro-power-install-manual-test.md` (G-G). None blocks the code work, but T1 and T2 decide whether the feature is usable.

| # | Question | Why it matters |
|---|---|---|
| T1 | After a Power install by file writes, does the Powers panel list the tool as installed and does Kiro start its server from `installed/<name>/mcp.json`? Does Kiro need `autoInstall`, another field, or a changed `version` in `installed.json`? | The whole feature depends on Kiro accepting files it did not write (A1). |
| T2 | Does Kiro re-copy `source.path` into `installed/<name>/` at start or on "Check for updates"? Does the re-copy change `mcp.json`, in particular does it write secret values (it did once on the user's machine)? Does Kiro replace `${NAME}` from the process environment in a Power's `mcp.json`? | Open question 3 and Requirement 5.10. |
| T3 | Does a running Kiro notice the files without a restart, and does it rewrite `installed.json` or `user-added.json` on exit, undoing the install? | Open question 7. |
| T4 | Does Kiro accept `description` and `source` exactly as written, and does it keep unknown fields we preserved? | Requirement 2.9. |
| T5 | On Windows, does renaming `installed/<name>/` fail while Kiro is open, and is the message enough? | `removeDirAside`. |
| T6 | Is the allow-list copy enough for Kiro, or does Kiro need `mcp-server.js` inside `installed/<name>/`? | Open question 2. |
| T7 | After the G-R16 change, does the first step succeed on app.bitly.com and on one more site whose first step needs a complete page? | Open question 9, Requirement 16.7. |

## Requirement conflicts and open points

| # | Where | Problem | Resolution in this design |
|---|---|---|---|
| RC-1 | 11.1 | `agent-access.ts` already allows `GET /api/power/info`, `POST /api/power/preview` and `POST /api/power/install` for the agent principal. The requirement says none of these routes is in the allow-list. | The allow-list stays as it is: removing the three entries would break the Studio MCP and existing tests, and Direct mode already writes `~/.kiro/settings/mcp.json` for an agent today. Power mode adds no route. Removal, approval and auto-update stay owner only. Amend 11.1 to "no new route and no change to the allow-list". |
| RC-2 | 5.7, 5.8 | `findPlainSecrets` takes a `WorkflowSet`, and `check:secrets` uses `scanFiles`. Neither fits an `mcp.json` config. | `findPlainEnvSecrets` (decision 13). Amend 5.7 to "a structural check of the rebuilt config, with the repository's secret scan as a test oracle". |
| RC-3 | 7.6 and 1.3, 4.2, 6.1 | A refused Preview "lists 0 files" and also answers 400 or 409. | The refusal is the HTTP error with its message and no body of files. "Lists 0 files" holds because there is no list. |
| RC-4 | 2.4 and 4.5 | The order of writes names backups, copy, registry, installed. The switch adds removals. | Order: backups, Direct removal, stale owned files, copy, registry, installed. The removal comes before the writes so a failed removal stops early, and all of it is one transaction. |
| RC-5 | 4.6 | A Direct install "for an application that has a Power record" removes the Power. A project-scope Direct install would then remove a global Power. | The Power is removed only by a Direct install in scope `global`. A project Direct install leaves the global Power and shows a notice that it remains (Open question 4). |
| RC-6 | 2.7, 8.5, 10.3 | "Do not overwrite a Backup_File that exists" and "restore from the Backup_File on removal" conflict when the `.bak` was written by another tool: restoring it would restore someone else's bytes. | The record flag `registryBackup` / `installedBackup` means "Daemonize wrote this `.bak`". Removal restores only then. Requirement 10.3 reads "whether it exists" as "whether Daemonize wrote it". |
| RC-7 | 10.5 | "Every stored Install_Record that is not a Daemonize_Power record" but `info()` filters on the active application, and the UI's Remove acts on the active application. | The active-application filter stays (a Remove for another application would remove the wrong thing), and the two Daemonize slugs are excluded. Amend 10.5 to "of the active application". |
| RC-8 | 10.3 | "Every path" the record holds is limited to the files written, but 8.4 needs the Compiled_Folder path. | `power.compiledPath` is stored. Amend 10.3 to add it. |
| RC-9 | 2.6 | "Success of every write, then the record cannot be stored, then restore". With the record stored first, the record can fail before any write. | Same observable result: 500, files unchanged, no record. The order is decision 10. |
| RC-10 | 3.4, 3.5 | "No Install_Record owns it" is read as: any entry of that name without a Power record for this application, even when its path equals the Compiled_Folder. | Strict reading. The notice names the path, and the confirmation binds the listed path. A hand-imported entry with the same path takes one extra confirmation and is then adopted. |
| RC-11 | 14.8 | `npm run typecheck` does not exist. | G0 adds `"typecheck": "tsc --noEmit"` to `package.json`. |
| RC-12 | 16.1 vs 16.2 wording | 16.1 says "the generated `mcp-server.ts` starts the web replay run", and the sites are inside the generator's string templates. | The change is in `mcp-generator.ts` at the three sites and two patches. The generated text is checked by the new test. |
| RC-13 | 12.2 vs 12.1 | A default of "Kiro Power" needs `kiroPowersExists` from info, which a stubbed info in older UI tests does not carry. | Missing fields read as false, so those tests default to Direct connection and pass unchanged. |

| RC-14 | 6.11 | The Power_Name is the slug of the active application, not a request field. Today an invalid slug answers 409 `POWER_NOT_COMPILED`, and a 400 would change the Direct answer. | Power mode answers 400 with a plain message for an invalid slug, Direct mode keeps 409. The check runs before any path is built in both. |

Additions not asked for, all for safety: `POWER_NAME_TAKEN` (section 6, step 4), `POWER_AUTO_ADD_MODE_CONFLICT`, `POWER_CHANGED_WHILE_WRITING`, `POWER_COPY_TOO_LARGE`, the `adopts-existing` notice, `removeDirAside`, and the `powers` folder link refusal. Each is a refusal or a notice. None adds a write.

## Implementation groups

G0 is serial and creates the contracts. After G0, groups own disjoint files. A group may add an export to a file it does not own only through G0. One commit per group, in the order below. Nothing is pushed.

| Group | Owns (files) | Depends on | Commit |
|---|---|---|---|
| **G0 seam** (serial, first) | `package.json` (`typecheck` script only), `src/studio/contracts.ts`, `src/studio/messages/power.ts`, `src/studio/install-records.ts`, `src/studio/auto-add-store.ts`, `tests/helpers/power-fixture.ts`, `tests/unit/power-records-mode.test.ts` (new), `tests/unit/power-auto-add-mode.test.ts` (new), `tests/property/power-modes-read.property.test.ts` (Property 17) | none | **CG-0** contracts, records and settings |
| **G-A registry** | `src/studio/power-registry.ts`, `tests/unit/power-registry.test.ts`, `tests/property/power-registry.property.test.ts` (Properties 2 to 6) | G0 | **CG-1** Kiro file helpers |
| **G-B confinement** | `src/studio/kiro-confine.ts`, `src/studio/daemonize-power.ts` (wrappers only), `src/studio/power-fs.ts` (`removeDirAside`), `tests/unit/power-confine.test.ts`, `tests/unit/power-fs.test.ts` (additions) | G0 | **CG-2** shared confinement |
| **G-C copy** | `src/studio/power-copy.ts`, `tests/unit/power-copy.test.ts`, `tests/property/power-copy.property.test.ts` (Properties 7, 9) | G0 | **CG-3** Power_Copy builder |
| **G-D engine** | `src/studio/power-mode.ts`, `src/studio/power-installer.ts`, `tests/unit/power-installer-mode.test.ts`, `tests/property/power-install.property.test.ts` (Properties 1, 8, 10 to 16) | G0, G-A, G-B, G-C merged | **CG-4** Power mode install, remove and update |
| **G-E routes** | `src/studio/routes/power.ts`, `src/studio/inert-services.ts`, `tests/unit/power-routes.test.ts` (additions), `docs/studio.md` (route table lines) | G0 | **CG-5** routes and sample mode |
| **G-F UI** | `src/studio/ui/js/views/connect.js`, `src/studio/ui/js/api.js`, `src/studio/ui/js/copy.js`, `tests/unit/connect-view.test.ts` (additions), `tests/property/connect-copy.property.test.ts` (key list, Property 18) | G0 | **CG-6** mode choice in the Connect view |
| **G-G end to end** | `tests/integration/studio-power-mode.test.ts`, `docs/kiro-power-install-manual-test.md` (T1 to T7) | G-D, G-E, G-F merged | **CG-7** end-to-end test and manual checklist |
| **G-R16 goto** (optional) | `src/compiler/mcp-generator.ts`, the regression snapshot file `tests/unit/regression-fixture.test.ts` reads (the `goto` option only), `tests/unit/generated-goto-commit.test.ts` | none | **CG-8** `waitUntil: 'commit'`. Dropped, with `mcp-generator.ts` unchanged, if it breaks the fixture beyond the `goto` option or a `//#fw` patch stops matching |

Waves for parallel sub-agents:

- **Wave 0:** G0.
- **Wave 1:** G-A, G-B, G-C, G-E, G-F and G-R16 in parallel. Their files are disjoint. G-E and G-F test against a fake installer and a stubbed api, so they do not need G-D.
- **Wave 2:** G-D, after G-A, G-B and G-C are merged. `power-installer.ts` has one owner (G-D) on purpose: the confinement wrappers, `parseMode`, the confirmation change, `info` and the delegation all live in that file. `daemonize-power.ts` has one owner (G-B).
- **Wave 3:** G-G.

Each commit runs, before it is made: `npx tsc --noEmit`, `npm run check:secrets`, the tests of the group, the existing `tests/unit/power-*.test.ts`, `tests/unit/studio-ui-copy.test.ts` and `tests/unit/studio-ui-contrast.test.ts`. G-B and G-D also run every Daemonize_Power test (`tests/unit/daemonize-power*.test.ts`, `tests/integration/studio-power.test.ts`) without modifying an assertion. Nothing is committed with a failing test.
