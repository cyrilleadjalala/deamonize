/** Smoke test of the Power mode engine (studio-kiro-power-install, G-D part 1). The full tests come with part 2. */
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ActiveApplication, AppData } from '../../src/studio/contracts.js';
import { createInstallRecords } from '../../src/studio/install-records.js';
import { buildServerEntry } from '../../src/studio/mcp-snippet.js';
import { PowerModeEngine, type PowerSource } from '../../src/studio/power-mode.js';
import { createCompiledFolder, createPowerHome, failingFsOps, snapshotTree, type CompiledFolder, type PowerHome } from '../helpers/power-fixture.js';
import { removeDir } from '../helpers/cleanup.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

async function setup(options: Parameters<typeof createPowerHome>[0] = {}, fsOps?: ReturnType<typeof failingFsOps>['fsOps']) {
  const home: PowerHome = await createPowerHome(options);
  const folder: CompiledFolder = await createCompiledFolder();
  const appDir = await mkdtemp(join(tmpdir(), 'power-eng-app-'));
  await mkdir(appDir, { recursive: true });
  cleanups.push(home.cleanup, folder.cleanup, () => removeDir(appDir));
  const appData: AppData = {
    dir: appDir,
    ensure: async () => ({ ok: true, dir: appDir }),
    check: async () => ({ ok: true, dir: appDir }),
  };
  const records = createInstallRecords({ appData });
  const engine = new PowerModeEngine({
    home: home.home,
    records,
    ...(fsOps === undefined ? {} : { fsOps }),
    removeDirect: async () => [],
  });
  const app: ActiveApplication = { slug: folder.slug, outDir: folder.dir, legacy: false };
  const source: PowerSource = {
    slug: folder.slug,
    outDir: folder.dir,
    entry: buildServerEntry({ env: { DAEMONIZE_SECRET_PASSWORD: '' } }, resolve(folder.dir, 'mcp-server.js'), {}),
    required: ['PASSWORD'],
    missing: ['PASSWORD'],
  };
  const opts = { allowForeign: false as const, interactive: true };
  return { home, folder, records, engine, app, source, opts };
}

describe('PowerModeEngine smoke', () => {
  it('installs, reports alreadyInstalled, and remove restores the files', async () => {
    const other = { name: 'other', description: 'x', source: { type: 'local', path: '/o' }, xKeep: 1 };
    const t = await setup({
      userAdded: { powers: [other] },
      installed: { version: '1.0.0', installedPowers: [{ name: 'other', registryId: 'user-added' }], dismissedAutoInstalls: [] },
      installedNames: ['other'],
    });
    const before = await snapshotTree(t.home.kiro);

    const plan = await t.engine.plan(t.app, t.source, t.opts);
    const preview = t.engine.preview(plan);
    expect(preview.files.map((f) => f.path)).toEqual([...preview.files.map((f) => f.path)].sort());
    expect(preview.files.map((f) => f.outcome)).toContain('merge');
    expect(await snapshotTree(t.home.kiro)).toEqual(before); // preview wrote nothing

    const result = await t.engine.perform(plan, t.app, { ask: false, chosen: false });
    expect(result.changed).toBe(true);
    const registry = JSON.parse(await readFile(t.home.userAdded, 'utf-8')) as { powers: Array<{ name: string }> };
    expect(registry.powers.map((p) => p.name)).toEqual(['other', t.folder.slug]);
    const mcp = await readFile(join(t.home.installedDir, t.folder.slug, 'mcp.json'), 'utf-8');
    expect(mcp).not.toContain(Object.values(t.folder.env)[0] as string);

    const again = await t.engine.plan(t.app, t.source, t.opts);
    expect(again.alreadyInstalled).toBe(true);
    expect(t.engine.preview(again).files).toEqual([]);
    expect((await t.engine.perform(again, t.app, { ask: false, chosen: false })).changed).toBe(false);

    const record = (await t.records.list())[0]!;
    const removed = await t.engine.remove(record);
    expect(removed.restored.length).toBe(2);
    expect(await snapshotTree(t.home.kiro)).toEqual(before);
    expect(await t.records.list()).toEqual([]);
  });

  it('leaves files and records unchanged after an injected write failure', async () => {
    const failing = failingFsOps(3);
    const t = await setup({ userAdded: { powers: [] }, installed: { version: '1.0.0', installedPowers: [] } }, failing.fsOps);
    const before = await snapshotTree(t.home.kiro);
    const plan = await t.engine.plan(t.app, t.source, t.opts);
    await expect(t.engine.perform(plan, t.app, { ask: false, chosen: false })).rejects.toMatchObject({ status: 500 });
    expect(await snapshotTree(t.home.kiro)).toEqual(before);
    expect(await t.records.list()).toEqual([]);
  });
});
