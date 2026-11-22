import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppData } from '../../src/studio/contracts.js';
import { AUTO_ADD_FILE, createAutoAddStore } from '../../src/studio/auto-add-store.js';
import { removeDir } from '../helpers/cleanup.js';

/** Files in the format written before the Power mode change. */
const OLD_GLOBAL = JSON.stringify({ v: 1, enabled: true, scope: 'global' }, null, 2) + '\n';
const OLD_PROJECT = JSON.stringify({ v: 1, enabled: true, scope: 'project', workspacePath: 'D:\\ws' }, null, 2) + '\n';

describe('auto-add store, mode compatibility', () => {
  let dir: string;
  let file: string;
  const store = () =>
    createAutoAddStore({
      appData: { dir, ensure: async () => ({ ok: true, dir }), check: async () => ({ ok: true, dir }) } as AppData,
    });
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'auto-add-mode-'));
    file = join(dir, AUTO_ADD_FILE);
  });
  afterEach(async () => {
    await removeDir(dir);
  });

  it.each([
    ['global', OLD_GLOBAL, { enabled: true, scope: 'global' }],
    ['project', OLD_PROJECT, { enabled: true, scope: 'project', workspacePath: 'D:\\ws' }],
  ])('reads an old %s file with no mode and writes nothing', async (_n, text, expected) => {
    await writeFile(file, text);
    const before = await stat(file);
    const setting = await store().read();
    expect(setting).toEqual(expected);
    expect('mode' in setting!).toBe(false);
    const after = await stat(file);
    expect(after.mtimeMs).toBe(before.mtimeMs);
    expect(await readFile(file, 'utf-8')).toBe(text);
  });

  it('round-trips mode power as a v2 file', async () => {
    const s = store();
    await s.write({ enabled: true, scope: 'global', mode: 'power' });
    expect(JSON.parse(await readFile(file, 'utf-8'))).toEqual({ v: 2, enabled: true, scope: 'global', mode: 'power' });
    expect(await s.read()).toEqual({ enabled: true, scope: 'global', mode: 'power' });
  });

  it('writes a setting without mode as v1, as before', async () => {
    await store().write({ enabled: true, scope: 'global' });
    expect(JSON.parse(await readFile(file, 'utf-8'))).toEqual({ v: 1, enabled: true, scope: 'global' });
  });

  it('reads a v2 file', async () => {
    await writeFile(file, JSON.stringify({ v: 2, enabled: true, scope: 'project', workspacePath: 'D:\\ws', mode: 'power' }));
    expect(await store().read()).toEqual({ enabled: true, scope: 'project', workspacePath: 'D:\\ws', mode: 'power' });
  });

  it.each([['"banana"'], ['7'], ['null'], ['"mcp"'], ['"POWER"']])('reads a malformed mode %s as mcp (absent)', async (m) => {
    await writeFile(file, `{"v":2,"enabled":true,"scope":"global","mode":${m}}`);
    expect(await store().read()).toEqual({ enabled: true, scope: 'global' });
  });

  it('ignores a mode in a v1 file', async () => {
    await writeFile(file, '{"v":1,"enabled":true,"scope":"global","mode":"power"}');
    expect(await store().read()).toEqual({ enabled: true, scope: 'global' });
  });
});
