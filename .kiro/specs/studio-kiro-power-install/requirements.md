# Requirements Document

## Introduction

Daemonize Studio connects a compiled tool to Kiro through the Power_Installer (`src/studio/power-installer.ts`). Today it writes only the MCP_Settings_File (`<kiroRoot>/settings/mcp.json`, key `mcpServers`) and a skill under `<kiroRoot>/skills/<slug>/`. The button "Add as a Kiro Power instead" (`COPY.powerInstead` in `src/studio/ui/js/copy.js`, built in `src/studio/ui/js/views/connect.js`) writes nothing. It shows manual steps ("import a power from a local folder"). The user must leave the Studio and click through the Kiro Powers panel.

This spec adds a second install mode, **Kiro Power mode**, next to the existing **Direct connection mode** (the MCP server entry). In Kiro Power mode the Studio registers the compiled folder as a local Kiro Power in the Kiro_Powers_Folder (`~/.kiro/powers/`) and keeps it up to date, with one click. It reuses the all-or-nothing transaction (`power-fs.ts`), the path confinement, the install records and the placeholder rules of the existing installer.

Facts the requirements rely on, verified in the code and on the local machine:

- `StudioPowerInstaller` has `preview`, `install`, `remove`, `setApproval`, `runAutoAdd`, `getAutoAdd`, `disableAutoAdd`, `info` and `snippet`. `plan` validates the scope root, `.kiro` confinement and link targets. `perform` writes the backup, the skill and the settings file (last) in one `beginTransaction`, then stores an Install_Record, and calls `undo` when the record cannot be stored. `runAutoAdd` calls `plan` then `perform`, and writes nothing when the bytes already match (`changed` false, outcome `unchanged`).
- `power-config.ts` holds the pure helpers of the settings file (`parseConfig`, `mergeServer`, `removeServer`, `serialize`, `targetPaths`, `sha256`). `power-fs.ts` holds `inside`, `realDeepest`, `beginTransaction` (`write`, `remove`, `removeDir`, `commit` with restore of every touched file and folder) and `writeFileAtomic`.
- An Install_Record (`install-records.ts`) is keyed by `(slug, scope)`, lives in `kiro-installs.json` in the App_Data_Dir and holds paths and a SHA-256 hash, never a secret value. The auto-update setting (`auto-add-store.ts`, file `kiro-auto-add.json`) holds `enabled`, `scope` and, for `project`, `workspacePath`.
- Entries are rebuilt by `buildServerEntry` in `mcp-snippet.ts`. Secrets are `${NAME}` placeholders or are read from the vault by the generated server. Settings such as `DAEMONIZE_MODE`, `DAEMONIZE_DATA_DIR`, `DAEMONIZE_APP_KEY`, `DAEMONIZE_ASK_BEFORE_CHANGES` and `DAEMONIZE_APPROVAL_TIMEOUT_MS` are not secrets.
- The earlier spec `kiro-native-agent-and-firewall` added the Daemonize_Power installer (`src/studio/daemonize-power.ts`, routes `/api/power/daemonize/*`, entry key `daemonize-studio`, record slugs `daemonize-power` and `daemonize-agent`). It writes into `<home>/.kiro` or `<workspace>/.kiro` (`settings/mcp.json`, `skills/daemonize-builder/`, `agents/daemonize.md`, `steering/`). **It does not write to `~/.kiro/powers/`.** It uses the same `power-fs.ts` transaction and the same record store. This spec does not change it.
- The compiler (`src/compiler/kiro-power-generator.ts`) writes `POWER.md`, `plugin.json`, `mcp.json` and `skills/<name>/SKILL.md` into the compiled folder, next to `mcp-server.js` and the replay files. The compiled `mcp.json` holds `${NAME}` placeholders (and `DAEMONIZE_MODE`), and its `args` hold the absolute path of the compiled `mcp-server.js`.
- Observed on the user's machine (`C:\Users\HP\.kiro\powers\`), for local Powers added by hand: `registries/user-added.json` is `{ "powers": [ { "name", "description", "source": { "type": "local", "path" }, "autoInstall"? } ] }`. `installed.json` is `{ "version": "1.0.0", "installedPowers": [ { "name", "registryId": "user-added" } ], "dismissedAutoInstalls": [] }`. `installed/<name>/` is a full copy of the compiled folder. `registries/user-added.json` entries carry a field (`autoInstall`) that only some entries have. The copy of `mcp.json` inside `installed/daemonize-out/` was observed to hold a clear secret value (a password and an authenticator seed), which the compiled folder's own `mcp.json` does not hold. Kiro, not Daemonize, wrote that copy. This is why Requirement 5 exists.
- Kiro documentation ([Install powers](https://kiro.dev/docs/powers/installation)) documents only the user flow: Powers panel, Add Custom Power, Import power from a folder, select a folder that holds `plugin.json` or `POWER.md`, then Install. It documents that a plugin.json Power's MCP servers are managed by Kiro and are not added to `~/.kiro/settings/mcp.json`. It documents no file-level install path and no format for `registries/` or `installed.json`. Content was rephrased for compliance with licensing restrictions.
- Plain-language tests (`tests/unit/studio-ui-copy.test.ts`) reject the whole words `record`, `compile`, `storage state`, `environment variable`, `MCP`, `JSON`, `token` and `CLI` in every text of `copy.js`, in every `copy-*.js` and in every module of `src/studio/messages/`. File paths and names ending in `.json` are exempt. Only `COPY.copyMcp` and `COPY.copyMcpDone` are allowed to break the rule (`TECHNICAL_TEXTS`, pinned by an exact test).
- Every `/api/power/*` route carries `remote: 'blocked'`, so a non-loopback Studio refuses it. Owner-token checks apply to every route that is not in the agent allow-list. Writes answer 409 in sample mode.
- In `src/compiler/mcp-generator.ts`, `page.goto(..., { timeout })` appears in the generated source at three places (the strict run, the run with a deadline, and the two `//#fw` patch lines that replace them with `call.startUrl`). The default `waitUntil` is `load`.

Assumptions (taken from the code and the request, not asked):

- **A1 (unverified).** The format of `registries/user-added.json` and `installed.json` is an internal detail of Kiro, observed on one machine and not documented. The installer treats it as an assumption: it preserves every field it does not know, and refuses to write when a file does not look as expected. A Kiro update can change the format without notice.
- **A2.** Kiro Power mode is user-level only. Kiro keeps Powers in `~/.kiro/powers/`, and no project-level Powers folder is documented. Scope `project` keeps Direct connection mode (Requirement 4).
- **A3.** The two modes are exclusive for one application. A tool is exposed to Kiro once, either by its MCP entry or by its Power, never both (two entries would list every tool twice).
- **A4.** The Power's `mcp.json` keeps `args` pointing at the absolute path of the compiled `mcp-server.js` in the compiled folder (as the Direct connection entry does today). The compiled folder has the `node_modules` the server needs, and `installed/<name>/` is a lighter copy. The design decides which files the copy holds (Open question 2).
- **A5.** An install is made while Kiro may be running. Kiro may re-read or rewrite these files. The installer does not control Kiro's own process, so the success screen tells the user to reload Kiro (the existing `connectedReload` text).
- **A6.** Default mode in the UI is Kiro Power when scope is `global` and the Kiro_Powers_Folder or `~/.kiro` exists. Otherwise the default is Direct connection. The API default (no `mode` field) stays Direct connection, so existing callers and tests keep their behavior.

## Glossary

- **Studio**: The local web application and JSON API started by `daemonize`.
- **Studio_UI**: The pages under `src/studio/ui/`.
- **Power_Installer**: `StudioPowerInstaller` in `src/studio/power-installer.ts`, extended by this spec with Power_Mode.
- **Power_Registry_Writer**: The new code path of the Power_Installer that reads, merges and removes entries in the Kiro_Power_Files. It reuses `power-fs.ts` and `power-config.ts` helpers.
- **Direct_Mode**: The existing install mode. It writes the MCP_Settings_File entry and the skill under `<kiroRoot>/skills/`. Shown to the user as "Direct connection".
- **Power_Mode**: The new install mode. It registers the compiled folder as a local Kiro Power. Shown to the user as "Kiro Power".
- **Install_Mode**: `power` or `mcp` (the API field `mode`). `mcp` is Direct_Mode.
- **Kiro_Powers_Folder**: `<home>/.kiro/powers/`, where `<home>` is the injected home of the Power_Installer (`deps.home`, default the account's home).
- **Registry_File**: `<Kiro_Powers_Folder>/registries/user-added.json`.
- **Installed_File**: `<Kiro_Powers_Folder>/installed.json`.
- **Installed_Folder**: `<Kiro_Powers_Folder>/installed/<name>/`.
- **Kiro_Power_Files**: The Registry_File, the Installed_File and the Installed_Folder.
- **Power_Name**: The name of the Power, equal to the application slug. It matches `^[a-z0-9][a-z0-9-]{0,63}$` (the existing `SERVER_NAME` rule).
- **Registry_Entry**: One item of `powers[]` of the Registry_File, with `name`, `description` and `source: { type: "local", path }`.
- **Installed_Entry**: One item of `installedPowers[]` of the Installed_File, `{ name, registryId: "user-added" }`.
- **Compiled_Folder**: The output folder of the compiled tool (`ActiveApplication.outDir`), holding `POWER.md`, `plugin.json`, `mcp.json`, `mcp-server.js` and the replay files.
- **Power_Copy**: The files the Power_Installer writes into the Installed_Folder, derived from the Compiled_Folder with the Sanitized_Power_Config.
- **Sanitized_Power_Config**: The `mcp.json` of the Power_Copy, rebuilt by `buildServerEntry` with `${NAME}` placeholders and non-secret settings only.
- **Install_Record**: A record of `install-records.ts`. In Power_Mode it also holds the mode, the paths written, the hash of each Kiro_Power_File written and whether a backup exists.
- **Install_Scope**: `global` ("All my projects") or `project` ("Only this project").
- **Auto_Update**: The setting "Keep Kiro up to date" (`auto-add-store.ts`) and `runAutoAdd`.
- **Backup_File**: A copy of a Kiro_Power_File as it was before the first change of Daemonize, next to it, with the suffix `.bak`.
- **Preview**: The answer of `POST /api/power/preview`, the list of files with their outcome, shown before any write.
- **Plain_Language**: The text rules enforced by `tests/unit/studio-ui-copy.test.ts`.
- **Secret_Value**: A password, an authenticator seed, an access code or any value the vault holds.
- **Connect_View**: `src/studio/ui/js/views/connect.js`, with the texts of `copy.js`.

## Requirements

### Requirement 1: Choose the install mode

**User Story:** As a Kiro user, I want to choose between "Kiro Power" and "Direct connection" when I connect a tool, so that I can use the form of install that suits my Kiro setup.

#### Acceptance Criteria

1. THE Power_Installer SHALL accept an optional `mode` field with the exact, case-sensitive string value `power` or `mcp` in the Preview request (`POST /api/power/preview`) and in the install request of `/api/power/*`.
2. WHEN a Preview request or an install request carries no `mode` field, THE Power_Installer SHALL treat the request as `mcp` (Direct_Mode). It SHALL produce the same files, the same Preview content and the same response body as before this change.
3. IF a request carries a `mode` that is not exactly `power` or `mcp` (including an empty string, a different letter case, `null` or a non-string value), THEN THE Power_Installer SHALL answer 400 with a Plain_Language message that names the two allowed values. It SHALL write no file and SHALL NOT create or consume a confirmation.
4. IF an install request carries a `mode` (explicit or defaulted to `mcp`) that differs from the Install_Mode of the Preview that issued its confirmation, THEN THE Power_Installer SHALL answer 409 with the existing confirmation-invalid message and SHALL write no file.
5. WHEN a Preview succeeds, THE Power_Installer SHALL issue a confirmation bound to the scope, the shown path, the application and the Install_Mode of that Preview.
6. THE Power_Installer SHALL accept each confirmation for at most one install request and for at most 10 minutes after the Preview. IF a confirmation is reused or is older than 10 minutes, THEN THE Power_Installer SHALL answer 409 with the existing confirmation-invalid message and SHALL write no file.

### Requirement 2: Install the Power in the Kiro_Powers_Folder

**User Story:** As a Kiro user, I want "Connect to Kiro" to install the compiled tool as a Kiro Power in one click, so that I do not import the folder by hand in the Powers panel.

#### Acceptance Criteria

1. WHEN the user confirms an install in Power_Mode with scope `global`, THE Power_Installer SHALL add the Registry_Entry of the Power_Name to `powers[]` of the Registry_File, or update the existing entry with that `name` in place, so that `powers[]` holds exactly one entry with that `name`, with `source.type` equal to `local` and `source.path` equal to the absolute path of the Compiled_Folder.
2. WHEN the user confirms an install in Power_Mode, THE Power_Installer SHALL add the Installed_Entry `{ name: <Power_Name>, registryId: "user-added" }` to `installedPowers[]` of the Installed_File, and SHALL add nothing when an entry with the same `name` and the same `registryId` already exists, so that `installedPowers[]` holds exactly one such entry.
3. WHEN the user confirms an install in Power_Mode, THE Power_Installer SHALL write the Power_Copy into the Installed_Folder, and SHALL replace any file of the Installed_Folder whose bytes differ from the Power_Copy.
4. WHEN the user confirms an install in Power_Mode, THE Power_Installer SHALL perform these writes in one transaction of `power-fs.ts`, in this order: Backup_Files (criterion 7), Power_Copy, Registry_File, Installed_File.
5. IF any write of the transaction fails, THEN THE Power_Installer SHALL restore every Kiro_Power_File to its previous bytes (or remove it when it did not exist before the install), SHALL remove every folder the transaction created, SHALL store no Install_Record, and SHALL answer 500 with a Plain_Language message.
6. IF every write of the transaction succeeds and the Install_Record cannot be stored, THEN THE Power_Installer SHALL restore every Kiro_Power_File to its previous bytes (or remove it when it did not exist before the install), SHALL remove every folder the transaction created, and SHALL answer 500 with a Plain_Language message.
7. WHEN the install changes a Registry_File or an Installed_File that already exists, THE Power_Installer SHALL write its Backup_File (same folder, same name plus the suffix `.bak`) with the bytes the file held before the change, as part of the same transaction and before the file is changed, and SHALL NOT overwrite a Backup_File that already exists.
8. WHEN the Power_Installer writes a Registry_Entry, THE Power_Installer SHALL set its `description` to the text `Custom power from ` followed by the absolute path of the Compiled_Folder.
9. WHEN the Power_Installer writes the Registry_File or the Installed_File, THE Power_Installer SHALL change only the entry of the Power_Name, limited to the fields `name`, `description`, `source.type` and `source.path` of the Registry_Entry and the fields `name` and `registryId` of the Installed_Entry, and SHALL keep `version`, `dismissedAutoInstalls` and every other field and entry unchanged after parsing.
10. WHEN every write of the transaction has succeeded and the Install_Record is stored, THE Power_Installer SHALL answer success with the list of paths it wrote, relative to `~/.kiro`.

### Requirement 3: Preserve other Powers and unknown fields

**User Story:** As a Kiro user, I want Daemonize to leave my other Powers untouched, so that an install of one tool never breaks another.

#### Acceptance Criteria

1. WHEN the Power_Installer writes the Registry_File, THE Power_Installer SHALL keep every Registry_Entry whose `name` differs from the Power_Name, with a parsed value deep-equal to its value before the write and in the same relative order.
2. WHEN the Power_Installer writes the Registry_File or the Installed_File, THE Power_Installer SHALL keep every field it does not own, at entry level (for example `autoInstall`) and at top level (for example `dismissedAutoInstalls`), with a parsed value deep-equal to its value before the write. The fields the Power_Installer owns are `name`, `description` and `source` of the Registry_Entry of the Power_Name, and the Installed_Entry of the Power_Name.
3. WHEN the Power_Installer writes the Installed_File, THE Power_Installer SHALL keep every Installed_Entry whose `name` differs from the Power_Name, with a parsed value deep-equal to its value before the write and in the same relative order.
4. WHEN the Preview finds a Registry_Entry whose `name` equals the Power_Name and that no Install_Record of Daemonize owns, THE Preview SHALL list that entry as a replacement, naming the existing `source.path`.
5. IF a Registry_Entry whose `name` equals the Power_Name exists and no Install_Record of Daemonize owns it, THEN THE Power_Installer SHALL replace it only when the install request carries a valid confirmation (Requirement 1, criterion 5) issued by a Preview that listed that replacement. Otherwise THE Power_Installer SHALL write nothing and SHALL answer 409 with a Plain_Language message.
6. THE Power_Installer SHALL NOT read, create, modify or delete any file under `installed/<other>/`, `repos/` or `data/` of the Kiro_Powers_Folder, where `<other>` is any name different from the Power_Name.
7. FOR ALL valid Registry_Files and Installed_Files, adding the entry of a Power_Name and then removing it SHALL give, after parsing, a document deep-equal to the original document, with the entry of the Power_Name absent. Only where the original held an entry of the Power_Name SHALL that entry be absent from the result (round-trip property).
8. FOR ALL Registry_Files and Installed_Files, adding the same Registry_Entry or Installed_Entry twice SHALL give the same bytes as adding it once (idempotence).

### Requirement 4: Scope and mode compatibility

**User Story:** As a Kiro user, I want the scope choice to keep working, so that a project-only install still goes to my project.

#### Acceptance Criteria

1. THE Power_Installer SHALL support Power_Mode only for Install_Scope `global`.
2. IF a Preview request or an install request carries `mode` `power` with Install_Scope `project`, THEN THE Power_Installer SHALL answer 400 with a Plain_Language message that says a Kiro Power is added for all projects, SHALL write no file, and SHALL leave every Install_Record unchanged.
3. WHILE the Install_Scope is `project`, THE Connect_View SHALL show Direct connection as the only mode choice and SHALL send `mode` `mcp` in every Preview request and install request.
4. WHEN a request carries `mode` `mcp`, THE Power_Installer SHALL accept Install_Scope `global` and Install_Scope `project` and SHALL produce the same Preview and the same writes as before this change.
5. WHEN a Power_Mode install with Install_Scope `global` is requested for an application that has an Install_Record in Direct_Mode with Install_Scope `global`, THE Preview SHALL list the removal of the MCP_Settings_File entry and of the skill folder of that record, and THE Power_Installer SHALL remove them in the same transaction as the Power_Mode writes.
6. WHEN a Direct_Mode install is requested for an application that has an Install_Record in Power_Mode, THE Preview SHALL list the removal of the Registry_Entry, the Installed_Entry and the Installed_Folder, and THE Power_Installer SHALL remove them in the same transaction as the Direct_Mode writes.
7. IF the transaction of criterion 5 or 6 fails, THEN THE Power_Installer SHALL restore every touched file and folder to its prior content, SHALL keep the existing Install_Record, and SHALL answer with a Plain_Language error message.
8. WHEN a Power_Mode install with Install_Scope `global` is requested for an application that also has an Install_Record in Direct_Mode with Install_Scope `project`, THE Power_Installer SHALL leave the files and the Install_Record of the project copy unchanged, and THE Preview SHALL include a Plain_Language line that says the project copy remains.

### Requirement 5: No Secret_Value is written

**User Story:** As a user who stores passwords in the Daemonize vault, I want the Power files to hold only placeholders, so that no password ends up in a Kiro folder.

#### Acceptance Criteria

1. WHEN the Power_Installer builds the `mcp.json` of the Power_Copy, THE Power_Installer SHALL build it with `buildServerEntry` and SHALL NOT copy any `env` value from the Compiled_Folder `mcp.json` into it.
2. THE Sanitized_Power_Config SHALL contain, in its `env` object, only keys of two kinds: secret names (`DAEMONIZE_SECRET_*`) whose value is exactly the placeholder `${NAME}` for the same name, and the non-secret settings that Direct_Mode writes (`DAEMONIZE_MODE`, `DAEMONIZE_DATA_DIR`, `DAEMONIZE_APP_KEY`, `DAEMONIZE_ASK_BEFORE_CHANGES`, `DAEMONIZE_APPROVAL_TIMEOUT_MS`).
3. THE Power_Installer SHALL leave the Compiled_Folder `mcp.json` byte-for-byte unchanged by every Power_Mode operation (Preview, install, update, remove), including when the install is stopped or rolled back.
4. IF the Compiled_Folder `mcp.json` holds an `env` entry whose name matches `DAEMONIZE_SECRET_*` and whose value is not a `${NAME}` placeholder, THEN THE Power_Installer SHALL write the placeholder `${NAME}` for that name in the Power_Copy and SHALL NOT include the value in any API answer, log line or Install_Record.
5. THE Power_Installer SHALL NOT write into the Installed_Folder any vault file, saved login (storage state) file, `.daemonize` folder or `.env` file, at any depth of the Compiled_Folder.
6. THE answers of `/api/power/*` SHALL contain only names, paths and counts, and SHALL NOT contain any Secret_Value, for success answers and for error answers alike.
7. WHEN the Sanitized_Power_Config is built, THE Power_Installer SHALL check it with `findPlainSecrets`, the same function that `npm run check:secrets` uses.
8. IF `findPlainSecrets` reports one or more plain secrets in the Sanitized_Power_Config, THEN THE Power_Installer SHALL stop the install with a Plain_Language message that names the affected setting and not its value, SHALL write nothing to the Kiro_Power_Files, and SHALL leave every file as it was before the request.
9. FOR ALL Compiled_Folders whose `mcp.json` holds arbitrary `env` strings (at least 8 characters) under secret names, no byte sequence of a secret-named `env` value SHALL appear in any file written by the Power_Installer, in any API answer, or in the Install_Record (property, at least 100 generated cases).
10. WHILE the Power_Copy is read by Kiro, THE Power_Installer SHALL NOT change the way secrets are supplied. WHEN a secret required by the tool is missing from the vault or from the process environment, THE Power_Installer SHALL list it by name, never by value, in the Preview and on the success screen, as Direct_Mode does.

### Requirement 6: Safe handling of the Kiro_Power_Files

**User Story:** As a user, I want Daemonize to refuse to touch a Kiro file it does not understand, so that a format surprise never costs me my installed Powers.

#### Acceptance Criteria

1. IF the Registry_File or the Installed_File exists and is not valid JSON, THEN THE Power_Installer SHALL write nothing, SHALL store no Install_Record, and SHALL answer 409 with a Plain_Language message that names the path of the failing file and tells the user to fix or remove it.
2. IF the Registry_File exists and its top-level value is not an object, or its `powers` field is present and is not an array, THEN THE Power_Installer SHALL write nothing, SHALL store no Install_Record, and SHALL answer 409 with a Plain_Language message that names the path of the Registry_File.
3. IF the Installed_File exists and its top-level value is not an object, or its `installedPowers` field is present and is not an array, THEN THE Power_Installer SHALL write nothing, SHALL store no Install_Record, and SHALL answer 409 with a Plain_Language message that names the path of the Installed_File.
4. IF a Kiro_Power_File is larger than 2 MiB (2,097,152 bytes), THEN THE Power_Installer SHALL write nothing, SHALL store no Install_Record, and SHALL answer 409 with a Plain_Language message that names the path of that file and states the 2 MiB limit. A file of exactly 2,097,152 bytes SHALL be accepted.
5. IF the Registry_File does not exist, THEN THE Power_Installer SHALL create it with the single top-level field `powers`, an array that holds only the Registry_Entry of the Power_Name.
6. IF the Installed_File does not exist, THEN THE Power_Installer SHALL create it with `version` `1.0.0`, `installedPowers` holding only the Installed_Entry of the Power_Name, and `dismissedAutoInstalls` as an empty array.
7. WHEN the Kiro_Powers_Folder does not exist, THE Preview SHALL state that Kiro has not created it yet and SHALL list it as a folder to create.
8. WHEN neither the Kiro_Powers_Folder nor `<home>/.kiro` exists, THE Preview SHALL state that Kiro does not appear to be installed, and THE Power_Installer SHALL still accept the install request that carries the confirmation of that Preview.
9. WHEN the Power_Installer reads a Kiro_Power_File, THE Power_Installer SHALL read it as a regular file without following a link.
10. IF a Kiro_Power_File target is a link, is not a regular file, or has a real path outside the real Kiro_Powers_Folder, THEN THE Power_Installer SHALL write nothing, SHALL store no Install_Record, and SHALL refuse with the existing `POWER_TARGET_LINK` behavior for a link or a non-regular file, and with the existing `POWER_KIRO_OUTSIDE` behavior for a real path outside the real Kiro_Powers_Folder.
11. WHEN the Power_Installer receives a request, THE Power_Installer SHALL validate the Power_Name against `^[a-z0-9][a-z0-9-]{0,63}$` before it builds any path, and IF the Power_Name does not match, THEN THE Power_Installer SHALL answer 400 with a Plain_Language message and SHALL write nothing, so that no `..`, path separator or drive letter reaches a path under the Kiro_Powers_Folder.
12. THE Power_Registry_Writer SHALL carry a code comment that states the Kiro_Power_Files format as assumption A1, the date of the observation (`YYYY-MM-DD`), and the link `https://kiro.dev/docs/powers/installation`.
13. WHEN the Power_Installer writes a Kiro_Power_File, THE Power_Installer SHALL write the full content to a temporary file in the same folder and then rename it over the target, so that a concurrent reader sees either the previous content or the new content, never a partial one.

### Requirement 7: Preview shows the exact files

**User Story:** As a Kiro user, I want to see which files will be created or changed before I confirm, so that I know what Daemonize does in my Kiro folder.

#### Acceptance Criteria

1. WHEN a Preview is made in Power_Mode, THE Power_Installer SHALL list each Kiro_Power_File and each file of the Power_Copy whose bytes would change. Each item SHALL give a path relative to `~/.kiro`, using `/` as the separator (for example `powers/registries/user-added.json`), and the outcome `create`, `merge` or `replace`. The list SHALL be sorted by path in ascending order, and no path SHALL appear twice.
2. WHEN a Preview is made in Power_Mode, THE Power_Installer SHALL give the outcome `merge` to the Registry_File and the Installed_File if the file exists, and `create` if it does not exist. For each file of the Installed_Folder, THE Power_Installer SHALL give `create` if the file does not exist and `replace` if it exists with different bytes.
3. WHEN a Preview is made in Power_Mode, THE Preview SHALL state, for each of the Registry_File and the Installed_File, whether a Backup_File will be written, and SHALL give the path of that Backup_File relative to `~/.kiro`. The Preview SHALL state that no Backup_File will be written if the file does not exist or if its Backup_File already exists.
4. WHEN the Power_Copy, the Registry_Entry and the Installed_Entry already hold the bytes the install would write, THE Preview SHALL list 0 files and SHALL mark the plan as already installed.
5. WHEN a Preview is made in Power_Mode, THE Preview SHALL carry `mode` with the value `power`, and SHALL carry `placeholders`, `missingSecrets` and `requiredSecrets` with the same names, types and meaning as in Direct_Mode. The Preview SHALL hold secret names only, never a Secret_Value.
6. IF a Preview in Power_Mode is refused under Requirement 4 or Requirement 6, THEN THE Preview SHALL list 0 files and SHALL give the refusal message of that requirement.
7. THE Preview SHALL create, change or remove no file or folder in the Kiro_Powers_Folder, in `~/.kiro`, in the App_Data_Dir or in the Compiled_Folder, and SHALL leave the modification time of every existing file in those folders unchanged.

### Requirement 8: Remove the Power cleanly

**User Story:** As a Kiro user, I want "Remove from Kiro" to remove exactly what Daemonize added, so that my other Powers stay as they are.

#### Acceptance Criteria

1. WHEN the user confirms a removal of a Power_Mode install and an Install_Record exists for the scope and application, THE Power_Installer SHALL remove the Registry_Entry of the Power_Name, the Installed_Entry of the Power_Name (`registryId` `user-added`) and the Installed_Folder of the Power_Name in one transaction of `power-fs.ts`.
2. THE Power_Installer SHALL remove an entry only when an Install_Record of Daemonize names it, and SHALL remove an Installed_Folder only when it is the folder `installed/<Power_Name>` under the real Kiro_Powers_Folder named by that record.
3. IF the real path of the Installed_Folder or of a Kiro_Power_File is a link, or leaves the real Kiro_Powers_Folder, THEN THE Power_Installer SHALL change no file or folder and SHALL refuse with the `POWER_TARGET_LINK` or `POWER_KIRO_OUTSIDE` behavior of Requirement 6.
4. IF the `source.path` of the Registry_Entry of the Power_Name no longer equals the Compiled_Folder path named by the Install_Record, THEN THE Power_Installer SHALL leave that Registry_Entry in place and SHALL name it as kept in the removal answer.
5. WHEN a Kiro_Power_File has, at removal time, the SHA-256 hash stored in the Install_Record and its Backup_File exists, THE Power_Installer SHALL restore the file from the Backup_File and SHALL delete the Backup_File.
6. IF a Kiro_Power_File has, at removal time, a hash different from the one stored in the Install_Record, or its Backup_File does not exist, THEN THE Power_Installer SHALL remove only the entry of the Power_Name from that file, SHALL keep every other entry and field, and SHALL leave any Backup_File in place.
7. WHEN the removal leaves the Registry_File with no entry in `powers[]` or the Installed_File with no entry in `installedPowers[]`, and the Install_Record says Daemonize created that file and its hash before removal matches the record, THE Power_Installer SHALL delete that file and its Backup_File.
8. WHEN a removal succeeds, THE Power_Installer SHALL delete the Install_Record and SHALL answer with the paths removed, restored and kept, relative to `~/.kiro`, and no Secret_Value.
9. IF a write of the removal transaction fails, THEN THE Power_Installer SHALL restore every file and folder it touched to its previous bytes, SHALL keep the Install_Record and SHALL answer 500 with a Plain_Language message.
10. WHEN no Install_Record exists for the scope and application, THE Power_Installer SHALL answer 409 with the existing nothing-to-remove message and SHALL change no file.
11. IF a removal is repeated after it succeeded, THEN THE Power_Installer SHALL answer 409 with the nothing-to-remove message and SHALL change no file (idempotence).
12. THE Power_Installer SHALL leave every `installed/<other>/` folder, every Registry_Entry and every Installed_Entry whose `name` differs from the Power_Name unchanged. FOR ALL pairs of Power_Names A and B, removing A then B SHALL give the same file bytes as removing B then A (confluence).
13. THE Power_Installer SHALL leave every file of the Compiled_Folder unchanged on removal.

### Requirement 9: Auto-update and idempotence

**User Story:** As a Kiro user, I want "Keep Kiro up to date" to refresh the Power after I compile again, so that Kiro always uses the latest version of the tool.

#### Acceptance Criteria

1. THE Auto_Update setting SHALL record the Install_Mode as `power` or `mcp`.
2. IF the stored Auto_Update setting has no Install_Mode or an Install_Mode other than `power` or `mcp`, THEN THE Power_Installer SHALL read the Install_Mode as `mcp`.
3. WHEN `runAutoAdd` runs with Install_Mode `power` and Auto_Update is on, THE Power_Installer SHALL rebuild the Power_Copy, the Registry_Entry and the Installed_Entry from the current Compiled_Folder, and SHALL write only the Kiro_Power_Files whose bytes differ from the rebuilt bytes.
4. WHEN `runAutoAdd` runs with Install_Mode `power` and every Kiro_Power_File already holds the bytes it would write, THE Power_Installer SHALL write no file, SHALL leave the modification time of every Kiro_Power_File unchanged, SHALL NOT change the Install_Record, and SHALL return the outcome `unchanged`.
5. WHEN `runAutoAdd` runs a second time right after a first run that returned `added` or `unchanged`, with the same Compiled_Folder bytes, scope and Install_Mode, THE Power_Installer SHALL return the outcome `unchanged` and SHALL leave the bytes and modification times of every Kiro_Power_File as the first run left them.
6. WHEN `runAutoAdd` writes at least one Kiro_Power_File in Power_Mode, THE Power_Installer SHALL use the same transaction, rollback and Install_Record update as the interactive Power_Mode install (Requirement 2, criteria 4 to 7), and SHALL return the outcome `added`.
7. IF `runAutoAdd` fails in Power_Mode, THEN THE Power_Installer SHALL restore every Kiro_Power_File to its bytes from before the run, SHALL leave the Install_Record unchanged, SHALL return the outcome `failed` with a Plain_Language message, and SHALL NOT throw.
8. WHILE the Install_Mode of the Auto_Update setting is `power`, THE Power_Installer SHALL NOT write the MCP_Settings_File or any file under `<kiroRoot>/skills/`.
9. WHEN the user saves Auto_Update during an install, THE Studio SHALL store the Install_Mode that the confirmed install used.
10. WHEN `runAutoAdd` runs with Install_Mode `power`, an Install_Record of the Power_Mode install exists, and the Registry_Entry or the Installed_Entry of the Power_Name is absent from its file, THE Power_Installer SHALL, only if Auto_Update is on, add the missing entry again and SHALL return the outcome `added`.
11. IF `runAutoAdd` runs with Install_Mode `power`, Auto_Update is off, and the Registry_Entry or the Installed_Entry is absent, THEN THE Power_Installer SHALL write no Kiro_Power_File and SHALL NOT return `added`.
12. WHEN `setApproval` is called for an application installed in Power_Mode, THE Power_Installer SHALL change the Ask-before-changes settings only in the `mcp.json` of the Power_Copy, in one transaction with the same rollback as Direct_Mode, and SHALL NOT write the MCP_Settings_File.

### Requirement 10: Install records and information

**User Story:** As a Kiro user, I want the Studio to show what is installed and how, so that I can remove or change it.

#### Acceptance Criteria

1. WHEN the Power_Installer stores an Install_Record, THE Power_Installer SHALL store the Install_Mode (`power` or `mcp`) in that record.
2. IF a stored Install_Record has no Install_Mode field, THEN THE Power_Installer SHALL read that record as `mcp` and SHALL NOT rewrite the file only because of that read.
3. THE Install_Record in Power_Mode SHALL hold these four items and no other path or content:
   - the absolute path of each file and folder the Power_Installer wrote;
   - the SHA-256 hash (64 lowercase hexadecimal characters) of each Kiro_Power_File as written;
   - a flag for each of the Registry_File and the Installed_File saying whether Daemonize created it (`true`) or it already existed (`false`);
   - a flag for each Backup_File saying whether it exists.
4. THE Install_Record SHALL hold no Secret_Value, in any field and in any mode.
5. WHEN a client sends a request to `/api/power/info`, THE `/api/power/info` answer SHALL list every stored Install_Record that is not a Daemonize_Power record, one item per `(slug, scope)` pair. Each item SHALL hold `scope` (`global` or `project`), `slug` (string), `kiroPath` (string, the absolute path of the Kiro folder the record was written under), `askBeforeChanges` (boolean) and `mode` (`power` or `mcp`).
6. IF no such Install_Record exists, THEN THE `/api/power/info` answer SHALL hold an empty list of installs.
7. THE `/api/power/info` answer SHALL hold `kiroPowersExists` as a boolean. It SHALL be `true` when the Kiro_Powers_Folder exists as a folder at the time of the request, and `false` otherwise.
8. WHEN `kiro-installs.json` was written before this change, THE Power_Installer SHALL load it with the same file name and the same key layout, without a migration step and without a write, and SHALL report each of its records with `mode` `mcp`.
9. WHEN an Install_Record in Power_Mode (scope `global`) and an Install_Record in Direct_Mode (scope `project`) both exist for one application, THE `/api/power/info` answer SHALL list both, as two items.
10. THE Power_Installer SHALL NOT change, replace or remove a Daemonize_Power record. The record slugs `daemonize-power` and `daemonize-agent` and the entry key `daemonize-studio` SHALL keep their values, and an install of this feature SHALL NOT create a record with any of these slugs.

### Requirement 11: Routes and security

**User Story:** As a user, I want the new behavior to follow the Studio security model, so that nothing outside my machine and my session can change my Kiro folder.

#### Acceptance Criteria

1. THE routes `/api/power/preview`, `/api/power/install`, `/api/power/remove`, `/api/power/info`, `/api/power/auto-add` and `/api/power/approval` SHALL keep `remote: 'blocked'`, so that a Studio listening on a non-loopback address refuses each of them, and SHALL stay owner only, with none of them in the agent allow-list.
2. THE routes `/api/power/preview` and `/api/power/install` SHALL accept `mode` as the only new field, and THE routes `/api/power/remove`, `/api/power/info`, `/api/power/auto-add` and `/api/power/approval` SHALL accept no new field.
3. IF a request to one of these routes carries a field that the route does not accept, THEN THE Studio SHALL answer 400 with the existing unexpected-field message and SHALL write nothing.
4. WHILE the Studio runs in sample mode, THE Studio SHALL answer 409 to each of these routes that writes, with the same message as today, and SHALL write nothing.
5. IF a request to one of these routes carries a missing or wrong owner token, THEN THE Studio SHALL refuse it with the same answer as today, before the Power_Installer reads or writes any file.
6. THE Power_Installer SHALL write only inside the Kiro_Powers_Folder, the real `~/.kiro` (Direct_Mode) and the App_Data_Dir (Install_Records and the Auto_Update setting).
7. IF the real path of a write target, after resolving links, is outside the three locations of criterion 6, THEN THE Power_Installer SHALL refuse the write, SHALL write nothing and SHALL answer with a Plain_Language message.
8. THE Power_Installer SHALL NOT create, change, rename or delete any file or folder inside the Compiled_Folder.
9. THE Power_Installer SHALL NOT execute, import or start any file of the Compiled_Folder during an install, a removal or an update.
10. THE Studio SHALL NOT write any Secret_Value into a log, an answer, an Install_Record or a notification. A `${NAME}` placeholder is not a Secret_Value.

### Requirement 12: Studio UI for the two modes

**User Story:** As a Kiro user, I want to see the Kiro Power option as a real choice with a preview of the files, so that I can install in one click.

#### Acceptance Criteria

1. THE Connect_View SHALL show exactly two radio buttons in one exclusive group, labeled "Kiro Power" and "Direct connection", with exactly one selected at all times.
2. WHEN the Connect_View opens with scope `global` and the Kiro_Powers_Folder or `~/.kiro` exists (A6), THE Connect_View SHALL select "Kiro Power" by default. WHEN the Connect_View opens in any other case, THE Connect_View SHALL select "Direct connection" by default.
3. WHILE the scope is `project`, THE Connect_View SHALL select "Direct connection", SHALL disable the "Kiro Power" radio button, SHALL show a Plain_Language reason next to it that says a Kiro Power is added for all projects, and SHALL send `mode` `mcp` (Requirement 4.3).
4. THE Connect_View SHALL NOT render the button "Add as a Kiro Power instead" or its manual steps. THE Connect_View SHALL show one sentence of at most 160 characters for each mode, next to its radio button, that explains what the mode does.
5. WHEN the user chooses "Connect to Kiro" while "Kiro Power" is selected, THE Connect_View SHALL call the Preview with `mode` `power`. THE Connect_View SHALL show in the dialog every file the Preview lists (Requirement 7.1), one per row, as its path in a `code.path` element followed by its outcome word (`create`, `merge` or `replace`).
6. WHEN the user confirms the dialog, THE Connect_View SHALL send the install request with the same `mode` as the Preview, and SHALL disable the confirm button until the request ends. WHEN the install succeeds, THE Connect_View SHALL show the written paths, the placeholders, the missing secrets by name and the reload hint, as it does for Direct_Mode.
7. WHEN the Preview marks the plan as already installed, THE Connect_View SHALL show a Plain_Language message that the tool is already installed, SHALL show no file list, and SHALL NOT show an enabled confirm button.
8. WHEN the Preview lists the removal of a Direct_Mode install (Requirement 4.5) or of Power files (Requirement 4.6), THE Connect_View SHALL show each removed path in the file list with the outcome word `remove`. WHEN the Preview says that a project copy remains (Requirement 4.8), THE Connect_View SHALL show that notice in the dialog.
9. THE Connect_View SHALL show each install returned by `/api/power/info` as one row with its scope and its mode ("Kiro Power" or "Direct connection"), and SHALL show one "Remove from Kiro" button in each row.
10. THE Connect_View SHALL keep the "Copy MCP configuration" button unchanged in its label, its position and its behavior.
11. IF the Preview request or the install request fails, THEN THE Connect_View SHALL show the Plain_Language reason returned by the server in the dialog, SHALL keep the dialog open, SHALL re-enable the confirm button, and SHALL keep the selected mode and scope.
12. THE Connect_View SHALL let the user reach the radio buttons with Tab and change the selection with the arrow keys. WHEN the user presses Escape while the dialog is open, THE Connect_View SHALL close the dialog, SHALL send no install request, and SHALL return the focus to the element that opened it.
13. THE Connect_View SHALL take every new text from `copy.js`. THE new texts SHALL pass `tests/unit/studio-ui-copy.test.ts` and `tests/property/connect-copy.property.test.ts` (with the new keys added to its list), and THE new elements SHALL pass `studio-ui-contrast.test.ts` without a new color.

### Requirement 13: Plain-language copy for the new texts

**User Story:** As a user who is not a developer, I want the new texts to avoid technical words, so that I can follow them.

#### Acceptance Criteria

1. THE Studio SHALL write every new text of `copy.js` and every new server message in `src/studio/messages/` without any of these words, matched as whole words and ignoring letter case: `record`, `compile`, `storage state`, `environment variable`, `MCP`, `JSON`, `token` and `CLI`. The only exemption is a file path, or a file name ending in `.json`, shown as a path.
2. THE Studio_UI SHALL name Direct_Mode "Direct connection" in every new text and SHALL NOT use the words "MCP server" in any new text. This choice differs from the user's wording ("MCP server mode") and favors the tests (see Open question 5).
3. IF a Kiro_Power_File cannot be read as valid settings, THEN THE Studio SHALL show a message that calls it "settings text" or "file" and does not use the word "JSON", as the existing `POWER_SETTINGS_NOT_JSON` message does.
4. THE Studio SHALL NOT add any text to `TECHNICAL_TEXTS`, so that `studio-ui-copy.test.ts` keeps `TECHNICAL_TEXTS` equal to `copyMcp` and `copyMcpDone` only.
5. WHEN a new message names a file, THE Studio SHALL show the file path as a path, so that the exemption of `studio-ui-copy.test.ts` applies. THE message SHALL NOT use a banned word from criterion 1 outside that path.
6. WHEN `studio-ui-copy.test.ts` runs on the new texts, THE test SHALL pass with zero banned-word matches outside file paths and `.json` file names.

### Requirement 14: Tests and checks

**User Story:** As a maintainer, I want tests that cover the new behavior and its failure cases, so that an install never leaves Kiro half-configured.

#### Acceptance Criteria

1. THE test suite SHALL include unit tests of the Power_Registry_Writer pure helpers in `tests/unit/power-config.test.ts` or a sibling file in `tests/unit/`. Each of the following cases SHALL have at least one test with an explicit assertion: add an entry, replace an entry, remove an entry, preserve an unknown field, a missing file, a malformed file (invalid JSON), a wrong type (Registry_File not an object, `powers` not an array, Installed_File not an object, `installedPowers` not an array), a file larger than 2 MiB, idempotence of add, and the add-then-remove round trip.
2. THE test suite SHALL include tests of the Power_Installer in `tests/unit/power-installer.test.ts` and in at least one sibling file. Each of the following cases SHALL have at least one test with an explicit assertion:
   - the Preview outcomes `create`, `merge` and `replace`, the Backup_File line, and the already-installed plan;
   - an install in Power_Mode;
   - the replacement notice of Requirement 3.4;
   - a rollback after an injected `fsOps` failure at each write step of the transaction. The test SHALL check that every Kiro_Power_File has its previous bytes (or does not exist) and that no Install_Record is stored;
   - a rollback when the Install_Record cannot be stored;
   - the exclusive-mode switch in both directions (Requirements 4.5 and 4.6);
   - `remove`, and a repeated `remove` that answers 409 and changes no file;
   - `runAutoAdd` in Power_Mode that returns `added` on the first run and `unchanged` on the second run, and `runAutoAdd` that returns `failed` without throwing and leaves every Kiro_Power_File unchanged.
3. THE test suite SHALL include one property test for each of Requirements 3.7, 3.8, 5.9 and 9.5, run with the existing property runner and with at least 100 generated cases per property.
4. THE test suite SHALL include route tests in `tests/unit/power-routes.test.ts` for the `mode` field. Each of the following cases SHALL have at least one test with an explicit assertion on the status code and on the absence of written files for the failure cases:
   - no `mode` (Direct_Mode is used);
   - an invalid `mode` (400);
   - an unknown field (400);
   - `mode` `power` with scope `project` (400);
   - a non-loopback request (refused, `remote: 'blocked'`);
   - a missing or wrong owner token (refused before the Power_Installer runs);
   - a write in sample mode (409).
5. THE test suite SHALL include a UI test of `connect.js` that checks each of the following:
   - exactly two radio choices, "Kiro Power" and "Direct connection", with exactly one selected;
   - the default of A6 in each of its two branches (`global` with the Kiro folder present selects "Kiro Power", and any other case selects "Direct connection");
   - the Preview file list shows the relative path and the outcome of each file;
   - the button "Add as a Kiro Power instead" is absent;
   - keyboard behavior: the radio choices can be focused with Tab and changed with the arrow keys;
   - when an install fails, the Plain_Language error message is shown and the choice stays selected.
6. THE test suite SHALL use a temporary home folder for every test that reads or writes Kiro files, and SHALL NOT read or write the real `~/.kiro`. A test SHALL fail if a path under the account's real home `.kiro` is passed to a file operation.
7. THE test suite SHALL pass every Direct_Mode test that existed before this change without any change to its assertions. A change that only adds new tests or new cases SHALL be allowed.
8. WHEN the work is complete, `npm run typecheck`, `npm run check:secrets` and the Vitest suites that touch `src/studio/` and `src/compiler/` SHALL each exit with code 0.
9. THE work SHALL be delivered as one commit per requirement group, and SHALL NOT be pushed to a remote unless the user asks.

### Requirement 15: Align with the existing Daemonize_Power installer (reuse)

**User Story:** As a maintainer, I want one transaction and one confinement code for every Kiro install, so that the two installers do not drift apart.

#### Acceptance Criteria

1. THE Power_Registry_Writer SHALL import `beginTransaction`, `inside`, `realDeepest` and `writeFileAtomic` from `power-fs.ts`, and `parseConfig` and `sha256` from `power-config.ts`, and SHALL NOT define a second implementation of any of these functions in its own module.
2. THE Power_Registry_Writer SHALL NOT contain its own copy of the confinement logic of `confineKiro` and `checkTargets`. THE Power_Registry_Writer, `power-installer.ts` and `daemonize-power.ts` SHALL call one shared implementation wherever their confinement behavior is the same.
3. WHEN the confinement logic is shared, THE Daemonize_Power installer SHALL return the same results, the same refusals, the same written file set and the same file contents as before this feature for the same inputs, and every existing test of `daemonize-power.ts` SHALL pass without modification.
4. THE Studio SHALL keep the routes `/api/power/daemonize/*`, the record slugs `daemonize-power` and `daemonize-agent`, and the extension command "Install the Daemonize Power" unchanged in name, path and behavior.
5. WHEN the Power_Installer runs in Direct connection mode or in Kiro Power mode, THE Power_Installer SHALL apply `askBeforeChanges` and `toolRisks` with the same meaning in both modes. IF the caller gives no `askBeforeChanges` value, THEN THE Power_Installer SHALL set it to on when at least one tool in `toolRisks` changes data, and SHALL set it to off when no tool does.
6. WHERE the Kiro_Extension reads `/api/power/info`, THE Studio SHALL return every field that the response returned before this feature, with the same name and value type, and SHALL add one field named `mode` that identifies Direct connection mode or Kiro Power mode.

### Requirement 16: Optional, do not wait for the page `load` event in the generated server

**User Story:** As a user of a site with slow frames and trackers (such as app.bitly.com), I want the generated server to move on when the page has been received, so that a call does not wait more than 360 seconds.

#### Acceptance Criteria

1. WHERE this optional requirement is taken, WHEN the generated `mcp-server.ts` starts the web replay run, THE generated `mcp-server.ts` SHALL call `page.goto` with `waitUntil: 'commit'` and SHALL then call the existing `waitForEffect` before the first replay step.
2. WHERE this optional requirement is taken, WHEN the generator emits the run with a deadline (the second `page.goto` in `mcp-generator.ts`), THE generator SHALL emit that `page.goto` with `waitUntil: 'commit'`, and no `page.goto` in the generated `mcp-server.ts` SHALL use another `waitUntil` value.
3. WHERE this optional requirement is taken, THE `//#fw` patch lines of the firewall (the replacements containing `call.startUrl`) SHALL carry `waitUntil: 'commit'` on their `page.goto`, and each patch SHALL still match its `at` line, so that applying the patch changes the generated source in 100% of the patched locations.
4. WHERE this optional requirement is taken, THE change SHALL pass `tests/unit/regression-fixture.test.ts` with either no fixture change, or a fixture change limited to the `goto` option, and the commit message SHALL name the fixture change.
5. IF the change breaks `tests/unit/regression-fixture.test.ts` beyond the `goto` option, or a `//#fw` patch line no longer matches its `at` line, THEN THE work SHALL leave `mcp-generator.ts` unchanged, SHALL keep the other Requirement 1 to 15 work unaffected, and SHALL report which test or patch line failed.
6. WHERE this optional requirement is taken, THE change SHALL be one commit separate from the Power install work and SHALL include a test that fails when any `page.goto` in the generated source lacks `waitUntil: 'commit'`.
7. WHERE this optional requirement is taken, THE work SHALL verify, with one replay test or one manual run against app.bitly.com, that the first step after `goto` succeeds on a page whose `load` event has not fired, and SHALL report in the commit message or the final report which of the two was done and its result.

## Open questions

1. **Documented install path.** Kiro documents only the Powers panel flow (folder import), no file-level install and no format of `registries/user-added.json` or `installed.json` (source: [Install powers](https://kiro.dev/docs/powers/installation), checked for this spec). Is it acceptable to write these files directly (assumption A1), with a fail-safe on any unknown shape, or should the Studio keep a "Open the Powers panel" fallback when the files look unexpected?
2. **What goes into `installed/<name>/`.** The observed Kiro copy holds the whole Compiled_Folder (sources, tests, `sandbox`, `node_modules`). A full copy is large and may carry a `.daemonize` folder or saved files. Proposed: copy an allow-list (`POWER.md`, `plugin.json`, the Sanitized_Power_Config `mcp.json`, `skills/`, `mcp-server.js` and the replay files) and keep `args` pointing at the Compiled_Folder (A4). Does this match what Kiro expects, or must the copy be self-contained?
3. **Does Kiro re-copy on its own?** Kiro was seen to write secret values into its own copy of `mcp.json` (see Introduction). If Kiro re-imports the folder from `source.path` at start or on "Check for updates", Kiro, not Daemonize, controls the final content of `installed/<name>/`. The design must test this on a real Kiro, and may need to make the Compiled_Folder `mcp.json` itself placeholder-only (it already is) as the real protection.
4. **Both modes at once.** A3 makes the modes exclusive for one application and global scope. Is it acceptable that a `project` Direct connection stays next to a global Power (Requirement 4.7), or should the Studio block that case?
5. **Wording conflict.** The user asked for "Kiro Power vs MCP server". Plain-language tests forbid "MCP" in new texts, and `TECHNICAL_TEXTS` is pinned. The proposed label is "Direct connection". Confirm, or accept a test change (not proposed here).
6. **Auto-update file format.** `kiro-auto-add.json` gains a `mode` field (Requirement 9.1). An older Studio reading a newer file may ignore the field. Is a version bump of the file needed?
7. **Kiro running during writes.** Kiro may hold or rewrite these files while the Studio writes (A5). Is a "restart Kiro" message enough, or should the Studio detect a lock?
8. **Remote listener.** The Power routes are blocked for a remote Studio. This spec adds no remote access. Confirm no read-only status is needed for the Kiro_Extension through the agent allow-list.
9. **Bonus.** The `goto` change (Requirement 16) touches three places of `mcp-generator.ts` (lines near 314, 382, and the `//#fw` patch at 988 to 1008). Is `waitUntil: 'commit'` safe for pages that need the `load` event before the first step on other sites?
