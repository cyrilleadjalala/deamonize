/**
 * Where a terminal program is, for node-pty on Windows: it looks in PATH for a file of exactly the given name, so
 * `node` or `sqlite3` is not found although a shell would run `node.exe`. Standalone: copied into the output folder.
 */
import { statSync } from 'node:fs';
import { win32 } from 'node:path';

/** The extensions Windows can start, in the order a shell tries them. */
const EXTENSIONS = ['.com', '.exe', '.bat', '.cmd'];

export interface ProgramLookup {
  /** The folder a relative path is read from (default: the one of this process). */
  cwd?: string;
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  isFile?: (path: string) => boolean;
}

const isRegularFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/**
 * The program as it can be started. It is returned unchanged outside Windows, when it has one of the extensions, and
 * when nothing is found (starting it then reports that). A bare name is looked up in PATH only, never in the current
 * folder, so a file lying there is not run in place of the program.
 */
export function programPath(command: string, lookup: ProgramLookup = {}): string {
  if ((lookup.platform ?? process.platform) !== 'win32') return command;
  const lower = command.toLowerCase();
  if (EXTENSIONS.some((extension) => lower.endsWith(extension))) return command;
  const env = lookup.env ?? process.env;
  const isFile = lookup.isFile ?? isRegularFile;
  const isPath = /[\\/]/.test(command);
  const folders = isPath
    ? [lookup.cwd ?? process.cwd()]
    : (env.PATH ?? env.Path ?? '').split(';').map((folder) => folder.replace(/^"|"$/g, '')).filter((folder) => folder !== '');
  for (const folder of folders) {
    const base = isPath ? win32.resolve(folder, command) : win32.join(folder, command);
    const found = EXTENSIONS.map((extension) => base + extension).find((candidate) => isFile(candidate));
    if (found !== undefined) return found;
  }
  return command;
}

/** A command line (the program and its arguments) with its program resolved. */
export function withProgramPath(commandLine: string[], lookup: ProgramLookup = {}): string[] {
  const [command, ...args] = commandLine;
  return command === undefined ? commandLine : [programPath(command, lookup), ...args];
}
