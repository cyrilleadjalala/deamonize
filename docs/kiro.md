# Daemonize in Kiro

Back to the [README](../README.md).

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
