# Troubleshooting

Back to the [README](../README.md).

| Problem | What to do |
| --- | --- |
| `daemonize` is not recognized | Run `npm link` in the repository, then open a new terminal. In Kiro, restart it, or set `daemonize.cliPath` |
| PowerShell says that running scripts is disabled | Write `npm.cmd`, `npx.cmd` and `daemonize.cmd` instead, or use the Command Prompt |
| The browser does not start | `npx playwright install chromium`, or set `DAEMONIZE_CHROMIUM_PATH` |
| The extension says Daemonize is not installed | Install the program ([step 1](../README.md#install)) or press **Install Daemonize** (git is needed), then run **Daemonize: Restart Daemonize** from the command palette |
| A call fails to sign in although the password is saved | A `DAEMONIZE_SECRET_<NAME>` variable of your system wins over the saved value. Remove it, then restart Kiro |
| `missing_secret` | Save the value in **Credentials** |
| "Daemonize could not ask you" | Open the Daemonize sidebar in Kiro (or the Studio), then ask again |
| The tool does not appear in Kiro | Reload the window, or the tool servers panel |
| `Ctrl+]` does nothing while recording a terminal program | Use the key at that position on a US keyboard (`Ctrl+$` on a French one) |
| A terminal tool fails with `pattern_timeout` and shows "Cannot find module" or "No such file" | Compile again from the folder where you recorded, or record with full paths |
| `drifted: true` | The last screen differs from the recorded one: other data, or a changed page. Check the result |
| Credentials are unavailable | Your data folder is inside a git repository or the project: set `DAEMONIZE_DATA_DIR` outside it |
