import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AppData } from '../../src/studio/contracts.js';
import { INSTALLS_FILE, createInstallRecords, type InstallRecord } from '../../src/studio/install-records.js';
import { removeDir } from '../helpers/cleanup.js';

const SHA = 'a'.repeat(64);

/** A file in the format written before the Power mode change (no mode, no power). */
const OLD_FILE =
  JSON.stringify(
    {
      v: 1,
      installs: [
        {
          slug: 'sample-app',
          scope: 'global',
          kiroPath: 'C:\\Users\\x\\.kiro',
          written: ['C:\\Users\\x\\.kiro\\settings\\mcp.json'],
          skillDir: 'C:\\Users\\x\\.kiro\\skills\\sample-app',
          configSha256: SHA,
          backup: false,
          installedAt: '2024-01-01T00:00:00.000Z',
        },
      ],
    },
    null,
    2
  ) + '\n';

const powerPart = () => ({
  compiledPath: resolve('compiled', 'sample-app'),
  registrySha256: SHA,
  installedSha256: SHA,
  registryCreated: true,
  installedCreated: false,
  registryBackup: false,
  installedBackup: true,
});

const base = {
  slug: 'sample-app',
  scope: 'global',
  kiroPath: 'k',
  written: [],
  skillDir: 's',
  configSha256: SHA,
  backup: false,
  installedAt: '2024-01-01T00:00:00.000Z',
};

describe('install records, mode compatibility', () => {
  let dir: string;
  let file: string;
  const appData = (): AppData => ({
    dir,
    ensure: async () => ({ ok: true, dir }),
    check: async () => ({ ok: true, dir }),
  });
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'records-mode-'));
    file = join(dir, INSTALLS_FILE);
  });
  afterEach(async () => {
    await removeDir(dir);
  });

  const withFile = async (installs: unknown[], v: unknown = 1) => writeFile(file, JSON.stringify({ v, installs }));

  it('reads an old file with the same layout, mode absent, and writes nothing', async () => {
    await writeFile(file, OLD_FILE);
    const before = await stat(file);
    const bytes = await readFile(file);
    const list = await createInstallRecords({ appData: appData() }).list();
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual(JSON.parse(OLD_FILE).installs[0]);
    expect(list[0]!.mode).toBeUndefined();
    expect(list[0]!.power).toBeUndefined();
    const after = await stat(file);
    expect(after.mtimeMs).toBe(before.mtimeMs);
    expect((await readFile(file)).equals(bytes)).toBe(true);
  });

  it('round-trips a power record', async () => {
    const store = createInstallRecords({ appData: appData() });
    const rec: InstallRecord = { ...(base as InstallRecord), mode: 'power', power: powerPart() };
    await store.put(rec);
    expect(await store.list()).toEqual([rec]);
  });

  it('keeps an old record unchanged when another record is added', async () => {
    await writeFile(file, OLD_FILE);
    const store = createInstallRecords({ appData: appData() });
    await store.put({ ...(base as InstallRecord), slug: 'other', mode: 'power', power: powerPart() });
    const list = await store.list();
    expect(list[0]).toEqual(JSON.parse(OLD_FILE).installs[0]);
    expect(list[1]!.mode).toBe('power');
  });

  it.each([
    ['a bad hash', { mode: 'power', power: { ...powerPart(), registrySha256: 'xyz' } }],
    ['an uppercase hash', { mode: 'power', power: { ...powerPart(), installedSha256: 'A'.repeat(64) } }],
    ['a relative compiledPath', { mode: 'power', power: { ...powerPart(), compiledPath: 'rel/path' } }],
    ['a power part without mode', { power: powerPart() }],
    ['a power part with mode mcp', { mode: 'mcp', power: powerPart() }],
    ['an unknown mode', { mode: 'other' }],
    ['a non-boolean flag', { mode: 'power', power: { ...powerPart(), registryCreated: 'yes' } }],
  ])('rejects %s', async (_name, extra) => {
    await withFile([{ ...base, ...extra }]);
    await expect(createInstallRecords({ appData: appData() }).list()).rejects.toThrow(/invalid/);
  });
});
