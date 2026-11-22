import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkTargets, confineKiro, confinePowersFolder, confineRecordRoot, pathExists, sameFold } from '../../src/studio/kiro-confine.js';
import { POWER_KIRO_OUTSIDE, POWER_TARGET_LINK } from '../../src/studio/messages/compile.js';
import { realDeepest } from '../../src/studio/power-fs.js';

let root: string;
let outside: string;
let linksWork = true;

/** A directory link. On Windows a junction needs no privilege; elsewhere a plain symlink. */
async function dirLink(target: string, path: string): Promise<boolean> {
  try {
    await symlink(target, path, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch {
    return false;
  }
}

beforeEach(async () => {
  root = await realDeepest(await mkdtemp(join(tmpdir(), 'power-confine-')));
  outside = await realDeepest(await mkdtemp(join(tmpdir(), 'power-confine-out-')));
  await mkdir(join(root, '.kiro', 'real'), { recursive: true });
  linksWork = true;
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

const refused = (promise: Promise<unknown>, message: string) => expect(promise).rejects.toMatchObject({ status: 409, message });

describe('kiro-confine', () => {
  it('sameFold and pathExists', async () => {
    expect(sameFold('a', 'a')).toBe(true);
    expect(sameFold('a', 'b')).toBe(false);
    expect(await pathExists(root)).toBe(true);
    expect(await pathExists(join(root, 'nope'))).toBe(false);
  });

  it('confineKiro returns the plain path when absent and the real path when present', async () => {
    expect(await confineKiro(root, join(outside, '.kiro'))).toBe(join(root, '.kiro'));
    expect(await confineKiro(root, join(root, '.kiro'))).toBe(join(root, '.kiro'));
  });

  it('confineKiro refuses a .kiro that is a link to a folder outside', async () => {
    const base = join(root, 'ws');
    await mkdir(base);
    if (!(await dirLink(outside, join(base, '.kiro')))) return; // links not permitted here
    await refused(confineKiro(base, join(base, '.kiro')), POWER_KIRO_OUTSIDE);
  });

  it('confineKiro refuses a .kiro that is a file', async () => {
    const base = join(root, 'ws');
    await mkdir(base);
    await writeFile(join(base, '.kiro'), 'x');
    await refused(confineKiro(base, join(base, '.kiro')), POWER_KIRO_OUTSIDE);
  });

  it('confineRecordRoot refuses a relative path, a wrong name and a global record outside the home', async () => {
    await refused(confineRecordRoot({ scope: 'project', kiroPath: 'relative/.kiro' }, root), POWER_KIRO_OUTSIDE);
    await refused(confineRecordRoot({ scope: 'project', kiroPath: join(root, 'other') }, root), POWER_KIRO_OUTSIDE);
    await refused(confineRecordRoot({ scope: 'global', kiroPath: join(outside, '.kiro') }, root), POWER_KIRO_OUTSIDE);
    expect(await confineRecordRoot({ scope: 'global', kiroPath: join(root, '.kiro') }, root)).toBe(join(root, '.kiro'));
  });

  it('checkTargets refuses a real path outside with POWER_KIRO_OUTSIDE', async () => {
    const realKiro = join(root, '.kiro');
    await refused(checkTargets(realKiro, [join(outside, 'f.json')]), POWER_KIRO_OUTSIDE);
    await refused(checkTargets(realKiro, [join(outside, 'f.json')], { walkParents: true }), POWER_KIRO_OUTSIDE);
  });

  it('checkTargets with walkParents refuses a link at any level with POWER_TARGET_LINK', async () => {
    const realKiro = join(root, '.kiro');
    if (!(await dirLink(join(realKiro, 'real'), join(realKiro, 'a')))) return;
    await refused(checkTargets(realKiro, [join(realKiro, 'a', 'x.json')], { walkParents: true }), POWER_TARGET_LINK);
    // without the walk, only the listed link folders are looked at
    await expect(checkTargets(realKiro, [join(realKiro, 'a', 'x.json')])).resolves.toBeUndefined();
  });

  it('checkTargets refuses a link folder named in linkDirs', async () => {
    const realKiro = join(root, '.kiro');
    if (!(await dirLink(join(realKiro, 'real'), join(realKiro, 'installed')))) return;
    await refused(checkTargets(realKiro, [], { linkDirs: [join(realKiro, 'installed')] }), POWER_TARGET_LINK);
  });

  it('checkTargets accepts a plain target and a missing one', async () => {
    const realKiro = join(root, '.kiro');
    await writeFile(join(realKiro, 'real', 'f.json'), '{}');
    await expect(checkTargets(realKiro, [join(realKiro, 'real', 'f.json'), join(realKiro, 'real', 'new.json')], { walkParents: true })).resolves.toBeUndefined();
  });

  it('checkTargets refuses a file symlink when the platform allows creating one', async () => {
    const realKiro = join(root, '.kiro');
    await writeFile(join(realKiro, 'real', 'f.json'), '{}');
    try {
      await symlink(join(realKiro, 'real', 'f.json'), join(realKiro, 'real', 'l.json'), 'file');
    } catch {
      linksWork = false; // creating a file symlink needs a privilege on Windows
    }
    if (!linksWork) return;
    await refused(checkTargets(realKiro, [join(realKiro, 'real', 'l.json')]), POWER_TARGET_LINK);
  });

  it('confinePowersFolder returns the plain path when absent and the real path when present', async () => {
    const realKiro = join(root, '.kiro');
    expect(await confinePowersFolder(realKiro)).toBe(join(realKiro, 'powers'));
    await mkdir(join(realKiro, 'powers'));
    expect(await confinePowersFolder(realKiro)).toBe(join(realKiro, 'powers'));
  });

  it('confinePowersFolder refuses the powers folder as a link', async () => {
    const realKiro = join(root, '.kiro');
    if (!(await dirLink(join(realKiro, 'real'), join(realKiro, 'powers')))) return;
    await refused(confinePowersFolder(realKiro), POWER_TARGET_LINK);
  });

  it('confinePowersFolder refuses a powers entry that is a file', async () => {
    const realKiro = join(root, '.kiro');
    await writeFile(join(realKiro, 'powers'), 'x');
    await refused(confinePowersFolder(realKiro), POWER_KIRO_OUTSIDE);
  });
});
