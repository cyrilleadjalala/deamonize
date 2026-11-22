/** Plain-language texts of the Power routes. No value, key, stack trace or path outside the shown `.kiro` folder. */
export {
  POWER_CONFIRM_INVALID,
  POWER_FIELD_REQUIRED,
  POWER_KIRO_OUTSIDE,
  POWER_NOT_COMPILED,
  POWER_PATH_INVALID,
  POWER_PATH_NOT_ALLOWED,
  POWER_PATH_NOT_FOLDER,
  POWER_SETTINGS_UNREADABLE,
  POWER_TARGET_LINK,
  POWER_WRITE_FAILED,
} from './compile.js';

export const POWER_SCOPE_INVALID = 'Choose either all your projects or only this project.';
export const POWER_UNEXPECTED_FIELD = 'Unexpected field.';
export const POWER_SETTINGS_TOO_LARGE = 'The file settings/mcp.json is too large to be changed safely, so nothing was written.';
export const POWER_SETTINGS_NOT_JSON = 'The file settings/mcp.json is not valid settings text, so nothing was changed. Fix or remove that file first.';
export const POWER_SETTINGS_NOT_OBJECT = 'The file settings/mcp.json does not hold a settings object, so nothing was changed. Fix or remove that file first.';
export const POWER_SETTINGS_SERVERS_NOT_OBJECT = 'The list of servers in settings/mcp.json is not in the expected form, so nothing was changed. Fix that file first.';
export const POWER_NOTHING_TO_REMOVE = 'This tool was not added to Kiro from here, so there is nothing to remove.';
export const POWER_REMOVE_FAILED = 'The tool could not be removed. Your Kiro files were left as they were.';
export const POWER_AUTO_ADD_FAILED = 'The tool could not be added to Kiro automatically. Your Kiro files were left as they were.';
export const POWER_AUTO_ADD_NOT_SAVED = 'Your choice to add the tool automatically could not be remembered, so the option stays off.';
export const POWER_APPROVAL_INVALID = 'Choose on or off for "Ask before changes". Nothing was changed.';
export const POWER_APPROVAL_NO_INSTALL = 'This tool was not added to Kiro from here, so there is no "Ask before changes" setting to change.';
export const POWER_APPROVAL_FAILED = 'The "Ask before changes" setting could not be changed. Your Kiro files were left as they were.';

// ---- Power mode ---------------------------------------------------------------
export const POWER_MODE_INVALID = 'Choose how to add the tool to Kiro: as a Kiro Power or directly in the Kiro settings. Nothing was changed.';
export const POWER_MODE_NEEDS_GLOBAL = 'A Kiro Power is added for all your projects. Choose all your projects, or add the tool directly in the Kiro settings. Nothing was changed.';
export const powerFileNotText = (path: string): string => `The file ${path} is not valid settings text, so nothing was changed. Fix or remove that file first.`;
export const powerFileWrongShape = (path: string): string => `The file ${path} is not in the expected form: its top level is not an object, or its list of Powers is not a list. Nothing was changed. Fix that file first.`;
export const powerFileTooLarge = (path: string): string => `The file ${path} is larger than 2 MiB, so it is too large to be changed safely. Nothing was changed.`;
export const POWER_NAME_TAKEN = 'Another Power with this name is already installed from a different source, so nothing was changed. Remove that Power in Kiro first.';
export const POWER_FOREIGN_NEEDS_CONFIRM = 'A Power with this name that Daemonize did not add already exists. Review the plan and confirm that it may be replaced. Nothing was changed.';
export const POWER_PLAIN_SECRET = (name: string): string => `The setting ${name} would hold a plain value instead of a placeholder, so nothing was written.`;
export const POWER_CHANGED_WHILE_WRITING = 'Your Kiro files changed while the tool was being added, so nothing was written. Try again.';
export const POWER_COPY_TOO_LARGE = 'The files of this tool are too large to copy into Kiro, so nothing was written.';
export const POWER_REMOVE_FAILED_POWER = 'The Power could not be removed. Your Kiro files were left as they were. Close Kiro and try again.';
export const POWER_AUTO_ADD_MODE_CONFLICT = 'The tool was not updated in Kiro automatically, because that would change how it was added. Add it again from here to switch.';
export const POWER_NAME_INVALID = 'The name of this tool cannot be used as a Power name. Use lowercase letters, digits and hyphens, starting with a letter or a digit, at most 64 characters. Nothing was changed.';

// One text per notice of the plan.
export const POWER_NOTICE_KIRO_MISSING = 'The Kiro folder was not found, so it will be created.';
export const POWER_NOTICE_POWERS_FOLDER_CREATED = 'The folder powers in your Kiro folder does not exist yet, so it will be created.';
export const POWER_NOTICE_REPLACES_FOREIGN = 'A Power with this name that Daemonize did not add exists and will be replaced.';
export const POWER_NOTICE_REMOVES_DIRECT = 'The tool was added directly in the Kiro settings. That entry in settings/mcp.json will be removed, so the tool is not offered twice.';
export const POWER_NOTICE_REMOVES_POWER = 'The tool was added as a Kiro Power. That Power will be removed, so the tool is not offered twice.';
export const POWER_NOTICE_PROJECT_COPY_REMAINS = 'This tool is also added for this project only. That copy stays as it is.';
export const POWER_NOTICE_ADOPTS_EXISTING = 'A Power with this name that Daemonize added earlier exists and will be updated.';
