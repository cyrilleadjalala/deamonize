/**
 * Kiro Power mode through the Power_Installer (studio-kiro-power-install, task 10.5).
 * Temporary home only; a guard fails the test if anything reaches the real ~/.kiro.
 */
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PowerError, type AppData, type PowerInstaller, type PowerPreview } from '../../src/studio/contracts.js';
import { createPowerInstaller } from '../../src/studio/power-installer.js';
import {
  POWER_AUTO_ADD_MODE_CONFLICT,
  POWER_CONFIRM_INVALID,
  POWER_FOREIGN_NEEDS_CONFIRM,
  POWER_MODE_INVALID,
  POWER_MODE_NEEDS_GLOBAL,
  POWER_NAME_TAKEN,
  POWER_NOTHING_TO_REMOVE,
  POWER_NOTICE_REMOVES_POWER,
  POWER_NOTICE_REPLACES_FOREIGN,
} from '../../src/studio/messages/power.js';
import type { FsOps } from '../../src/studio/power-fs.js';
import {
  SERVER,
  createHarness,
  failingFsOps,
  failingRecords,
  fullInstall,
  guardedFsOps,
  installRealKiroGuard,
  snapshotTree,
  writeSettings,
  type FailingFsOps,
  type FailingRecords,
  type Harness,
  type RealKiroGuard,
} from '../helpers/power-fixture.js';

// ---- harness ----------------------------------------------------------------

interface World {
  h: Harness;
  installer: PowerInstaller;
  sw: { fsOps: FsOps; arm(failAt?: number): void; readonly calls: number; readonly log: string[] };
  rec: FailingRecords;
  kiro: string;
  powers: string;
  registry: string;
  installed: string;
  folder: string;
  compiled: string;
}

const worlds: Harness[] = [];
let guard: RealKiroGuard;
beforeEach(() => {
  guard = installRealKiroGuard();
});
afterEach(async () => {
  guard.uninstall();
  for (const h of worlds.splice(0)) await h.cleanup();
  guard.assertClean();
});

/** An fsOps whose failure step can be set after the preparation of a test (counting starts at `arm`). */
function switchable(): World['sw'] {
  let current: FailingFsOps = failingFsOps(undefined, { inner: guardedFsOps() });
  const fsOps: FsOps = {
    readFile: (...a) => current.fsOps.readFile(...a),
    readdir: (...a) => current.fsOps.readdir(...a),
    writeFile: (...a) => current.fsOps.writeFile(...a),
    rename: (...a) => current.fsOps.rename(...a),
    rm: (...a) => current.fsOps.rm(...a),
    mkdir: (...a) => current.fsOps.mkdir(...a),
    rmdir: (...a) => current.fsOps.rmdir(...a),
  };
  return {
    fsOps,
    arm: (failAt) => {
      current = failingFsOps(failAt, { inner: guardedFsOps() });
    },
    get calls() {
      return current.calls;
    },
    get log() {
      return current.log;
    },
  };
}

async function world(seed: { userAdded?: unknown; installed?: unknown; settings?: string } = {}): Promise<World> {
  const h = await createHarness();
  worlds.push(h);
  await writeFile(join(h.out, 'POWER.md'), `---\nname: ${SERVER}\n---\nUse the tools.\n`);
  const kiro = h.kiroGlobal;
  const powers = join(kiro, 'powers');
  const registry = join(powers, 'registries', 'user-added.json');
  const installed = join(powers, 'installed.json');
  const text = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v, null, 2) + '\n');
  if (seed.userAdded !== undefined) {
    await mkdir(join(powers, 'registries'), { recursive: true });
    await writeFile(registry, text(seed.userAdded));
  }
  if (seed.installed !== undefined) {
    await mkdir(powers, { recursive: true });
    await writeFile(installed, text(seed.installed));
  }
  if (seed.settings !== undefined) await writeSettings(kiro, seed.settings);
  const sw = switchable();
  const rec = failingRecords(h.records);
  const appData: AppData = {
    dir: h.appDir,
    ensure: async () => {
      await mkdir(h.appDir, { recursive: true });
      return { ok: true, dir: h.appDir };
    },
    check: async () => ({ ok: true, dir: h.appDir }),
  };
  const installer = createPowerInstaller({
    locate: async () => ({ slug: h.app.slug, outDir: h.app.outDir, legacy: false }),
    cwd: h.ws,
    home: h.home,
    appData,
    vault: h.vault,
    records: rec.records,
    autoAdd: h.autoAddStore,
    now: () => h.clock.t,
    fsOps: sw.fsOps,
  });
  return { h, installer, sw, rec, kiro, powers, registry, installed, folder: join(powers, 'installed', SERVER), compiled: resolve(h.out) };
}

const POWER = { scope: 'global', mode: 'power' } as const;
const DIRECT = { scope: 'global', mode: 'mcp' } as const;

async function powerInstall(w: World, extra: { autoAdd?: boolean } = {}): Promise<{ preview: PowerPreview; written: string[] }> {
  const preview = await w.installer.preview(POWER);
  const result = await w.installer.install({ confirmationId: preview.confirmationId, kiroPath: preview.kiroPath, ...POWER, ...extra });
  return { preview, written: result.written };
}
async function directInstall(w: World): Promise<PowerPreview> {
  const preview = await w.installer.preview(DIRECT);
  await w.installer.install({ confirmationId: preview.confirmationId, kiroPath: preview.kiroPath, ...DIRECT });
  return preview;
}

async function rejection(p: Promise<unknown>): Promise<PowerError> {
  const error = await p.then(() => undefined, (e: unknown) => e);
  expect(error).toBeInstanceOf(PowerError);
  return error as PowerError;
}
async function rejects(p: Promise<unknown>, status: number, message?: string): Promise<PowerError> {
  const error = await rejection(p);
  expect(error.status).toBe(status);
  if (message !== undefined) expect(error.message).toBe(message);
  return error;
}

const recordsJson = async (w: World): Promise<string> => JSON.stringify(await w.h.records.list());
const readJson = async (file: string): Promise<any> => JSON.parse(await readFile(file, 'utf-8'));
const exists = (p: string): Promise<boolean> => stat(p).then(() => true, () => false);
/** `path:hex` of the files below `dir` (no folders). */
const filesOnly = async (dir: string): Promise<string[]> => (await snapshotTree(dir)).filter((l) => !l.endsWith('/'));

async function mtimes(dir: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else out[p] = (await stat(p)).mtimeMs;
    }
  };
  await walk(dir);
  return out;
}

const OTHER = { name: 'other', description: 'x', source: { type: 'local', path: '/o' }, xKeep: 1 };
const EXISTING = {
  userAdded: { powers: [OTHER], xTop: true },
  installed: { version: '1.0.0', installedPowers: [{ name: 'other', registryId: 'user-added' }], dismissedAutoInstalls: [] },
};

// ---- preview ----------------------------------------------------------------

describe('Power mode preview (reqs 2.4, 3.4, 7.1-7.4)', () => {
  it('lists create for every file when nothing exists, sorted, and writes nothing', async () => {
    const w = await world();
    const before = await snapshotTree(w.h.base);
    const preview = await w.installer.preview(POWER);
    expect(await snapshotTree(w.h.base)).toEqual(before);
    expect(preview.mode).toBe('power');
    expect(preview.files.length).toBeGreaterThan(3);
    expect(preview.files.every((f) => f.outcome === 'create')).toBe(true);
    expect(preview.files.map((f) => f.path)).toEqual([...preview.files.map((f) => f.path)].sort());
    expect(preview.files.map((f) => f.path)).toContain('powers/registries/user-added.json');
    expect(preview.files.map((f) => f.path)).toContain(`powers/installed/${SERVER}/POWER.md`);
    expect(preview.backups?.every((b) => !b.willWrite)).toBe(true);
    expect(preview.backup).toBe(false);
    expect(preview.alreadyInstalled).toBe(false);
  });

  it('lists merge for existing Kiro files and the .bak line that will be written', async () => {
    const w = await world(EXISTING);
    const preview = await w.installer.preview(POWER);
    const outcome = (p: string) => preview.files.find((f) => f.path === p)?.outcome;
    expect(outcome('powers/installed.json')).toBe('merge');
    expect(outcome('powers/registries/user-added.json')).toBe('merge');
    expect(outcome(`powers/installed/${SERVER}/POWER.md`)).toBe('create');
    expect(preview.backups).toEqual([
      { path: 'powers/installed.json.bak', willWrite: true },
      { path: 'powers/registries/user-added.json.bak', willWrite: true },
    ]);
    expect(preview.backup).toBe(true);
  });

  it('says willWrite false when the .bak already exists', async () => {
    const w = await world(EXISTING);
    await writeFile(w.installed + '.bak', 'older');
    const preview = await w.installer.preview(POWER);
    expect(preview.backups?.find((b) => b.path === 'powers/installed.json.bak')?.willWrite).toBe(false);
    expect(preview.backups?.find((b) => b.path === 'powers/registries/user-added.json.bak')?.willWrite).toBe(true);
  });

  it('lists replace for a copy file whose bytes differ', async () => {
    const w = await world();
    await powerInstall(w);
    await writeFile(join(w.folder, 'POWER.md'), 'changed by hand');
    const preview = await w.installer.preview(POWER);
    expect(preview.files).toEqual([{ path: `powers/installed/${SERVER}/POWER.md`, outcome: 'replace' }]);
  });

  it('reports the already-installed plan: no files, no confirmation of changes', async () => {
    const w = await world(EXISTING);
    await powerInstall(w);
    const preview = await w.installer.preview(POWER);
    expect(preview.alreadyInstalled).toBe(true);
    expect(preview.files).toEqual([]);
    expect(preview.backup).toBe(false);
  });
});

// ---- install, collisions, foreign -------------------------------------------

describe('Power mode install (reqs 2.4-2.7, 3.4, 3.5)', () => {
  it('writes the .bak, the merged files and the copy, and stores a power record', async () => {
    const w = await world(EXISTING);
    const originalRegistry = await readFile(w.registry);
    const { written } = await powerInstall(w);
    expect(written).toContain(w.registry);
    expect(await readFile(w.registry + '.bak')).toEqual(originalRegistry);
    const reg = await readJson(w.registry);
    expect(reg.xTop).toBe(true);
    expect(reg.powers.map((p: any) => p.name)).toEqual(['other', SERVER]);
    expect(reg.powers[1].source).toEqual({ type: 'local', path: w.compiled });
    expect((await readJson(w.installed)).installedPowers.map((p: any) => p.name)).toEqual(['other', SERVER]);
    expect(await exists(join(w.folder, 'POWER.md'))).toBe(true);
    const mcp = await readJson(join(w.folder, 'mcp.json'));
    expect(mcp.mcpServers[SERVER].env.DAEMONIZE_SECRET_PASSWORD).toBe('${DAEMONIZE_SECRET_PASSWORD}');
    expect(await exists(join(w.kiro, 'settings', 'mcp.json'))).toBe(false);
    const records = await w.h.records.list();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ slug: SERVER, scope: 'global', mode: 'power' });
    const info = await w.installer.info();
    expect(info.kiroPowersExists).toBe(true);
    expect(info.installs).toEqual([expect.objectContaining({ scope: 'global', mode: 'power' })]);
  });

  it('answers 409 POWER_NAME_TAKEN when another source installed a Power with this name, and writes nothing', async () => {
    const w = await world({
      userAdded: { powers: [] },
      installed: { version: '1.0.0', installedPowers: [{ name: SERVER, registryId: 'kiro-registry' }] },
    });
    const before = await snapshotTree(w.h.base);
    await rejects(w.installer.preview(POWER), 409, POWER_NAME_TAKEN);
    expect(await snapshotTree(w.h.base)).toEqual(before);
  });

  it('shows the replacement notice and the replaced path, and the confirmation lets the install replace the foreign entry', async () => {
    const foreign = { name: SERVER, description: 'mine', source: { type: 'local', path: '/somewhere/else' }, autoInstall: true };
    const w = await world({ userAdded: { powers: [foreign] } });
    const preview = await w.installer.preview(POWER);
    expect(preview.replacesEntry).toBe(true);
    expect(preview.replacedSourcePath).toBe('/somewhere/else');
    expect(preview.notices).toEqual(expect.arrayContaining([{ code: 'replaces-foreign', text: expect.stringContaining(POWER_NOTICE_REPLACES_FOREIGN) }]));
    await w.installer.install({ confirmationId: preview.confirmationId, kiroPath: preview.kiroPath, ...POWER });
    const reg = await readJson(w.registry);
    expect(reg.powers).toHaveLength(1);
    expect(reg.powers[0].source.path).toBe(w.compiled);
    expect(reg.powers[0].autoInstall).toBe(true);
  });

  it('refuses with POWER_FOREIGN_NEEDS_CONFIRM when the foreign entry appeared after the Preview', async () => {
    const w = await world();
    const preview = await w.installer.preview(POWER);
    expect(preview.replacesEntry).toBe(false);
    await mkdir(join(w.powers, 'registries'), { recursive: true });
    await writeFile(w.registry, JSON.stringify({ powers: [{ name: SERVER, source: { type: 'local', path: '/late' } }] }));
    const before = await snapshotTree(w.h.base);
    await rejects(w.installer.install({ confirmationId: preview.confirmationId, kiroPath: preview.kiroPath, ...POWER }), 409, POWER_FOREIGN_NEEDS_CONFIRM);
    expect(await snapshotTree(w.h.base)).toEqual(before);
    expect(await w.h.records.list()).toEqual([]);
  });

  it('refuses when the foreign entry changed its source path after the Preview listed another one', async () => {
    const w = await world({ userAdded: { powers: [{ name: SERVER, source: { type: 'local', path: '/first' } }] } });
    const preview = await w.installer.preview(POWER);
    await writeFile(w.registry, JSON.stringify({ powers: [{ name: SERVER, source: { type: 'local', path: '/second' } }] }));
    await rejects(w.installer.install({ confirmationId: preview.confirmationId, kiroPath: preview.kiroPath, ...POWER }), 409, POWER_FOREIGN_NEEDS_CONFIRM);
  });
});

// ---- confirmations and mode validation ---------------------------------------

describe('confirmations and mode (reqs 1.4-1.6)', () => {
  it('answers 409 for a reused confirmation and changes nothing the second time', async () => {
    const w = await world();
    const preview = await w.installer.preview(POWER);
    const request = { confirmationId: preview.confirmationId, kiroPath: preview.kiroPath, ...POWER };
    await w.installer.install(request);
    const before = await snapshotTree(w.h.base);
    await rejects(w.installer.install(request), 409, POWER_CONFIRM_INVALID);
    expect(await snapshotTree(w.h.base)).toEqual(before);
  });

  it('answers 409 for an expired confirmation (injected clock) and writes nothing', async () => {
    const w = await world();
    const preview = await w.installer.preview(POWER);
    w.h.clock.t += 10 * 60 * 1000 + 1;
    const before = await snapshotTree(w.h.base);
    await rejects(w.installer.install({ confirmationId: preview.confirmationId, kiroPath: preview.kiroPath, ...POWER }), 409, POWER_CONFIRM_INVALID);
    expect(await snapshotTree(w.h.base)).toEqual(before);
  });

  it('answers 409 for a confirmation bound to another mode, in both directions, and keeps it usable', async () => {
    const w = await world();
    const power = await w.installer.preview(POWER);
    await rejects(w.installer.install({ confirmationId: power.confirmationId, kiroPath: power.kiroPath, ...DIRECT }), 409, POWER_CONFIRM_INVALID);
    const direct = await w.installer.preview(DIRECT);
    await rejects(w.installer.install({ confirmationId: direct.confirmationId, kiroPath: direct.kiroPath, ...POWER }), 409, POWER_CONFIRM_INVALID);
    expect(await snapshotTree(w.h.home)).toEqual([]);
    // each confirmation was not consumed by the mismatch
    await w.installer.install({ confirmationId: power.confirmationId, kiroPath: power.kiroPath, ...POWER });
    expect((await w.h.records.list())[0]).toMatchObject({ mode: 'power' });
  });

  it('answers 400 for mode power with scope project, before any confirmation or write', async () => {
    const w = await world();
    const before = await snapshotTree(w.h.base);
    await rejects(w.installer.preview({ scope: 'project', workspacePath: w.h.ws, mode: 'power' }), 400, POWER_MODE_NEEDS_GLOBAL);
    await rejects(
      w.installer.install({ confirmationId: 'x', kiroPath: w.h.kiroProject, scope: 'project', mode: 'power' }),
      400,
      POWER_MODE_NEEDS_GLOBAL
    );
    expect(await snapshotTree(w.h.base)).toEqual(before);
  });

  it.each([['banana'], [''], [null], ['POWER'], [7], [{}]])('answers 400 for the invalid mode %j and writes nothing', async (mode) => {
    const w = await world();
    const before = await snapshotTree(w.h.base);
    await rejects(w.installer.preview({ scope: 'global', mode }), 400, POWER_MODE_INVALID);
    await rejects(w.installer.install({ confirmationId: 'x', kiroPath: w.kiro, scope: 'global', mode }), 400, POWER_MODE_INVALID);
    expect(await snapshotTree(w.h.base)).toEqual(before);
    expect(await w.h.records.list()).toEqual([]);
  });
});

// ---- exclusive mode switch ----------------------------------------------------

describe('exclusive modes (reqs 4.5, 4.6)', () => {
  it('Direct over Power removes the Power files and the registry entries, and writes the Direct entry', async () => {
    const w = await world(EXISTING);
    await powerInstall(w);
    const preview = await w.installer.preview(DIRECT);
    expect(preview.notices).toEqual([{ code: 'removes-power', text: POWER_NOTICE_REMOVES_POWER }]);
    expect(preview.files.filter((f) => f.outcome === 'remove').length).toBeGreaterThan(0);
    await w.installer.install({ confirmationId: preview.confirmationId, kiroPath: preview.kiroPath, ...DIRECT });
    expect(await exists(w.folder)).toBe(false);
    expect((await readJson(w.registry)).powers.map((p: any) => p.name)).toEqual(['other']);
    expect((await readJson(w.installed)).installedPowers.map((p: any) => p.name)).toEqual(['other']);
    expect((await readJson(join(w.kiro, 'settings', 'mcp.json'))).mcpServers[SERVER]).toBeDefined();
    const records = await w.h.records.list();
    expect(records).toHaveLength(1);
    expect(records[0]!.mode === undefined || records[0]!.mode === 'mcp').toBe(true);
  });

  it('Power over Direct removes the Direct entry and the skill, and writes the Power files', async () => {
    const w = await world({ ...EXISTING, settings: JSON.stringify({ mcpServers: { keep: { command: 'k' } } }) });
    await directInstall(w);
    expect((await readJson(join(w.kiro, 'settings', 'mcp.json'))).mcpServers[SERVER]).toBeDefined();
    const preview = await w.installer.preview(POWER);
    expect(preview.notices?.map((n) => n.code)).toContain('removes-direct');
    expect(preview.files).toContainEqual({ path: 'settings/mcp.json', outcome: 'remove' });
    await w.installer.install({ confirmationId: preview.confirmationId, kiroPath: preview.kiroPath, ...POWER });
    expect(Object.keys((await readJson(join(w.kiro, 'settings', 'mcp.json'))).mcpServers)).toEqual(['keep']);
    expect(await exists(join(w.kiro, 'skills', SERVER))).toBe(false);
    expect(await exists(join(w.folder, 'POWER.md'))).toBe(true);
    expect((await readJson(w.registry)).powers.map((p: any) => p.name)).toEqual(['other', SERVER]);
    expect((await w.h.records.list())[0]).toMatchObject({ mode: 'power' });
  });

  it('a project Direct record is not changed by a global Power install and the Preview says so', async () => {
    const w = await world();
    await fullInstall(w.h, 'project');
    const projectFiles = await snapshotTree(w.h.kiroProject);
    const preview = await w.installer.preview(POWER);
    expect(preview.notices?.map((n) => n.code)).toContain('project-copy-remains');
    await w.installer.install({ confirmationId: preview.confirmationId, kiroPath: preview.kiroPath, ...POWER });
    expect(await snapshotTree(w.h.kiroProject)).toEqual(projectFiles);
    expect(await w.h.records.list()).toHaveLength(2);
  });
});

// ---- remove -------------------------------------------------------------------

describe('remove (reqs 8.1, 8.9-8.11)', () => {
  it('restores the Kiro files to their previous bytes, and a repeated remove answers 409 with no change', async () => {
    const w = await world(EXISTING);
    const before = await snapshotTree(w.kiro);
    await powerInstall(w);
    expect(await snapshotTree(w.kiro)).not.toEqual(before);
    const out = await w.installer.remove({ scope: 'global' });
    expect(out.removed).toContain(w.registry);
    // Every file has its previous bytes. Removal does not delete folders an install created: the empty
    // `powers/installed/` stays (the registries/ folder existed before). Nothing else is left.
    expect(await filesOnly(w.kiro)).toEqual(before.filter((l) => !l.endsWith('/')));
    const leftover = (await snapshotTree(w.kiro)).filter((l) => l.endsWith('/') && !before.includes(l));
    expect(leftover).toEqual([join(w.powers, 'installed') + '/']);
    expect(await readdir(join(w.powers, 'installed'))).toEqual([]);
    expect(await w.h.records.list()).toEqual([]);
    const after = await snapshotTree(w.h.base);
    await rejects(w.installer.remove({ scope: 'global' }), 409, POWER_NOTHING_TO_REMOVE);
    expect(await snapshotTree(w.h.base)).toEqual(after);
  });

  it('from an empty Kiro home leaves no file behind', async () => {
    const w = await world();
    await powerInstall(w);
    await w.installer.remove({ scope: 'global' });
    expect(await filesOnly(w.h.home)).toEqual([]);
  });

  it('after an outside change keeps every other entry', async () => {
    const w = await world(EXISTING);
    await powerInstall(w);
    const reg = await readJson(w.registry);
    reg.powers.push({ name: 'later', source: { type: 'local', path: '/l' } });
    await writeFile(w.registry, JSON.stringify(reg));
    await w.installer.remove({ scope: 'global' });
    expect((await readJson(w.registry)).powers.map((p: any) => p.name)).toEqual(['other', 'later']);
    expect(await exists(w.folder)).toBe(false);
  });
});

// ---- transactional rollback ---------------------------------------------------

interface Scenario {
  name: string;
  seed?: Parameters<typeof world>[0];
  /** Everything that must not count as a failing step. */
  prep(w: World): Promise<void>;
  /** Non-mutating preparation; returns the one action that writes. */
  prime(w: World): Promise<() => Promise<unknown>>;
}

const installPower = (w: World) => async () => {
  const p = await w.installer.preview(POWER);
  return () => w.installer.install({ confirmationId: p.confirmationId, kiroPath: p.kiroPath, ...POWER });
};
const installDirect = (w: World) => async () => {
  const p = await w.installer.preview(DIRECT);
  return () => w.installer.install({ confirmationId: p.confirmationId, kiroPath: p.kiroPath, ...DIRECT });
};
const none = async (): Promise<void> => undefined;

const scenarios: Scenario[] = [
  { name: 'install into an empty home', prep: none, prime: (w) => installPower(w)() },
  { name: 'install next to other Powers', seed: EXISTING, prep: none, prime: (w) => installPower(w)() },
  {
    name: 'install over a foreign entry',
    seed: { userAdded: { powers: [{ name: SERVER, source: { type: 'local', path: '/f' } }] } },
    prep: none,
    prime: (w) => installPower(w)(),
  },
  {
    name: 'update of an installed Power',
    seed: EXISTING,
    prep: async (w) => void (await powerInstall(w)),
    prime: async (w) => {
      await writeFile(join(w.folder, 'POWER.md'), 'edited');
      return installPower(w)();
    },
  },
  {
    name: 'switch Direct to Power',
    seed: { ...EXISTING, settings: JSON.stringify({ mcpServers: { keep: { command: 'k' } } }) },
    prep: async (w) => void (await directInstall(w)),
    prime: (w) => installPower(w)(),
  },
  {
    name: 'switch Power to Direct',
    seed: { ...EXISTING, settings: JSON.stringify({ mcpServers: { keep: { command: 'k' } } }) },
    prep: async (w) => void (await powerInstall(w)),
    prime: (w) => installDirect(w)(),
  },
  {
    name: 'switch Power to Direct from an empty home',
    prep: async (w) => void (await powerInstall(w)),
    prime: (w) => installDirect(w)(),
  },
  {
    name: 'remove of a Power next to others',
    seed: EXISTING,
    prep: async (w) => void (await powerInstall(w)),
    prime: async (w) => () => w.installer.remove({ scope: 'global' }),
  },
  {
    name: 'remove of a Power from an empty home',
    prep: async (w) => void (await powerInstall(w)),
    prime: async (w) => () => w.installer.remove({ scope: 'global' }),
  },
  {
    name: 'remove of a Direct install',
    seed: { settings: JSON.stringify({ mcpServers: { keep: { command: 'k' } } }) },
    prep: async (w) => void (await directInstall(w)),
    prime: async (w) => () => w.installer.remove({ scope: 'global' }),
  },
];

describe('transactional rollback at every write step (Property 11; reqs 2.5, 2.6, 4.7, 8.9, 9.7)', () => {
  for (const s of scenarios) {
    it(`${s.name}: a failure at each step leaves files, folders and the record as they were`, async () => {
      // dry run: count the write steps
      const dry = await world(s.seed);
      await s.prep(dry);
      const dryAction = await s.prime(dry);
      dry.sw.arm();
      await dryAction();
      const steps = dry.sw.calls;
      expect(steps).toBeGreaterThan(0);

      const survived: string[] = [];
      for (let k = 1; k <= steps; k++) {
        const w = await world(s.seed);
        await s.prep(w);
        const action = await s.prime(w);
        const treeBefore = await snapshotTree(w.h.home);
        const recordsBefore = await recordsJson(w);
        const outBefore = await snapshotTree(w.h.out);
        w.sw.arm(k);
        const error = await action().then(() => undefined, (e: unknown) => e);
        if (error === undefined) {
          // the failing call was a cleanup after the commit (its failure is ignored by design): note it
          survived.push(w.sw.log[k - 1] ?? String(k));
          continue;
        }
        expect(error, `step ${k}: ${w.sw.log[k - 1]}`).toBeInstanceOf(PowerError);
        expect((error as PowerError).status).toBe(500);
        expect(await snapshotTree(w.h.home), `files after failure at step ${k} (${w.sw.log[k - 1]})`).toEqual(treeBefore);
        expect(await recordsJson(w), `record after failure at step ${k}`).toEqual(recordsBefore);
        expect(await snapshotTree(w.h.out)).toEqual(outBefore);
      }
      // only the deletion of the folder that was moved aside may succeed in spite of a failing call
      for (const entry of survived) expect(entry, entry).toMatch(/\.removing-/);
    });
  }

  it('a failing record store leaves files unchanged and stores no record (install)', async () => {
    const w = await world(EXISTING);
    const before = await snapshotTree(w.h.base);
    const preview = await w.installer.preview(POWER);
    w.rec.failures.put = true;
    await rejects(w.installer.install({ confirmationId: preview.confirmationId, kiroPath: preview.kiroPath, ...POWER }), 500);
    expect(await snapshotTree(w.h.base)).toEqual(before);
    expect(await w.h.records.list()).toEqual([]);
  });

  it('a failing record store on a switch keeps the old files and the old record', async () => {
    const w = await world();
    await directInstall(w);
    const files = await snapshotTree(w.h.home);
    const records = await recordsJson(w);
    const preview = await w.installer.preview(POWER);
    w.rec.failures.put = true;
    await rejects(w.installer.install({ confirmationId: preview.confirmationId, kiroPath: preview.kiroPath, ...POWER }), 500);
    expect(await snapshotTree(w.h.home)).toEqual(files);
    expect(await recordsJson(w)).toEqual(records);
  });

  it('runAutoAdd answers failed without a throw, and changes no file, when a write step fails', async () => {
    const dry = await world(EXISTING);
    await dry.h.autoAddStore.write({ enabled: true, scope: 'global', mode: 'power' });
    dry.sw.arm();
    expect((await dry.installer.runAutoAdd()).status).toBe('added');
    const steps = dry.sw.calls;
    expect(steps).toBeGreaterThan(0);
    for (let k = 1; k <= steps; k++) {
      const w = await world(EXISTING);
      await w.h.autoAddStore.write({ enabled: true, scope: 'global', mode: 'power' });
      const before = await snapshotTree(w.h.home);
      w.sw.arm(k);
      const outcome = await w.installer.runAutoAdd();
      expect(outcome.status, `step ${k}: ${w.sw.log[k - 1]}`).toBe('failed');
      expect(await snapshotTree(w.h.home)).toEqual(before);
      expect(await w.h.records.list()).toEqual([]);
    }
  });

  it('runAutoAdd answers failed without a throw when the record store fails', async () => {
    const w = await world(EXISTING);
    await w.h.autoAddStore.write({ enabled: true, scope: 'global', mode: 'power' });
    const before = await snapshotTree(w.h.home);
    w.rec.failures.put = true;
    expect((await w.installer.runAutoAdd()).status).toBe('failed');
    expect(await snapshotTree(w.h.home)).toEqual(before);
  });
});

// ---- runAutoAdd ----------------------------------------------------------------

describe('runAutoAdd in Power mode (reqs 9.3-9.5, 9.10-9.12)', () => {
  it('adds on the first run and is a no-op on the second: no write, same mtimes, same record', async () => {
    const w = await world(EXISTING);
    await w.h.autoAddStore.write({ enabled: true, scope: 'global', mode: 'power' });
    expect(await w.installer.runAutoAdd()).toEqual({ status: 'added' });
    expect((await readJson(w.registry)).powers.map((p: any) => p.name)).toEqual(['other', SERVER]);
    const files = await snapshotTree(w.h.base);
    const times = await mtimes(w.h.base);
    const records = await recordsJson(w);
    w.sw.arm();
    expect(await w.installer.runAutoAdd()).toEqual({ status: 'unchanged' });
    expect(w.sw.calls).toBe(0);
    expect(await snapshotTree(w.h.base)).toEqual(files);
    expect(await mtimes(w.h.base)).toEqual(times);
    expect(await recordsJson(w)).toEqual(records);
  });

  it('re-adds a removed entry only while auto-update is on', async () => {
    const w = await world(EXISTING);
    await w.h.autoAddStore.write({ enabled: true, scope: 'global', mode: 'power' });
    await w.installer.runAutoAdd();
    await writeFile(w.registry, JSON.stringify({ powers: [OTHER] }));
    expect(await w.installer.runAutoAdd()).toEqual({ status: 'added' });
    expect((await readJson(w.registry)).powers.map((p: any) => p.name)).toEqual(['other', SERVER]);

    await w.installer.disableAutoAdd();
    await writeFile(w.registry, JSON.stringify({ powers: [OTHER] }));
    const before = await snapshotTree(w.h.base);
    expect(await w.installer.runAutoAdd()).toEqual({ status: 'disabled' });
    expect(await snapshotTree(w.h.base)).toEqual(before);
  });

  it('install with autoAdd saves a power setting', async () => {
    const w = await world();
    const { preview } = await powerInstall(w, { autoAdd: true });
    expect(preview.mode).toBe('power');
    expect(await w.h.autoAddStore.read()).toEqual({ enabled: true, scope: 'global', mode: 'power' });
  });

  it('refuses a foreign entry without a confirmation and writes nothing', async () => {
    const w = await world({ userAdded: { powers: [{ name: SERVER, source: { type: 'local', path: '/f' } }] } });
    await w.h.autoAddStore.write({ enabled: true, scope: 'global', mode: 'power' });
    const before = await snapshotTree(w.h.base);
    expect(await w.installer.runAutoAdd()).toEqual({ status: 'failed', message: POWER_FOREIGN_NEEDS_CONFIRM });
    expect(await snapshotTree(w.h.base)).toEqual(before);
  });

  it('refuses to switch modes on its own', async () => {
    const w = await world();
    await directInstall(w);
    await w.h.autoAddStore.write({ enabled: true, scope: 'global', mode: 'power' });
    const before = await snapshotTree(w.h.base);
    expect(await w.installer.runAutoAdd()).toEqual({ status: 'failed', message: POWER_AUTO_ADD_MODE_CONFLICT });
    expect(await snapshotTree(w.h.base)).toEqual(before);
  });
});

// ---- setApproval --------------------------------------------------------------

describe('setApproval in Power mode (req 9.x, 14.2)', () => {
  it('rewrites only the copy mcp.json and leaves the MCP settings file and the Compiled_Folder alone', async () => {
    const settings = JSON.stringify({ mcpServers: { keep: { command: 'k' } } });
    const w = await world({ ...EXISTING, settings });
    await powerInstall(w);
    const settingsFile = join(w.kiro, 'settings', 'mcp.json');
    const settingsBytes = await readFile(settingsFile);
    const settingsTime = (await stat(settingsFile)).mtimeMs;
    const registry = await readFile(w.registry);
    const installedFile = await readFile(w.installed);
    const compiled = await snapshotTree(w.h.out);
    const copy = join(w.folder, 'mcp.json');

    expect(await w.installer.setApproval!({ scope: 'global', askBeforeChanges: true })).toEqual({ scope: 'global', askBeforeChanges: true });
    expect((await readJson(copy)).mcpServers[SERVER].env.DAEMONIZE_ASK_BEFORE_CHANGES).toBe('true');
    expect((await w.h.records.list())[0]).toMatchObject({ askBeforeChanges: true, mode: 'power' });
    await w.installer.setApproval!({ scope: 'global', askBeforeChanges: false });
    const env = (await readJson(copy)).mcpServers[SERVER].env;
    expect(env.DAEMONIZE_ASK_BEFORE_CHANGES).toBe('false');
    expect('DAEMONIZE_APPROVAL_TIMEOUT_MS' in env).toBe(false);

    expect(await readFile(settingsFile)).toEqual(settingsBytes);
    expect((await stat(settingsFile)).mtimeMs).toBe(settingsTime);
    expect(await readFile(w.registry)).toEqual(registry);
    expect(await readFile(w.installed)).toEqual(installedFile);
    expect(await snapshotTree(w.h.out)).toEqual(compiled);
  });
});

describe('Power mode removal order (reqs 8.4-8.7, 8.12; design Property 13)', () => {
  it('leaves the same files whichever of two Powers on an empty home is removed first', async () => {
    const run = async (first: 'a-' | 'a0-'): Promise<string[]> => {
      const ha = await createHarness({ slug: 'a-' });
      worlds.push(ha);
      const hb = await createHarness({ base: ha.base, slug: 'a0-' });
      worlds.push(hb);
      for (const h of [ha, hb]) {
        await writeFile(join(h.out, 'POWER.md'), `---\nname: ${h.slug}\n---\nUse the tools.\n`);
        const preview = await h.installer.preview(POWER);
        await h.installer.install({ confirmationId: preview.confirmationId, kiroPath: preview.kiroPath, ...POWER });
      }
      for (const h of first === 'a-' ? [ha, hb] : [hb, ha]) await h.installer.remove({ scope: 'global' });
      const tree = await snapshotTree(ha.home);
      return tree.map((line) => line.split(ha.base).join('<base>'));
    };
    const ab = await run('a-');
    const ba = await run('a0-');
    expect(ab).toEqual(ba);
    expect(ab.filter((line) => !line.endsWith('/'))).toEqual([]);
  });
});
