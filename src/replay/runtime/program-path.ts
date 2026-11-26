/**
 * Where a terminal program and its files are. node-pty on Windows looks in PATH for a file of exactly the given name,
 * so `node` or `sqlite3` is not found although a shell would run `node.exe`. And the generated server runs in its output
 * folder, where a script named relatively is not. Standalone: copied into the output folder.
 */
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, resolve, win32 } from 'node:path';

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

/** Written by `compile` next to this file: the folders where the files named by the command were. Never in an image. */
export const PROJECT_FOLDERS_FILE = 'project-folders.json';

/** The folders of that file; none when it is absent or cannot be read. */
export function recordedFolders(file: URL = new URL(`./${PROJECT_FOLDERS_FILE}`, import.meta.url)): string[] {
  try {
    const folders: unknown = JSON.parse(readFileSync(file, 'utf-8'));
    return Array.isArray(folders) ? folders.filter((folder): folder is string => typeof folder === 'string' && isAbsolute(folder)) : [];
  } catch {
    return [];
  }
}

/**
 * A command line whose files are also looked for in `folders`: a relative path that names no file here, and names one
 * there, is written in full. Options, full paths, a bare program name (looked up in PATH only) and a file that is here
 * are returned unchanged, so a command that already works runs as before.
 */
export function withProjectFiles(commandLine: string[], folders: readonly string[] = recordedFolders(), lookup: ProgramLookup = {}): string[] {
  if (folders.length === 0) return commandLine;
  const cwd = lookup.cwd ?? process.cwd();
  const isFile = lookup.isFile ?? isRegularFile;
  return commandLine.map((part, index) => {
    if (part === '' || part.startsWith('-') || isAbsolute(part)) return part;
    if (index === 0 && !/[\\/]/.test(part)) return part;
    if (isFile(resolve(cwd, part))) return part;
    const folder = folders.find((candidate) => isFile(resolve(candidate, part)));
    return folder === undefined ? part : resolve(folder, part);
  });
}

/** A command line (the program and its arguments) with its program resolved. */
export function withProgramPath(commandLine: string[], lookup: ProgramLookup = {}): string[] {
  const [command, ...args] = commandLine;
  return command === undefined ? commandLine : [programPath(command, lookup), ...args];
}
