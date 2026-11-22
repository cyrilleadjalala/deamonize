/**
 * Shared confinement of the Kiro installers: the `.kiro` folder stays inside its base, and every target
 * stays inside the real root, is not a link and is a regular file when it exists.
 */
import { lstat, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { PowerError, type InstallScope } from './contracts.js';
import { POWER_KIRO_OUTSIDE, POWER_SETTINGS_UNREADABLE, POWER_TARGET_LINK } from './messages/power.js';
import { inside, realDeepest } from './power-fs.js';

const foldCase = process.platform === 'win32' || process.platform === 'darwin';

/** Path equality that ignores case where the file system does. */
export const sameFold = (a: string, b: string): boolean => (foldCase ? a.toLowerCase() === b.toLowerCase() : a === b);

/** True when `path` exists (a link counts, even a broken one). */
export async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

/** `.kiro` must be a folder whose real path lies inside `base`. Returns its real path (or the plain path when absent). */
export async function confineKiro(base: string, kiroPath: string): Promise<string> {
  if (!(await pathExists(kiroPath))) return join(base, '.kiro');
  try {
    const real = await realpath(kiroPath);
    if (!(await stat(real)).isDirectory()) throw new Error('not a folder');
    if (!inside(real, base)) throw new Error('outside');
    return real;
  } catch {
    throw new PowerError(409, POWER_KIRO_OUTSIDE);
  }
}

/** Re-checks the `.kiro` folder that a record names (absolute, named `.kiro`, equal to the real home for scope global). */
export async function confineRecordRoot(record: { scope: InstallScope; kiroPath: string }, home: string): Promise<string> {
  const kiroPath = record.kiroPath;
  if (!isAbsolute(kiroPath) || basename(kiroPath) !== '.kiro') throw new PowerError(409, POWER_KIRO_OUTSIDE);
  const base = dirname(kiroPath);
  if (record.scope === 'global' && !sameFold(await realDeepest(base), await realDeepest(home))) {
    throw new PowerError(409, POWER_KIRO_OUTSIDE);
  }
  return confineKiro(await realDeepest(base), kiroPath);
}

export interface CheckOptions {
  /** Folders that must not be links (the skill folder, `installed/<name>`). */
  linkDirs?: string[];
  /** Walk every parent up to `realRoot` and refuse a link at any level (the Daemonize_Power behavior). */
  walkParents?: boolean;
}

/** Every target stays inside `realRoot`, is not a link and is a regular file when it exists. */
export async function checkTargets(realRoot: string, files: string[], options: CheckOptions = {}): Promise<void> {
  for (const dir of options.linkDirs ?? []) {
    const dirInfo = await lstat(dir).catch(() => undefined);
    if (dirInfo?.isSymbolicLink() === true) throw new PowerError(409, POWER_TARGET_LINK);
  }
  for (const file of files) {
    if (!inside(await realDeepest(dirname(file)), realRoot)) throw new PowerError(409, POWER_KIRO_OUTSIDE);
    if (options.walkParents === true) {
      let current = dirname(file);
      while (inside(current, realRoot) && !sameFold(current, realRoot)) {
        const dirInfo = await lstat(current).catch(() => undefined);
        if (dirInfo?.isSymbolicLink() === true) throw new PowerError(409, POWER_TARGET_LINK);
        current = dirname(current);
      }
    }
    const info = await lstat(file).catch(() => undefined);
    if (info?.isSymbolicLink() === true) throw new PowerError(409, POWER_TARGET_LINK);
    if (info !== undefined && !info.isFile()) throw new PowerError(409, POWER_SETTINGS_UNREADABLE);
  }
}

/** Power mode only: `<realKiro>/powers` is not a link and its real path lies inside `realKiro`. Returns that real path. */
export async function confinePowersFolder(realKiro: string): Promise<string> {
  const powers = join(realKiro, 'powers');
  const info = await lstat(powers).catch(() => undefined);
  if (info === undefined) return powers;
  if (info.isSymbolicLink()) throw new PowerError(409, POWER_TARGET_LINK);
  try {
    const real = await realpath(powers);
    if (!(await stat(real)).isDirectory()) throw new Error('not a folder');
    if (!inside(real, realKiro)) throw new Error('outside');
    return real;
  } catch {
    throw new PowerError(409, POWER_KIRO_OUTSIDE);
  }
}
