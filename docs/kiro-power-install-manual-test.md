# Kiro Power install: manual checks on a real Kiro

These checks (T1 to T7) cannot be settled from code. They are run by hand on a machine with Kiro installed, and the results are recorded in this file.

## Why these checks exist

The Studio "Kiro Power" mode installs a tool by writing files under `~/.kiro/powers/` itself (`installed.json`, `user-added.json`, `installed/<name>/`). The format of that folder is not documented. It was observed on one machine only (assumption A1). The official page is <https://kiro.dev/docs/powers/installation>, and it does not describe these files.

So the feature depends on Kiro accepting files it did not write. T1 and T2 decide whether the feature is usable. T3 to T7 settle smaller open points.

T2 matters most: it asks whether Kiro replaces `${NAME}` placeholders from the process environment in a Power's `mcp.json`. If it does not, Power mode cannot keep secrets out of the files, and it is not usable.

## Before you start

- **Back up `~/.kiro/powers/`** (copy the whole folder somewhere else). Several checks write into it, and Kiro may rewrite it.
- **Check `~/.kiro/powers/installed/daemonize-out/mcp.json`.** On the machine where the format was observed, this file held clear secret values that Kiro itself had written. Open it and look at every value under `env` and in any header. If a value is a real secret and not a `${NAME}` placeholder, replace it with the placeholder (or delete the value), and rotate that secret if the file was ever shared or backed up. Do not paste its content into this file, an issue, or a chat.
- Close any other work in Kiro. Use a test tool, not one you depend on.
- Never write a secret value in the Result fields below.

Fill each "Result" field with: date, Kiro version (Kiro menu, About), pass or fail, notes.

---

## T1. Does Kiro accept a Power installed by file writes?

**Question.** After a Power install by file writes, does the Powers panel list the tool as installed, and does Kiro start the server from `installed/<name>/mcp.json`? Does Kiro need `autoInstall`, another field, or a changed `version` in `installed.json`?

**Steps.**

1. Quit Kiro. Back up `~/.kiro/powers/`.
2. Start Studio and open a workflow with a compiled tool. Go to the Connect view.
3. Choose "Kiro Power" (not "Direct connection"), pick the global scope, and press the install button. Confirm the Preview.
4. In `~/.kiro/powers/`, open `installed.json` and check that an entry for the tool exists. Note its fields (`version`, `autoInstall` if present, `source`).
5. Open `~/.kiro/powers/installed/<name>/` and check that `POWER.md`, `mcp.json` and the allowed files are there.
6. Start Kiro. Open the Powers panel.
7. Check whether the tool is listed as installed. Open the MCP servers view and check whether the server starts and its tools appear.
8. If the tool is not listed or not started, change one thing at a time: add `autoInstall`, then add another field copied from a Power Kiro installed itself, then raise `version` in `installed.json`. Restart Kiro after each change and note which change made it work.

**Expected result.** The Powers panel lists the tool as installed. Kiro starts the server from `installed/<name>/mcp.json` and the tools are callable, with no manual step and no extra field.

**Result:** date: 2026-11-25 / Kiro version: IDE 1.4.215, CLI 3.3.0 / pass in Kiro CLI, Powers panel of the window not checked / notes: no extra field and no version change. `kiro-cli chat` listed the Power installed by file writes, activated it and called its tool; an approval raised by the call was answered in the Studio. `kiro-cli powers install <compiled folder>` also installed a Power that could be called.

---

## T2. Does Kiro re-copy the Power, rewrite mcp.json, or substitute `${NAME}`?

**Question.** Does Kiro re-copy `source.path` into `installed/<name>/` at start or on "Check for updates"? Does the re-copy change `mcp.json` or write secret values? Does Kiro replace `${NAME}` from the process environment in a Power's `mcp.json`?

**Steps.**

1. Install the tool in Kiro Power mode as in T1. Make sure the Power's `mcp.json` in the source folder uses `${NAME}` placeholders for secrets and holds no value.
2. Save a copy of `~/.kiro/powers/installed/<name>/mcp.json` and note the modification time of the folder and of each file.
3. Start Kiro, wait a minute, then compare the files and times with step 2.
4. In the Powers panel, press "Check for updates" (or the equivalent). Compare again. Look at whether files were re-copied and whether `mcp.json` changed. Look at whether any `env` or header value is now a clear value instead of `${NAME}`. Do not copy any such value anywhere.
5. Set the environment variable named by the placeholder in the shell that starts Kiro (for example `NAME=test-value`, with a dummy value, never a real secret), then start Kiro from that shell.
6. Check whether the server receives the value: for a test tool, make it report whether the variable is set (not its content). Check that `mcp.json` still holds `${NAME}`.
7. Repeat step 6 with the variable unset, and note the error or behavior.

**Expected result.** Kiro does not re-copy over a Power installed by files, or the re-copy leaves `mcp.json` unchanged and writes no secret value. Kiro replaces `${NAME}` from the process environment when it starts the server, and the file keeps the placeholder. If Kiro does not substitute placeholders, Power mode is not usable and this must be reported before any release.

**Result:** date: 2026-11-25 / Kiro version: IDE 1.4.215, CLI 3.3.0 / partial, substitution passes / notes: re-copy and "Check for updates" not checked. `installed/<name>/mcp.json` held `${DAEMONIZE_SECRET_PASSWORD}` and no value. With the variable set in the shell that started Kiro CLI (a test value), the sign-in tool succeeded; with it unset, the call returned `missing_secret`. An earlier call meant to be without the variable ran with another value of it, set in the environment of the machine, and ended in `result_zone_not_found`, as a wrong password does.

---

## T3. Does a running Kiro notice the files, and does it undo them on exit?

**Question.** Does a running Kiro notice the files without a restart? Does it rewrite `installed.json` or `user-added.json` on exit and undo the install?

**Steps.**

1. Start Kiro and open the Powers panel. Note that the tool is not installed.
2. Without closing Kiro, run the Power install from Studio (as in T1).
3. Wait a minute. Check the Powers panel without restarting. Note whether the tool appears, or whether you need to reload the window.
4. Copy `installed.json` and `user-added.json` from `~/.kiro/powers/`. Quit Kiro normally.
5. Compare both files with the copies. Check that the entry for the tool is still there and that fields we wrote are unchanged.
6. Start Kiro again and check the Powers panel.

**Expected result.** Either Kiro notices the files, or the "reload Kiro" message shown by Studio is enough. On exit Kiro keeps the entry for the tool in both files.

**Result:** date: ______ / Kiro version: ______ / pass or fail: ______ / notes (seen without restart yes or no, entry kept on exit yes or no): ______

---

## T4. Does Kiro accept `description` and `source` as written, and keep unknown fields?

**Question.** Does Kiro accept `description` and `source` exactly as written, and keep the unknown fields that were preserved?

**Steps.**

1. Before the install, add a harmless unknown field (for example `"x-test": true`) to another entry in `installed.json`, and keep a copy of the file.
2. Run the Power install from Studio.
3. Open `installed.json` and `user-added.json`. Check the new entry: `description` and `source` hold the values Studio writes, and the `x-test` field of the other entry is still there.
4. Start Kiro, use the Powers panel for a minute (open the tool, press "Check for updates"), then quit Kiro.
5. Open both files again. Check that `description`, `source` and `x-test` are unchanged, and that Kiro did not drop or reformat the entry.
6. In the Powers panel, check that the description and source shown for the tool are correct.

**Expected result.** Kiro shows the tool with the description and source as written, and it keeps unknown fields in the entries.

**Result:** date: ______ / Kiro version: ______ / pass or fail: ______ / notes (fields changed or dropped): ______

---

## T5. On Windows, does renaming `installed/<name>/` fail while Kiro is open?

**Question.** On Windows, does renaming `installed/<name>/` fail while Kiro is open, and is the message enough?

**Steps.**

1. On Windows, install the tool in Kiro Power mode and start Kiro, so the server of the tool is running.
2. In Studio, remove the Power (Connect view, remove button) while Kiro stays open.
3. Read the message Studio shows. Check whether the removal worked or failed.
4. If it failed, check in `~/.kiro/powers/` that `installed.json`, `user-added.json` and `installed/<name>/` are all unchanged (nothing half removed), and that no leftover renamed folder is next to `installed/<name>/`.
5. Quit Kiro and remove again. Check that it works.

**Expected result.** If the rename fails while Kiro holds the folder, Studio shows a clear message (close Kiro and try again), nothing is changed, and the removal works once Kiro is closed. If the rename works, everything is removed and Kiro does not show a broken entry after a reload.

**Result:** date: 2026-11-25 / Kiro version: IDE 1.4.215, CLI 3.3.0 / pass for the refusal / notes: with the Kiro window open, "Remove" in the Studio failed with "Close Kiro and try again" and the files were unchanged. Removal after closing Kiro was not checked. `kiro-cli powers uninstall` failed once with EBUSY or EPERM and succeeded on the next try; it left the entry in `registries/user-added.json`.

---

## T6. Is the allow-list copy enough, or does Kiro need `mcp-server.js`?

**Question.** Is the allow-list copy enough for Kiro, or does Kiro need `mcp-server.js` inside `installed/<name>/`?

**Steps.**

1. Install the tool in Kiro Power mode as in T1.
2. Open `~/.kiro/powers/installed/<name>/` and list its files. Note whether `mcp-server.js` is there.
3. Open `mcp.json` in that folder and read the `command` and `args`. Check whether they point to a file inside `installed/<name>/` or to the Compiled_Folder (the folder Studio compiled to).
4. Start Kiro and check that the server starts and the tool works (as in T1).
5. If it fails, read the error in Kiro's MCP log. Copy `mcp-server.js` (and what it needs) into `installed/<name>/`, restart Kiro, and note whether that fixes it.

**Expected result.** The server starts and works with the files Studio copies (the allow-list). If not, the notes say which extra file Kiro needs, so the allow-list can be changed.

**Result:** date: 2026-11-25 / Kiro version: IDE 1.4.215, CLI 3.3.0 / pass / notes: no extra file needed. `installed/<name>/` held the allow-listed files only; `mcp.json` points to `mcp-server.js` in the compiled folder.

---

## T7. After the G-R16 change, does the first step succeed on app.bitly.com and one more site?

**Question.** After the G-R16 change (the generated server no longer waits for the page load event), does the first step succeed on app.bitly.com and on one more site whose first step needs a complete page?

**Steps.**

1. Check that the G-R16 change is in your build (task 8.2 and commit CG-8). If the group was dropped, write "not applicable" in the Result and stop.
2. Compile the app.bitly.com workflow in Studio and install it (Power or Direct).
3. In Kiro, call the tool and watch the first step. Check that it succeeds and that the page is ready (no missing element, no timeout).
4. Pick one more site whose first step needs a complete page (for example a page that builds its form with scripts after loading). Record or use a workflow on it, compile, install, and call the tool.
5. Check the first step again on that site. If it fails with a missing element or a timeout, note which step and which message.

**Expected result.** The first step succeeds on both sites. If it fails on the second site, the notes say whether a wait before the first step is needed.

**Result:** date: ______ / Kiro version: ______ / pass or fail: ______ / notes (sites tried, step that failed, message): ______
