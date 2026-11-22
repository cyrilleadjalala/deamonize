# Implementation Plan: studio-kiro-power-install

## Overview

The implementation language is TypeScript for `src/` and `tests/`, plain JavaScript for the Studio UI under `src/studio/ui/js/`, as the design states. Work follows the design's "Implementation groups" and their waves.

- **Group G0** (the seam) runs first and serial: contracts, messages, records, auto-update setting, the `typecheck` script and the shared test fixture. Commit **CG-0**. Every other group starts from that state.
- **Wave 1 groups** run in parallel after G0: G-A registry (CG-1), G-B confinement (CG-2), G-C copy (CG-3), G-E routes (CG-5), G-F UI (CG-6) and the optional G-R16 goto (CG-8). **Wave 2** is G-D, the engine (CG-4), after G-A, G-B and G-C are in the working tree. **Wave 3** is G-G, end to end (CG-7), after G-D, G-E and G-F.
- Each group edits only the files listed after "Owns:". The lists are disjoint, and each file has one owner. A group that needs a change in a file it does not own stops and asks the conductor. `power-installer.ts` has one owner (G-D). `daemonize-power.ts` has one owner (G-B).
- Groups do not commit, push or change the root `package.json`. The only exception is G0, which adds the `typecheck` script (`"typecheck": "tsc --noEmit"`) and nothing else in that file.
- A group's own tests pass without another group's real code (G-E and G-F use a fake installer and a stubbed api). A test that needs another group's real code begins with `// checkpoint-only: needs G-x` as its first line and runs at the final checkpoint.
- Conflicts are resolved as the design says. **RC-1**: the agent allow-list stays as it is, no new route. **RC-2**: the plain-secret check is `findPlainEnvSecrets`, with `scanForSecretShapes` as a test oracle only. **RC-3**: a refused Preview is an HTTP error with no file list. **RC-4**: write order is backups, Direct removal, stale owned files, copy, registry, installed. **RC-5**: only a `global` Direct install removes a global Power. **RC-6**: the `.bak` flags mean "Daemonize wrote it". **RC-7**: `info()` keeps the active-application filter and skips the two Daemonize_Power slugs. **RC-8**: `power.compiledPath` is stored in the record. **RC-9**: the record is stored before the commit. **RC-10**: an entry with the Power_Name and no Power record is foreign, even with the same path. **RC-11**: G0 adds the `typecheck` script. **RC-12**: the goto change lives in `mcp-generator.ts` templates and patches. **RC-13**: missing info fields read as false in the UI. **RC-14**: an invalid slug answers 400 in Power mode and 409 in Direct mode.
- Property tests use `fast-check` with at least 100 runs and a tag comment `// Feature: studio-kiro-power-install, Property N: <title>`. Each property is one separate test.
- Every test that touches Kiro files uses a temporary home and never the real `~/.kiro`. The fixture in `tests/helpers/power-fixture.ts` fails a test whose file operation touches a path under the real `~/.kiro`. No test holds a real secret.
- Test sub-tasks marked `*` are optional. **Not optional:**
  - the old-file compatibility tests of G0 (task 1.5);
  - the transactional rollback tests, the `runAutoAdd` idempotence test, the remove and repeated remove tests (task 10.5);
  - the no-secret property (Property 8, task 10.6);
  - the route `mode` checks (task 6.3);
  - the `connect.js` UI test and the copy key list update (tasks 7.4 and 7.5);
  - the checks that existing Direct_Mode and Daemonize_Power tests are unchanged (tasks 4.5 and 10.9);
  - the goto test of group G-R16 (task 8.2), only if that group is taken.
- `tests/unit/regression-fixture.test.ts` and every existing Direct_Mode test keep their assertions. Adding tests or cases is allowed. The Real Kiro checks T1 to T7 are manual and listed in Notes.

## Tasks

- [x] 1. G0 seam (serial, first, commit CG-0)
  - Owns: `package.json` (`typecheck` script only), `src/studio/contracts.ts`, `src/studio/messages/power.ts`, `src/studio/install-records.ts`, `src/studio/auto-add-store.ts`, `tests/helpers/power-fixture.ts`, `tests/unit/power-records-mode.test.ts` (new), `tests/unit/power-auto-add-mode.test.ts` (new), `tests/property/power-modes-read.property.test.ts` (new).

  - [x] 1.1 Add contracts, messages and the typecheck script
    - `package.json`: add `"typecheck": "tsc --noEmit"` to `scripts`. Change nothing else.
    - `contracts.ts`: `InstallMode`, `PowerFilePlan.outcome` gains `remove`, `PowerBackupPlan`, `PowerNotice`, `InstallSummary.mode`, `PowerInfo.kiroPowersExists`, the optional Power fields of `PowerPreview`, and `mode?` on the `preview` and `install` requests of `PowerInstaller`. Other signatures stay as they are.
    - `messages/power.ts`: the constants and functions of the design table (`POWER_MODE_INVALID`, `POWER_MODE_NEEDS_GLOBAL`, `powerFileNotText`, `powerFileWrongShape`, `powerFileTooLarge`, `POWER_NAME_TAKEN`, `POWER_FOREIGN_NEEDS_CONFIRM`, `POWER_PLAIN_SECRET`, `POWER_CHANGED_WHILE_WRITING`, `POWER_COPY_TOO_LARGE`, `POWER_REMOVE_FAILED_POWER`, `POWER_AUTO_ADD_MODE_CONFLICT`, one text per `PowerNotice.code`, and a plain message for an invalid Power_Name). Plain language: no banned word outside a file path or a `.json` name, no secret value.
    - _Requirements: 1.3, 4.2, 4.8, 6.1, 6.2, 6.3, 6.4, 6.11, 7.1, 7.3, 10.5, 10.7, 13.1, 13.2, 13.3, 13.5, 15.6_

  - [x] 1.2 Add the mode and the Power part to Install_Records
    - `install-records.ts`: `PowerRecordPart` and the optional `mode` and `power` on `InstallRecord`. `toRecord` rejects a `mode` other than `power` or `mcp`, a `power` part on a record without `mode: 'power'`, and a malformed part (hashes of 64 lowercase hexadecimal characters, absolute `compiledPath`, boolean flags). A record without `mode` reads as `mcp` and the read never writes. The file keeps `v: 1`. The record holds paths, hashes and booleans, never a value.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.8_

  - [x] 1.3 Add the mode to the auto-update setting
    - `auto-add-store.ts`: `AutoAddSetting.mode?`. `write` stores `v: 1` with no `mode` for `mcp` and `v: 2` with `mode: "power"` for `power`. `read` accepts `v` 1 or 2 and returns `mode: 'mcp'` when `mode` is absent or is not exactly `power`.
    - _Requirements: 9.1, 9.2, 9.9_

  - [x] 1.4 Extend the shared test fixture
    - `tests/helpers/power-fixture.ts`: a temporary home with `.kiro/powers` files, documents with random extra fields, a Compiled_Folder builder with deny-listed names (`.env`, `.daemonize`, vault files, saved logins, links under `skills/`) and secret-named `env` values of at least 8 characters, an `fsOps` wrapper that fails at step N of M, a record store that can fail, and a guard that fails a test whose file operation touches a path under the real `~/.kiro`. Other groups import it and do not edit it.
    - _Requirements: 14.6_

  - [x] 1.5 Write the old-file compatibility tests (required)
    - Files: `tests/unit/power-records-mode.test.ts`, `tests/unit/power-auto-add-mode.test.ts`. A `kiro-installs.json` and a `kiro-auto-add.json` written before this change load with the same layout, report `mcp`, and cause no write. A `mode` of `power` round-trips. A `v: 2` file is read by the new reader and a malformed `mode` reads as `mcp`.
    - _Requirements: 9.2, 10.2, 10.8_

  - [ ]* 1.6 Write the property test for stored modes
    - File: `tests/property/power-modes-read.property.test.ts`.
    - **Property 17: Stored modes read as `power` or `mcp`**
    - **Validates: Requirements 9.1, 9.2, 10.1, 10.2, 10.8**

- [x] 2. Checkpoint - G0 seam done
  - Require `npm run typecheck`, the existing suite, `tests/unit/studio-ui-copy.test.ts` and `tests/unit/regression-fixture.test.ts` to pass.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 3. G-A registry helpers (CG-1)
  - Owns: `src/studio/power-registry.ts`, `tests/unit/power-registry.test.ts`, `tests/property/power-registry.property.test.ts`.

  - [x] 3.1 Implement the pure registry helpers
    - `power-registry.ts` with the A1 comment (assumption A1, observation date `YYYY-MM-DD`, link `https://kiro.dev/docs/powers/installation`): `KIRO_FILE_CAP`, `parseRegistry`, `parseInstalled`, `emptyRegistry`, `emptyInstalled`, `upsertRegistryEntry`, `removeRegistryEntry`, `upsertInstalledEntry`, `removeInstalledEntry`, `sameDocument`, `serializeKiroJson`. An existing entry is replaced in place and keeps unknown fields. Duplicates of the Power_Name collapse to one. Objects are rebuilt with spread so a `__proto__` key is data. No file access. Import `sha256` and `parseConfig` from `power-config.ts` only if used, and define no second copy.
    - _Requirements: 2.1, 2.2, 2.8, 2.9, 3.1, 3.2, 3.3, 3.7, 3.8, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.12, 15.1_

  - [ ]* 3.2 Write unit tests for the registry helpers
    - File: `tests/unit/power-registry.test.ts`. One explicit assertion for each case: add, replace, remove, unknown field kept, missing file, invalid JSON, wrong type of both files, exactly 2,097,152 bytes accepted and one byte more refused, idempotence of add, round trip.
    - _Requirements: 3.7, 3.8, 6.1, 6.2, 6.3, 6.4, 14.1_

  - [ ]* 3.3 Write property tests for preservation, round trip and idempotence
    - File: `tests/property/power-registry.property.test.ts`.
    - **Property 2: Entries not owned are preserved**
    - **Property 3: Add then remove round trip**
    - **Property 4: Upsert is idempotent**
    - **Validates: Requirements 2.1, 2.2, 2.8, 2.9, 3.1, 3.2, 3.3, 3.7, 3.8, 6.5, 6.6**

  - [ ]* 3.4 Write property tests for refused files and names
    - File: `tests/property/power-registry.property.test.ts` (same file as task 3.3, written after it).
    - **Property 5: Unrecognized Kiro files are refused**
    - **Property 6: Names are validated before any path is built** (name check through the exported name rule; the full plan check is in task 10.7)
    - **Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.11**

- [x] 4. G-B shared confinement (CG-2)
  - Owns: `src/studio/kiro-confine.ts` (new), `src/studio/daemonize-power.ts` (wrappers only), `src/studio/power-fs.ts` (`removeDirAside` only), `tests/unit/power-confine.test.ts`, `tests/unit/power-fs.test.ts` (additions).

  - [x] 4.1 Extract the confinement into `kiro-confine.ts`
    - Export `sameFold`, `pathExists`, `confineKiro`, `confineRecordRoot`, `checkTargets` with `CheckOptions { linkDirs?, walkParents? }`, and `confinePowersFolder`. Bodies are moved from `power-installer.ts` and `daemonize-power.ts` with the same error codes (`POWER_TARGET_LINK`, `POWER_KIRO_OUTSIDE`) and the same order of checks. Do not edit `power-installer.ts` (G-D owns it).
    - _Requirements: 6.9, 6.10, 11.6, 11.7, 15.2_

  - [x] 4.2 Turn the Daemonize_Power confinement into wrappers
    - `daemonize-power.ts`: its private `confineKiro`, `confineRecord` and `checkTargets` call `kiro-confine.ts` with `walkParents: true`. Its results, refusals, written file set and file contents stay identical.
    - _Requirements: 15.2, 15.3, 15.4_

  - [x] 4.3 Add `removeDirAside` to the transaction
    - `power-fs.ts`: `removeDirAside(path)` queues a rename to `<name>.removing-<hex>` in the same parent. A rollback renames it back. After a successful commit the renamed folder is deleted and a failure to delete is ignored. A failed rename fails the commit and restores everything. Existing steps are unchanged.
    - _Requirements: 8.1, 8.9, 15.1_

  - [ ]* 4.4 Write unit tests for the shared confinement and `removeDirAside`
    - Files: `tests/unit/power-confine.test.ts`, `tests/unit/power-fs.test.ts` (additions). Cases: a link at any level refused with `POWER_TARGET_LINK`, a real path outside refused with `POWER_KIRO_OUTSIDE`, the `powers` folder as a link refused, `removeDirAside` commit, rollback and cleanup failure ignored.
    - _Requirements: 6.10, 8.3, 8.9, 15.2_

  - [x] 4.5 Run the Daemonize_Power tests unchanged (required)
    - Run every `tests/unit/daemonize-power*.test.ts`, `tests/integration/studio-power.test.ts` and the existing `tests/unit/power-*.test.ts`. Require that they pass and that `git diff` shows no changed assertion in them.
    - _Requirements: 15.3, 15.4, 14.7_

- [x] 5. G-C Power_Copy builder (CG-3)
  - Owns: `src/studio/power-copy.ts` (new), `tests/unit/power-copy.test.ts`, `tests/property/power-copy.property.test.ts`.

  - [x] 5.1 Implement `buildPowerCopy`
    - Read only the allow-list: `POWER.md`, `plugin.json`, the regular files under `skills/` (depth at most 4, at most 100 files, each at most 1 MiB), and a rebuilt `mcp.json` (`$schema` kept only when it is an `https://` string of at most 200 characters, `mcpServers[slug]` from the given `ServerEntry`). Skip links and deny names (`^\.env`, `^\.daemonize$`, `storage-state`, `\.vault`, `.key`). Never read `.js`, `.ts`, `node_modules`, `sandbox` or tests. Throw `PowerError(409, POWER_NOT_COMPILED)` when neither `POWER.md` nor `plugin.json` exists, and `POWER_COPY_TOO_LARGE` over 8 MiB. Nothing in the Compiled_Folder is written, executed or imported.
    - _Requirements: 2.3, 5.1, 5.3, 5.5, 11.8, 11.9_

  - [x] 5.2 Implement `findPlainEnvSecrets`
    - In `power-copy.ts`: report by name (never value) each `env` key that is a `DAEMONIZE_SECRET_*` or `DAEMONIZE_MODEL_(PROVIDER|NAME|API_KEY|BASE_URL)` key with a value other than `${<same key>}`, and each key outside `DAEMONIZE_MODE`, `DAEMONIZE_DATA_DIR`, `DAEMONIZE_APP_KEY`, `DAEMONIZE_ASK_BEFORE_CHANGES`, `DAEMONIZE_APPROVAL_TIMEOUT_MS`.
    - _Requirements: 5.2, 5.4, 5.7, 5.8_

  - [ ]* 5.3 Write unit tests for the copy
    - File: `tests/unit/power-copy.test.ts`. Cases: the allow-list, each deny name, a link under `skills/`, the cap, a missing `POWER.md` and `plugin.json`, a plain value under a secret name rewritten to its placeholder, the Compiled_Folder `mcp.json` unchanged.
    - _Requirements: 5.1, 5.3, 5.4, 5.5_

  - [ ]* 5.4 Write the property test for the placeholder-only config
    - File: `tests/property/power-copy.property.test.ts`.
    - **Property 7: The Power config holds placeholders only**
    - **Validates: Requirements 5.1, 5.2, 5.4, 5.7, 5.8**

  - [ ]* 5.5 Write the property test for the allow-list
    - File: `tests/property/power-copy.property.test.ts` (same file as task 5.4, written after it).
    - **Property 9: The copy stays inside the allow-list**
    - **Validates: Requirements 2.3, 5.5**

- [x] 6. G-E routes and sample mode (CG-5)
  - Owns: `src/studio/routes/power.ts`, `src/studio/inert-services.ts`, `tests/unit/power-routes.test.ts` (additions), `docs/studio.md` (route table lines only).

  - [x] 6.1 Accept `mode` on preview and install
    - `routes/power.ts`: `/api/power/preview` allows `['scope', 'workspacePath', 'mode']` and `/api/power/install` allows `['confirmationId', 'kiroPath', 'scope', 'mode', 'autoAdd', 'askBeforeChanges']`. Add `modeField(body)`: when `mode` is a key of the body (including `null` and `''`) it must be exactly `'power'` or `'mcp'`, else 400 `POWER_MODE_INVALID`. Order of checks: unknown field, scope, mode. Pass `mode` to the installer. Other routes accept no new field and keep `remote: 'blocked'`. `agent-access.ts` is not changed (RC-1).
    - _Requirements: 1.1, 1.2, 1.3, 11.1, 11.2, 11.3, 11.5_

  - [x] 6.2 Accept and ignore `mode` in the inert installer
    - `inert-services.ts`: `InertPowerInstaller` accepts and ignores `mode` and answers 409 on every write in sample mode. Update the route table lines of `docs/studio.md`.
    - _Requirements: 11.4_

  - [x] 6.3 Write the route tests for `mode` (required)
    - File: `tests/unit/power-routes.test.ts` (additions only, against a fake installer). One test with an explicit status assertion and a "nothing written" assertion for each case: no `mode` (Direct), invalid `mode` (400, including `''`, `'POWER'`, `null`, a number), an unknown field (400), `mode: 'power'` with scope `project` (400 through the fake), a non-loopback request refused, a missing or wrong owner token refused before the installer runs, a write in sample mode (409).
    - _Requirements: 1.1, 1.2, 1.3, 4.2, 11.1, 11.2, 11.3, 11.4, 11.5, 14.4_

- [x] 7. G-F Studio UI (CG-6)
  - Owns: `src/studio/ui/js/views/connect.js`, `src/studio/ui/js/api.js`, `src/studio/ui/js/copy.js`, `tests/unit/connect-view.test.ts` (additions), `tests/property/connect-copy.property.test.ts` (key list, Property 18).

  - [x] 7.1 Update the texts
    - `copy.js`: add `modeLegend`, `modePower`, `modeDirect`, `modePowerHelp`, `modeDirectHelp` (each help at most 160 characters), `modePowerNeedsAll`, `outcomeRemove`, `alreadyInstalled`. Remove `powerInstead`, `powerLead`, `powerSteps1` to `powerSteps3`, `powerButton` and `powerDetails`. `copyMcp` and `copyMcpDone` stay unchanged and `TECHNICAL_TEXTS` is not extended. The words "MCP server" are not used in any new text.
    - _Requirements: 12.4, 12.13, 13.1, 13.2, 13.4, 13.6_

  - [x] 7.2 Send `mode` from the api client
    - `api.js`: `powerPreview(scope, workspacePath, mode)` and `powerInstall(confirmationId, kiroPath, scope, wantsAutoAdd, mode)` always send `mode`.
    - _Requirements: 1.1, 4.3, 12.5, 12.6_

  - [x] 7.3 Build the mode choice and the file list
    - `connect.js`: a second fieldset `#connect-mode` (name `connect-mode`, ids `connect-mode-power` and `connect-mode-mcp`) with exactly two radios, one help sentence each and exactly one checked. Default: `power` when scope is `global` and `kiroPowersExists` or `kiroHomeExists` is true, else `mcp`; missing info fields read as false. While scope is `project`: `power` disabled, `mcp` checked, the reason shown, `mode: 'mcp'` sent, and the last user choice restored on return to `global`. The preview dialog lists each file as `code.path` plus the outcome word including `remove`, renders `notices[].text` as `p.notice`, renders `backups`, and for `alreadyInstalled` shows the message with no list and no enabled confirm button. A failed Preview or install shows the server message, keeps the dialog open, re-enables the confirm button and keeps mode and scope. Rows of `info.installs` show the scope and the mode word with one "Remove from Kiro" button. The "Add as a Kiro Power instead" button and its steps are gone. "Copy MCP configuration" is unchanged. No new colour or CSS file.
    - _Requirements: 4.3, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.9, 12.10, 12.11, 12.12_

  - [x] 7.4 Write the `connect.js` UI test (required)
    - File: `tests/unit/connect-view.test.ts` (additions only, real Chromium, stubbed api). Cases: exactly two radios with exactly one checked; the default in each branch (`global` with the Kiro folder present selects Kiro Power, any other case selects Direct connection); the file list shows the relative path and the outcome, including `remove`; the old button is absent; Tab reaches the radios and the arrow keys change the choice; `project` disables Kiro Power and sends `mcp`; a failed install shows the message and keeps the choice; Escape closes the dialog, sends no install and returns focus. The existing count `fieldset#connect-scope input[type=radio]` stays valid.
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.8, 12.11, 12.12, 14.5_

  - [x] 7.5 Update the copy key list (required)
    - `tests/property/connect-copy.property.test.ts`: add the new keys and remove `powerInstead` and its siblings from the list (data only, no assertion change). `tests/unit/studio-ui-copy.test.ts` and `tests/unit/studio-ui-contrast.test.ts` pass without edits.
    - _Requirements: 12.13, 13.6_

  - [ ]* 7.6 Write the property test for plain text
    - File: `tests/property/connect-copy.property.test.ts` (same file as task 7.5, written after it).
    - **Property 18: New texts are plain**
    - **Validates: Requirements 12.13, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6**

- [x] 8. G-R16 goto change (optional group, CG-8)
  - Owns: `src/compiler/mcp-generator.ts`, the snapshot file `tests/unit/regression-fixture.test.ts` reads (the `goto` option only), `tests/unit/generated-goto-commit.test.ts` (new).
  - Drop the whole group, leaving `mcp-generator.ts` unchanged, if `regression-fixture.test.ts` fails beyond the `goto` option or a `//#fw` patch stops matching. Report which test or line failed.

  - [x] 8.1 Add `waitUntil: 'commit'` to every `page.goto`
    - `mcp-generator.ts`: the three `page.goto` sites in the generated source and the two `//#fw` patch lines that replace them with `call.startUrl`. Each patch's `at` string changes together with its line, and `waitForEffect` still runs before the first step.
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 16.5_

  - [x] 8.2 Write the goto tests (required for this group)
    - File: `tests/unit/generated-goto-commit.test.ts`. Fails when any `page.goto` in the generated source lacks `waitUntil: 'commit'`. Applies every `//#fw` patch and asserts that each one matched. Name any changed fixture line in the commit message.
    - _Requirements: 16.3, 16.4, 16.6_

- [x] 9. Checkpoint - wave 1 groups done (G-A, G-B, G-C, G-E, G-F, G-R16)
  - Require `npm run typecheck`, the tests of the six groups, `tests/unit/regression-fixture.test.ts`, `tests/unit/studio-ui-copy.test.ts`, `tests/unit/studio-ui-contrast.test.ts` and the existing `tests/unit/power-*.test.ts` and `daemonize-power*.test.ts` to pass.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. G-D Power mode engine (CG-4)
  - Owns: `src/studio/power-mode.ts` (new), `src/studio/power-installer.ts`, `tests/unit/power-installer-mode.test.ts`, `tests/property/power-install.property.test.ts`.
  - `power-mode.ts` is written by tasks 10.1 to 10.3 in sequence. `power-installer.ts` is written by task 10.4 only.

  - [x] 10.1 Implement `plan` and `preview` of the engine
    - `power-mode.ts`: `PowerSource`, `PowerPaths`, `powerPaths`, `PowerModePlan`, `PowerModeEngine.plan` and `preview`. Plan steps in design order: name check, confinement with `confineKiro`, `confinePowersFolder` and `checkTargets` (`walkParents: true`, `linkDirs: [folder]`), read each Kiro file by `lstat` (regular file, at most 2 MiB, parsed), `POWER_NAME_TAKEN`, foreign-entry rule with `allowForeign`, `buildPowerCopy` and `findPlainEnvSecrets` (a hit throws `POWER_PLAIN_SECRET`), upserted documents with `write` as `!sameDocument`, backup plan, `switchFrom`, `projectCopyRemains`, `alreadyInstalled`, `baseHashes`. `preview` sorts files by path with no duplicate, lists only changes, adds notices, and writes nothing and changes no modification time.
    - _Requirements: 2.1, 2.2, 2.3, 3.4, 3.5, 3.6, 4.5, 4.6, 4.8, 5.7, 5.8, 6.1, 6.2, 6.3, 6.4, 6.7, 6.8, 6.9, 6.10, 6.11, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7_

  - [x] 10.2 Implement `perform`
    - `power-mode.ts`: re-read both Kiro files and compare with `baseHashes` (`POWER_CHANGED_WHILE_WRITING`), build the record (hashes, created and backup flags carried over for the same lineage), `records.put` before the commit, then one transaction in this order: backups (only when `willWrite`), `removeDirect(record, tx)` when `switchFrom` is set, `staleOwned`, copy files (`create` and `replace` only), registry file, installed file last. A commit failure restores the previous record and throws `POWER_WRITE_FAILED`. When no file changes there is no transaction, and the record is written only when it differs and keeps its `installedAt`. Write each Kiro file through `writeFileAtomic`.
    - _Requirements: 2.3, 2.4, 2.5, 2.6, 2.7, 2.10, 4.5, 4.7, 6.13, 9.4, 9.5, 9.6_

  - [x] 10.3 Implement `remove` and `setApproval`
    - `power-mode.ts`: `remove(record)` confines the record, then one transaction. Per Kiro file: restore the `.bak` and delete it when the hash matches and the record says Daemonize wrote the `.bak`, else remove only the entry (the registry entry stays and goes to `kept` when `source.path` differs from `compiledPath`), and delete a file that Daemonize created and that is now empty with a matching hash. `removeDirAside` only for exactly `<realPowers>/installed/<slug>` and not a link. A missing Kiro file counts as removed. Delete the record after the commit. A failure maps to `POWER_REMOVE_FAILED_POWER` with everything restored. `setApproval` rewrites `DAEMONIZE_ASK_BEFORE_CHANGES` and `DAEMONIZE_APPROVAL_TIMEOUT_MS` in `installed/<name>/mcp.json` only, in one transaction, then `records.put`.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 8.10, 8.11, 8.12, 8.13, 9.12_

  - [x] 10.4 Wire the engine into `StudioPowerInstaller`
    - `power-installer.ts`: private `confineKiro` and `checkTargets` become wrappers of `kiro-confine.ts`. Add `parseMode` (before any path or confirmation; `power` with scope `project` is 400 `POWER_MODE_NEEDS_GLOBAL`). `Confirmation` gains `mode` and `foreign?`, and a mode mismatch is 409 `POWER_CONFIRM_INVALID` with the confirmation left unused. `preview` and `install` delegate to the engine for `power`. Extract the Direct removal into a `DirectRemover` that `remove()` and the switch share. A Direct install in scope `global` over a Power record sets `switchFrom` (Power removal listed with outcome `remove`, record-first order). `remove` dispatches on `record.mode`. `info()` adds `kiroPowersExists` and `mode` per install, skips the slugs `daemonize-power` and `daemonize-agent` and keeps the active-application filter. `install` with `autoAdd: true` stores `{ enabled, scope, mode }`. `runAutoAdd` reads `setting.mode`; in power mode it plans with `interactive: false` and `allowForeign: false`, returns `failed` with `POWER_AUTO_ADD_MODE_CONFLICT` when a switch is needed, re-adds a missing entry only while auto-update is on, and never throws. `setApproval` dispatches on `record.mode`. Direct mode stays byte-identical: same files, Preview and answers.
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 1.6, 4.1, 4.2, 4.4, 4.5, 4.6, 4.8, 9.3, 9.6, 9.7, 9.8, 9.9, 9.10, 9.11, 9.12, 10.5, 10.6, 10.9, 10.10, 15.2, 15.5, 15.6_

  - [x] 10.5 Write the engine and installer unit tests (required)
    - File: `tests/unit/power-installer-mode.test.ts`, temporary home only. One explicit assertion for each case:
      - Preview outcomes `create`, `merge` and `replace`, the `.bak` line, the already-installed plan;
      - an install in Power mode and the replacement notice with its confirmation;
      - the name collision and the `POWER_FOREIGN_NEEDS_CONFIRM` refusal;
      - **transactional rollback**: an injected `fsOps` failure at each write step of an install, of the switch in both directions and of a removal leaves every Kiro file with its previous bytes (or absent), removes every created folder and keeps the prior record; a failing record store leaves files unchanged and stores no record;
      - the exclusive-mode switch in both directions;
      - **remove** and a **repeated remove** that answers 409 and changes no file;
      - **`runAutoAdd` idempotence**: `added` on the first run and `unchanged` on the second, with no write, the same modification times and the same record; `failed` without a throw that leaves every file unchanged; a missing entry re-added only while auto-update is on;
      - `setApproval` writes only the copy `mcp.json`;
      - a confirmation reused, expired (injected clock) or bound to another mode answers 409.
    - _Requirements: 1.4, 1.5, 1.6, 2.4, 2.5, 2.6, 2.7, 3.4, 3.5, 4.5, 4.6, 4.7, 7.1, 7.2, 7.3, 7.4, 8.1, 8.9, 8.10, 8.11, 9.3, 9.4, 9.5, 9.6, 9.7, 9.10, 9.11, 9.12, 14.2_

  - [x] 10.6 Write the no-secret property (required)
    - File: `tests/property/power-install.property.test.ts`. Also run `scanForSecretShapes` from `scripts/lib/secret-scan.mjs` over every written file as a second oracle (tests only).
    - **Property 8: No secret value is written or returned**
    - **Validates: Requirements 5.6, 5.9, 10.4, 11.10**

  - [ ]* 10.7 Write property tests for mode, preview, rollback, restore and removal order
    - File: `tests/property/power-install.property.test.ts` (same file as task 10.6, written after it).
    - **Property 1: Mode validation**
    - **Property 6: Names are validated before any path is built** (full plan check on a temporary home)
    - **Property 10: Preview lists the exact changes and writes nothing**
    - **Property 11: A failed install or removal leaves everything as it was**
    - **Property 12: Install then remove restores the Kiro files**
    - **Property 13: Removals commute**
    - **Validates: Requirements 1.1, 1.2, 1.3, 2.5, 2.6, 3.6, 4.7, 6.11, 7.1, 7.2, 7.4, 7.7, 8.1, 8.2, 8.5, 8.6, 8.7, 8.9, 8.12, 9.7**

  - [ ]* 10.8 Write property tests for update, exclusion and the Compiled_Folder
    - File: `tests/property/power-install.property.test.ts` (same file as task 10.7, written after it).
    - **Property 14: Repeating an update changes nothing**
    - **Property 15: The two modes exclude each other**
    - **Property 16: The Compiled_Folder is never changed**
    - **Validates: Requirements 4.5, 4.6, 4.8, 5.3, 7.4, 8.13, 9.3, 9.4, 9.5, 10.9, 11.8, 11.9**

  - [x] 10.9 Check the Direct_Mode and Daemonize_Power tests unchanged (required)
    - Run every `tests/unit/power-*.test.ts`, `tests/unit/daemonize-power*.test.ts` and `tests/integration/studio-power.test.ts`. Require that they pass and that `git diff` shows no changed assertion in any test that existed before this work.
    - _Requirements: 1.2, 4.4, 14.7, 15.3_

- [x] 11. Checkpoint - wave 2 group done (G-D)
  - Require `npm run typecheck`, the tests of G-D, task 10.9, `tests/unit/regression-fixture.test.ts`, `tests/unit/studio-ui-copy.test.ts` and `tests/unit/studio-ui-contrast.test.ts` to pass.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 12. G-G end to end (CG-7)
  - Owns: `tests/integration/studio-power-mode.test.ts` (new), `docs/kiro-power-install-manual-test.md` (new).

  - [x] 12.1 Write the integration test
    - File: `tests/integration/studio-power-mode.test.ts`. Start a Studio on a temporary home whose `installed.json` already holds another Power. Run a Power install, then `info` (mode `power`, `kiroPowersExists` true), then auto-update (`unchanged`), then remove. Check that the other Power's entry and folder are unchanged, that no real `~/.kiro` path is touched and that no secret value appears in any answer or file. Begin with `// checkpoint-only: needs G-D, G-E, G-F`.
    - _Requirements: 2.1, 2.2, 2.3, 2.10, 3.1, 3.3, 3.6, 5.6, 8.1, 9.3, 10.5, 10.7_

  - [x] 12.2 Write the manual checklist file
    - File: `docs/kiro-power-install-manual-test.md`. One section per check T1 to T7 of the design (question, steps, expected result, a result field to fill). The text is the same as the manual list in Notes.
    - _Requirements: 6.12_

- [x] 13. Final checkpoint - full verification and commits
  - [x] 13.1 Run the full verification
    - In the repository root: `npm run build`, `npm run typecheck` (or `npx tsc --noEmit` if the script is not there yet), `npm run check:secrets`, `npm run studio:build`.
    - In `kiro-extension`: its typecheck, build and package scripts (names as in its `package.json`).
    - In the repository root: `$env:DAEMONIZE_REQUIRE_EXTENSION_BUILD='1'; npm test` (all `checkpoint-only` tests included). Report exact pass and fail counts.
    - _Requirements: 14.7, 14.8_

  - [x] 13.2 Check that old tests are unchanged
    - Require that `git diff` shows no changed assertion in any Direct_Mode test, Daemonize_Power test or `tests/unit/regression-fixture.test.ts`, except the `goto` option line of the snapshot if G-R16 is taken (named in the CG-8 commit message). Added tests and added cases are allowed.
    - _Requirements: 14.7, 15.3, 16.4_

  - [x] 13.3 Create one commit per group (no push)
    - In order, with `git add` of the paths of that group only, no `--no-verify`:
      - CG-0 `feat: install mode in contracts, records and auto-update setting` (G0)
      - CG-1 `feat: Kiro Power registry file helpers` (G-A)
      - CG-2 `refactor: shared Kiro confinement and aside removal step` (G-B)
      - CG-3 `feat: sanitized Power copy builder` (G-C)
      - CG-4 `feat: Kiro Power install, remove and update` (G-D)
      - CG-5 `feat: mode field on Power routes` (G-E)
      - CG-6 `feat: Kiro Power and Direct connection choice in the Connect view` (G-F)
      - CG-7 `test: end-to-end Kiro Power install and manual checklist` (G-G)
      - CG-8 `feat: do not wait for the page load event in the generated server` (G-R16, its own commit, only if the group is taken; name any fixture change)
    - Run `npx tsc --noEmit` and the regression tests before each commit. Do not push.
    - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster first version. The required tests protect the transaction, idempotence, removal, secrets, route checks, the Connect view and old workflows.
- Each task references the requirement criteria it covers. Property tasks name the design property.
- Tests flagged `checkpoint-only` need code from another group and run at the final checkpoint.
- Every commit is made at task 13.3, after the full verification passes. Nothing is pushed.
- Manual checks on a real Kiro (not coding tasks). Run them yourself after the code is done and record the results in `docs/kiro-power-install-manual-test.md`. T1 and T2 decide whether the feature is usable.
  - **T1** After a Power install by file writes, does the Powers panel list the tool as installed, and does Kiro start the server from `installed/<name>/mcp.json`? Does Kiro need `autoInstall`, another field, or a changed `version` in `installed.json`?
  - **T2** Does Kiro re-copy `source.path` into `installed/<name>/` at start or on "Check for updates"? Does the re-copy change `mcp.json` or write secret values? Does Kiro replace `${NAME}` from the process environment in a Power's `mcp.json`?
  - **T3** Does a running Kiro notice the files without a restart? Does it rewrite `installed.json` or `user-added.json` on exit and undo the install?
  - **T4** Does Kiro accept `description` and `source` exactly as written and keep the unknown fields that were preserved?
  - **T5** On Windows, does renaming `installed/<name>/` fail while Kiro is open, and is the message enough?
  - **T6** Is the allow-list copy enough for Kiro, or does Kiro need `mcp-server.js` inside `installed/<name>/`?
  - **T7** After the G-R16 change, does the first step succeed on app.bitly.com and on one more site whose first step needs a complete page?

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3", "1.4"] },
    { "id": 1, "tasks": ["1.5", "1.6"] },
    { "id": 2, "tasks": ["3.1", "4.1", "4.3", "5.1", "6.1", "6.2", "7.1", "7.2", "8.1"] },
    { "id": 3, "tasks": ["3.2", "3.3", "4.2", "5.2", "6.3", "7.3", "8.2"] },
    { "id": 4, "tasks": ["3.4", "4.4", "4.5", "5.3", "5.4", "7.4", "7.5"] },
    { "id": 5, "tasks": ["5.5", "7.6", "10.1"] },
    { "id": 6, "tasks": ["10.2", "10.4"] },
    { "id": 7, "tasks": ["10.3"] },
    { "id": 8, "tasks": ["10.5", "10.6"] },
    { "id": 9, "tasks": ["10.7", "10.9"] },
    { "id": 10, "tasks": ["10.8"] },
    { "id": 11, "tasks": ["12.1", "12.2"] }
  ]
}
```
