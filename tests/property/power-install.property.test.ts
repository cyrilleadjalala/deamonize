/**
 * Properties of the Kiro Power install (studio-kiro-power-install): 1, 6, 8, 10 to 16.
 * Everything runs in temporary homes. The real `~/.kiro` is guarded and never touched.
 */
import { lstat, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanForSecretShapes } from '../../scripts/lib/secret-scan.mjs';
import { PowerError, type ActiveApplication, type AppData, type InstallScope } from '../../src/studio/contracts.js';
import { createInstallRecords } from '../../src/studio/install-records.js';
import { buildServerEntry } from '../../src/studio/mcp-snippet.js';
import { POWER_MODE_INVALID } from '../../src/studio/messages/power.js';
import { defaultFsOps, type FsOps } from '../../src/studio/power-fs.js';
import { PowerModeEngine, type PowerSource } from '../../src/studio/power-mode.js';
import { removeDir } from '../helpers/cleanup.js';
import {
  SERVER,
  createCompiledFolder,
  createHarness,
  createPowerHome,
  failingFsOps,
  failingRecords,
  installRealKiroGuard,
  installedDoc,
  mcpPathOf,
  previewRequest,
  renderConfig,
  configArb,
  scopeArb,
  secretEnvName,
  secretValue,
  userAddedDoc,
  type Harness,
  type RealKiroGuard,
} from '../helpers/power-fixture.js';

const RUNS = 100;
const TIMEOUT = 600_000;
type Doc = Record<string, unknown>;
type Mode = 'power' | 'mcp';

let guard: RealKiroGuard;
beforeAll(() => {
  guard = installRealKiroGuard();
});
afterAll(() => {
  guard.assertClean();
  guard.uninstall();
  if (leftovers.size > 0) console.info(`Property 12: folders left after install then remove: ${[...leftovers].sort().join(', ')}`);
});
const leftovers = new Set<string>();

// ---- helpers ------------------------------------------------------------------------------------------------

interface Entry {
  kind: 'dir' | 'file';
  hex: string;
  mtime: number;
}
/** Every file and folder below `dir`, by relative path. */
async function tree(dir: string): Promise<Map<string, Entry>> {
  const out = new Map<string, Entry>();
  const walk = async (d: string): Promise<void> => {
    let names: string[];
    try {
      names = await readdir(d);
    } catch {
      return;
    }
    for (const n of names) {
      const p = join(d, n);
      const st = await lstat(p);
      const rel = relative(dir, p).split(sep).join('/');
      if (st.isDirectory()) {
        out.set(rel, { kind: 'dir', hex: '', mtime: st.mtimeMs });
        await walk(p);
      } else out.set(rel, { kind: 'file', hex: (await readFile(p)).toString('hex'), mtime: st.mtimeMs });
    }
  };
  await walk(dir);
  return out;
}
const bytesOf = (t: Map<string, Entry>): string[] => [...t].map(([k, e]) => `${k}:${e.kind === 'dir' ? '/' : e.hex}`).sort();
const stampsOf = (t: Map<string, Entry>): string[] => [...t].map(([k, e]) => `${k}:${e.kind === 'dir' ? '/' : e.hex}@${e.mtime}`).sort();
const filesOf = (t: Map<string, Entry>): string[] => [...t].filter(([, e]) => e.kind === 'file').map(([k, e]) => `${k}:${e.hex}`).sort();
/** Text of every file, with the base folder replaced, to compare two runs in different temporary folders. */
async function textsOf(base: string): Promise<string[]> {
  const t = await tree(base);
  const plain = base;
  const escaped = base.replace(/\\/g, '\\\\');
  return [...t].map(([k, e]) => {
    if (e.kind === 'dir') return `${k}:/`;
    const text = Buffer.from(e.hex, 'hex').toString('utf-8');
    return `${k}:${text.split(escaped).join('<B>').split(plain).join('<B>')}`;
  }).sort();
}

interface Seed {
  userAdded: Doc | undefined;
  installed: Doc | undefined;
  others: string[];
}
const powerName = fc.stringMatching(/^[a-z][a-z0-9-]{1,12}$/);
const seedArb: fc.Arbitrary<Seed> = fc.record({
  userAdded: fc.option(userAddedDoc, { nil: undefined }),
  installed: fc.option(installedDoc, { nil: undefined }),
  others: fc.uniqueArray(powerName, { maxLength: 3 }),
});

/** Drops every entry or folder that uses a reserved Power_Name, so no run meets a foreign entry. */
function sanitize(seed: Seed, reserved: string[]): Seed {
  const bad = new Set(reserved);
  const drop = (doc: Doc | undefined, key: string): Doc | undefined =>
    doc === undefined ? undefined : { ...doc, [key]: (doc[key] as Array<{ name: unknown }>).filter((e) => !bad.has(e.name as string)) };
  return { userAdded: drop(seed.userAdded, 'powers'), installed: drop(seed.installed, 'installedPowers'), others: seed.others.filter((n) => !bad.has(n)) };
}

const asText = (v: unknown): string => JSON.stringify(v, null, 2) + '\n';
async function seedKiro(kiro: string, seed: Seed): Promise<void> {
  const powers = join(kiro, 'powers');
  if (seed.userAdded !== undefined) {
    await mkdir(join(powers, 'registries'), { recursive: true });
    await writeFile(join(powers, 'registries', 'user-added.json'), asText(seed.userAdded));
  }
  if (seed.installed !== undefined) {
    await mkdir(powers, { recursive: true });
    await writeFile(join(powers, 'installed.json'), asText(seed.installed));
  }
  for (const name of seed.others) {
    await mkdir(join(powers, 'installed', name), { recursive: true });
    await writeFile(join(powers, 'installed', name, 'POWER.md'), `---\nname: ${name}\n---\n`);
  }
}

async function install(h: Harness, mode: Mode | undefined, scope: InstallScope = 'global') {
  const preview = await h.installer.preview({ ...previewRequest(h, scope), ...(mode === undefined ? {} : { mode }) });
  const answer = await h.installer.install({
    confirmationId: preview.confirmationId,
    kiroPath: preview.kiroPath,
    scope,
    ...(mode === undefined ? {} : { mode }),
  });
  return { preview, answer };
}

/** The shared harness writes no POWER.md; Power mode needs one in the Compiled_Folder. */
async function createH(options: Parameters<typeof createHarness>[0] = {}): Promise<Harness> {
  const h = await createHarness(options);
  await writeFile(join(h.out, 'POWER.md'), `---\nname: ${h.slug}\n---\nUse the tools.\n`);
  return h;
}

async function withH<T>(options: Parameters<typeof createHarness>[0], body: (h: Harness) => Promise<T>): Promise<T> {
  const h = await createH(options);
  try {
    return await body(h);
  } finally {
    await h.cleanup();
  }
}

/** An `fsOps` whose behavior can be swapped after the harness is built. */
function swappableFs() {
  let current: FsOps = defaultFsOps;
  const fsOps: FsOps = {
    readFile: (...a: Parameters<FsOps['readFile']>) => current.readFile(...a),
    readdir: (...a: Parameters<FsOps['readdir']>) => current.readdir(...a),
    writeFile: (...a: Parameters<FsOps['writeFile']>) => current.writeFile(...a),
    rename: (...a: Parameters<FsOps['rename']>) => current.rename(...a),
    rm: (...a: Parameters<FsOps['rm']>) => current.rm(...a),
    mkdir: (...a: Parameters<FsOps['mkdir']>) => current.mkdir(...a),
    rmdir: (...a: Parameters<FsOps['rmdir']>) => current.rmdir(...a),
  };
  return { fsOps, set: (o: FsOps) => void (current = o) };
}

const isPowerError = (e: unknown, status: number): boolean => e instanceof PowerError && e.status === status;

// ---- Property 1 ---------------------------------------------------------------------------------------------

describe('Kiro Power install properties', () => {
  // Feature: studio-kiro-power-install, Property 1: Mode validation
  it('Property 1: Mode validation', async () => {
    const invalidMode = fc
      .oneof(
        fc.constantFrom<unknown>('', 'POWER', 'Power', 'MCP', 'mcp ', ' power', 'direct', 'banana', 'power\n', null, 0, 1, true, false, {}, [], ['power'], { mode: 'power' }),
        fc.string(),
        fc.integer(),
        fc.double()
      )
      .filter((v) => v !== 'power' && v !== 'mcp');
    await fc.assert(
      fc.asyncProperty(invalidMode, scopeArb, async (mode, scope) => {
        await withH({}, async (h) => {
          const valid = await h.installer.preview(previewRequest(h, scope));
          const before = bytesOf(await tree(h.base));
          const kiroPath = valid.kiroPath;
          const e1 = await h.installer.preview({ ...previewRequest(h, scope), mode }).catch((e: unknown) => e);
          expect(isPowerError(e1, 400) && (e1 as PowerError).message === POWER_MODE_INVALID).toBe(true);
          const e2 = await h.installer.install({ confirmationId: valid.confirmationId, kiroPath, scope, mode }).catch((e: unknown) => e);
          expect(isPowerError(e2, 400) && (e2 as PowerError).message === POWER_MODE_INVALID).toBe(true);
          expect(bytesOf(await tree(h.base))).toEqual(before);
          // the confirmation of the valid preview is still unused: the invalid calls created and consumed nothing
          const ok = await h.installer.install({ confirmationId: valid.confirmationId, kiroPath, scope, mode: 'mcp' });
          expect(ok.written.length).toBeGreaterThan(0);
        });
      }),
      { numRuns: RUNS }
    );
    // an absent mode behaves as 'mcp'
    await fc.assert(
      fc.asyncProperty(scopeArb, async (scope) => {
        const run = (mode: Mode | undefined) =>
          withH({}, async (h) => {
            const { preview, answer } = await install(h, mode, scope);
            const { confirmationId: _id, ...rest } = preview;
            // the record holds a SHA-256 of a config that names the base folder, so hashes are masked
            const norm = (v: unknown): string => JSON.stringify(v).split(h.base.replace(/\\/g, '\\\\')).join('<B>').replace(/[0-9a-f]{64}/g, '<H>');
            return { preview: norm(rest), answer: norm(answer), files: (await textsOf(h.base)).map((x) => x.replace(/[0-9a-f]{64}/g, '<H>')) };
          });
        expect(await run(undefined)).toEqual(await run('mcp'));
      }),
      { numRuns: RUNS }
    );
  }, TIMEOUT);

  // ---- Property 6 -------------------------------------------------------------------------------------------

  // Feature: studio-kiro-power-install, Property 6: Names are validated before any path is built
  it('Property 6: Names are validated before any path is built', async () => {
    const RULE = /^[a-z0-9][a-z0-9-]{0,63}$/;
    const badName = fc
      .oneof(
        fc.constantFrom('', '..', '.', '../x', 'a/b', 'a\\b', 'C:\\x', 'C:', '-a', 'A', 'a b', 'a\n', ' a', 'a.', 'x'.repeat(65), '/', '~', 'ä', '..\\..\\evil'),
        fc.string(),
        fc.stringMatching(/^[a-z0-9][a-z0-9-]{64,80}$/),
        fc.tuple(fc.constantFrom('..', '.', 'a', 'x'), fc.constantFrom('/', '\\', ':'), fc.string()).map((t) => t.join(''))
      )
      .filter((s) => !RULE.test(s));
    await fc.assert(
      fc.asyncProperty(badName, async (name) => {
        const home = await createPowerHome();
        const folder = await createCompiledFolder();
        const appDir = await mkdtemp(join(tmpdir(), 'power-name-app-'));
        try {
          // `.kiro` is a plain file: any step that builds or touches a path below it would answer 409, not 400
          await writeFile(home.kiro, 'not a folder');
          const appData: AppData = { dir: appDir, ensure: async () => ({ ok: true, dir: appDir }), check: async () => ({ ok: true, dir: appDir }) };
          const calls = failingFsOps();
          const engine = new PowerModeEngine({ home: home.home, records: createInstallRecords({ appData }), fsOps: calls.fsOps, removeDirect: async () => [] });
          const app: ActiveApplication = { slug: name, outDir: folder.dir, legacy: false };
          const source: PowerSource = {
            slug: name,
            outDir: folder.dir,
            entry: buildServerEntry({ env: {} }, resolve(folder.dir, 'mcp-server.js'), {}),
            required: [],
            missing: [],
          };
          const before = bytesOf(await tree(home.home));
          const error = await engine.plan(app, source, { allowForeign: false, interactive: true }).catch((e: unknown) => e);
          expect(isPowerError(error, 400)).toBe(true);
          expect(calls.calls).toBe(0);
          expect(bytesOf(await tree(home.home))).toEqual(before);
          // control: the same home with a valid name is refused later, by the confinement, so the order is observable
          const control = await engine.plan({ ...app, slug: 'good-name' }, { ...source, slug: 'good-name' }, { allowForeign: false, interactive: true }).catch((e: unknown) => e);
          expect(isPowerError(control, 400)).toBe(false);
        } finally {
          await home.cleanup();
          await folder.cleanup();
          await removeDir(appDir);
        }
      }),
      { numRuns: RUNS }
    );
    guard.assertClean();
  }, TIMEOUT);

  // ---- Property 8 -------------------------------------------------------------------------------------------

  // Feature: studio-kiro-power-install, Property 8: No secret value is written or returned
  it('Property 8: No secret value is written or returned', async () => {
    const plans = fc.constantFrom<[Mode, InstallScope]>(['power', 'global'], ['mcp', 'global'], ['mcp', 'project']);
    await fc.assert(
      fc.asyncProperty(fc.dictionary(secretEnvName, secretValue, { minKeys: 1, maxKeys: 5 }), plans, async (secretEnv, [mode, scope]) => {
        await withH({}, async (h) => {
          const file = join(h.out, 'mcp.json');
          const mcp = JSON.parse(await readFile(file, 'utf-8')) as { mcpServers: Record<string, { env: Record<string, string> }> };
          mcp.mcpServers[h.slug]!.env = { ...secretEnv, DAEMONIZE_MODE: 'heal' };
          await writeFile(file, JSON.stringify(mcp));
          const secrets = [...new Set(Object.values(secretEnv))];
          const answers: string[] = [];
          const note = (v: unknown): void => void answers.push(JSON.stringify(v));
          const noteError = (e: unknown): void => note({ status: e instanceof PowerError ? e.status : 0, message: e instanceof Error ? e.message : String(e) });

          const scanFiles = async (): Promise<void> => {
            for (const root of [h.home, h.ws, h.appDir]) {
              for (const [rel, e] of await tree(root)) {
                if (e.kind !== 'file') continue;
                const bytes = Buffer.from(e.hex, 'hex');
                for (const s of secrets) if (bytes.includes(Buffer.from(s))) throw new Error(`a secret value is written in ${join(root, rel)}`);
                // the install record holds SHA-256 hashes of files, which the scanner reads as long hex tokens
                const shapes = scanForSecretShapes(bytes.toString('utf-8')).filter((s: { rule: string }) => !(root === h.appDir && s.rule === 'long-hex-token'));
                if (shapes.length > 0) throw new Error(`secret shape in ${join(root, rel)}: ${JSON.stringify(shapes)}`);
              }
            }
          };

          note(await h.installer.info());
          const preview = await h.installer.preview({ ...previewRequest(h, scope), mode });
          note(preview);
          const answer = await h.installer.install({ confirmationId: preview.confirmationId, kiroPath: preview.kiroPath, scope, mode });
          note(answer);
          await h.installer.install({ confirmationId: 'unknown', kiroPath: preview.kiroPath, scope, mode }).catch(noteError);
          note(await h.installer.info());
          note(await h.records.list());
          note(await h.installer.preview({ ...previewRequest(h, scope), mode }));
          await scanFiles();
          note(await h.installer.remove({ scope }));
          await h.installer.remove({ scope }).catch(noteError);
          note(await h.installer.info());
          await scanFiles();
          for (const text of answers) for (const s of secrets) if (text.includes(s)) throw new Error('a secret value is in an answer');
        });
      }),
      { numRuns: RUNS }
    );
    guard.assertClean();
  }, TIMEOUT);

  // ---- Property 10 ------------------------------------------------------------------------------------------

  // Feature: studio-kiro-power-install, Property 10: Preview lists the exact changes and writes nothing
  it('Property 10: Preview lists the exact changes and writes nothing', async () => {
    await fc.assert(
      fc.asyncProperty(seedArb, fc.boolean(), async (seed0, already) => {
        await withH({}, async (h) => {
          await seedKiro(h.kiroGlobal, sanitize(seed0, [SERVER]));
          if (already) await install(h, 'power');
          const watched = async () => [await tree(h.home), await tree(h.ws), await tree(h.base + '')];
          const before = (await watched()).map(stampsOf);
          const preview = await h.installer.preview({ ...previewRequest(h, 'global'), mode: 'power' });
          expect((await watched()).map(stampsOf)).toEqual(before); // bytes and modification times of everything
          const paths = (preview.files ?? []).map((f) => f.path);
          expect(paths).toEqual([...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
          expect(new Set(paths).size).toBe(paths.length);
          for (const f of preview.files) expect(['create', 'merge', 'replace', 'remove']).toContain(f.outcome);

          const kiroBefore = await tree(h.kiroGlobal);
          await h.installer.install({ confirmationId: preview.confirmationId, kiroPath: preview.kiroPath, scope: 'global', mode: 'power' });
          const kiroAfter = await tree(h.kiroGlobal);
          const changed = [...kiroAfter]
            .filter(([k, e]) => e.kind === 'file' && !k.endsWith('.bak') && kiroBefore.get(k)?.hex !== e.hex)
            .map(([k]) => k)
            .sort();
          expect([...paths].sort()).toEqual(changed);
          for (const f of preview.files) expect(kiroBefore.has(f.path)).toBe(f.outcome !== 'create');
        });
      }),
      { numRuns: RUNS }
    );
    guard.assertClean();
  }, TIMEOUT);

  // ---- Property 11 ------------------------------------------------------------------------------------------

  // Feature: studio-kiro-power-install, Property 11: A failed install or removal leaves everything as it was
  it('Property 11: A failed install or removal leaves everything as it was', async () => {
    type Kind = 'install' | 'switch' | 'remove' | 'auto';
    /** Prepares the state, arms the failing disk, runs the operation. `before` is taken just before arming. */
    const scenario = async (kind: Kind, seed: Seed, failAt: number | undefined) => {
      const sw = swappableFs();
      return withH({ fsOps: sw.fsOps }, async (h) => {
        await seedKiro(h.kiroGlobal, seed);
        let previewId = '';
        let kiroPath = '';
        if (kind === 'switch') await install(h, 'mcp');
        if (kind === 'remove') await install(h, 'power');
        if (kind === 'auto') await h.autoAddStore.write({ enabled: true, scope: 'global', mode: 'power' });
        if (kind === 'install' || kind === 'switch') {
          const p = await h.installer.preview({ ...previewRequest(h, 'global'), mode: 'power' });
          previewId = p.confirmationId;
          kiroPath = p.kiroPath;
        }
        const before = bytesOf(await tree(h.home));
        const recordsBefore = await h.records.list();
        const failing = failingFsOps(failAt);
        sw.set(failing.fsOps);
        let error: unknown;
        let status: string | undefined;
        try {
          if (kind === 'remove') await h.installer.remove({ scope: 'global' });
          else if (kind === 'auto') status = (await h.installer.runAutoAdd()).status;
          else await h.installer.install({ confirmationId: previewId, kiroPath, scope: 'global', mode: 'power' });
        } catch (e) {
          error = e;
        }
        return { calls: failing.calls, log: failing.log, error, status, same: bytesOf(await tree(h.home)).join('\n') === before.join('\n'), recordsSame: JSON.stringify(await h.records.list()) === JSON.stringify(recordsBefore) };
      });
    };
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<Kind>('install', 'switch', 'remove', 'auto'),
        seedArb,
        fc.nat(),
        async (kind, seed0, pick) => {
          const seed = sanitize(seed0, [SERVER]);
          const dry = await scenario(kind, seed, undefined);
          expect(dry.error).toBeUndefined();
          const steps = dry.calls;
          expect(steps).toBeGreaterThan(0);
          // 1..M, except the clean-up of a folder moved aside: it runs after the commit and its failure is ignored by design
          const failable = dry.log.map((l, i) => [l, i + 1] as const).filter(([l]) => !/\.removing-/.test(l)).map(([, i]) => i);
          const failAt = failable[pick % failable.length]!;
          const run = await scenario(kind, seed, failAt);
          if (kind === 'auto') {
            expect(run.error).toBeUndefined(); // runAutoAdd does not throw
            expect(run.status).toBe('failed');
          } else {
            expect(run.error instanceof PowerError && run.error.status === 500).toBe(true);
          }
          expect(run.same).toBe(true);
          expect(run.recordsSame).toBe(true);
        }
      ),
      { numRuns: RUNS }
    );

    // a failing record store: nothing is written and the answer is a refusal
    await fc.assert(
      fc.asyncProperty(seedArb, async (seed0) => {
        const home = await createPowerHome();
        const folder = await createCompiledFolder();
        const appDir = await mkdtemp(join(tmpdir(), 'power-rec-app-'));
        try {
          await seedKiro(home.kiro, sanitize(seed0, [SERVER]));
          const appData: AppData = { dir: appDir, ensure: async () => ({ ok: true, dir: appDir }), check: async () => ({ ok: true, dir: appDir }) };
          const store = failingRecords(createInstallRecords({ appData }));
          store.failures.put = true;
          const engine = new PowerModeEngine({ home: home.home, records: store.records, removeDirect: async () => [] });
          const app: ActiveApplication = { slug: folder.slug, outDir: folder.dir, legacy: false };
          const source: PowerSource = {
            slug: folder.slug,
            outDir: folder.dir,
            entry: buildServerEntry({ env: {} }, resolve(folder.dir, 'mcp-server.js'), {}),
            required: [],
            missing: [],
          };
          const before = bytesOf(await tree(home.home));
          const plan = await engine.plan(app, source, { allowForeign: false, interactive: true });
          const error = await engine.perform(plan, app, { ask: false, chosen: false }).catch((e: unknown) => e);
          expect(isPowerError(error, 500)).toBe(true);
          expect(bytesOf(await tree(home.home))).toEqual(before);
          store.failures.put = false;
          expect(await store.records.list()).toEqual([]);
        } finally {
          await home.cleanup();
          await folder.cleanup();
          await removeDir(appDir);
        }
      }),
      { numRuns: RUNS }
    );
    guard.assertClean();
  }, TIMEOUT);

  // ---- Property 12 ------------------------------------------------------------------------------------------

  // Feature: studio-kiro-power-install, Property 12: Install then remove restores the Kiro files
  it('Property 12: Install then remove restores the Kiro files', async () => {
    await fc.assert(
      fc.asyncProperty(seedArb, fc.boolean(), async (seed0, external) => {
        const seed = sanitize(seed0, [SERVER, 'zz-external']);
        await withH({}, async (h) => {
          await seedKiro(h.kiroGlobal, seed);
          const before = await tree(h.home);
          await install(h, 'power');
          const ext = { name: 'zz-external', description: 'other tool', source: { type: 'local', path: '/elsewhere' } };
          const registry = join(h.kiroGlobal, 'powers', 'registries', 'user-added.json');
          const installed = join(h.kiroGlobal, 'powers', 'installed.json');
          if (external) {
            // another process adds entries to both files after the install
            const r = JSON.parse(await readFile(registry, 'utf-8')) as Doc;
            await writeFile(registry, asText({ ...r, powers: [...(r.powers as unknown[]), ext] }));
            const i = JSON.parse(await readFile(installed, 'utf-8')) as Doc;
            await writeFile(installed, asText({ ...i, installedPowers: [...(i.installedPowers as unknown[]), { name: 'zz-external', registryId: 'user-added' }] }));
          }
          await h.installer.remove({ scope: 'global' });
          const after = await tree(h.home);
          for (const [k, e] of after) if (e.kind === 'dir' && !before.has(k)) leftovers.add(k.replace(/^\.kiro\/powers\//, '').split('/').slice(0, 2).join('/'));
          if (!external) {
            expect(filesOf(after)).toEqual(filesOf(before));
          } else {
            const r = JSON.parse(await readFile(registry, 'utf-8')) as Doc;
            const i = JSON.parse(await readFile(installed, 'utf-8')) as Doc;
            expect(r.powers).toEqual([...((seed.userAdded?.powers as unknown[]) ?? []), ext]);
            expect(i.installedPowers).toEqual([...((seed.installed?.installedPowers as unknown[]) ?? []), { name: 'zz-external', registryId: 'user-added' }]);
            for (const [k, e] of before) if (k.startsWith('.kiro/powers/installed/') && e.kind === 'file') expect(after.get(k)?.hex).toBe(e.hex);
          }
          expect(after.has(`.kiro/powers/installed/${SERVER}`)).toBe(false);
        });
      }),
      { numRuns: RUNS }
    );
    guard.assertClean();
  }, TIMEOUT);

  // ---- Property 13 ------------------------------------------------------------------------------------------

  // Feature: studio-kiro-power-install, Property 13: Removals commute
  it('Property 13: Removals commute', async () => {
    const slug = fc.stringMatching(/^[a-z][a-z0-9-]{1,10}$/);
    await fc.assert(
      fc.asyncProperty(fc.uniqueArray(slug, { minLength: 2, maxLength: 2 }), seedArb, async ([a, b], seed0) => {
        const seed = sanitize(seed0, [a!, b!]);
        const run = async (order: [string, string]) => {
          const base = await mkdtemp(join(tmpdir(), 'power-comm-'));
          try {
            const ha = await createH({ base, slug: a! });
            const hb = await createH({ base, slug: b! });
            await seedKiro(ha.kiroGlobal, seed);
            await install(ha, 'power');
            await install(hb, 'power');
            for (const name of order) await (name === a ? ha : hb).installer.remove({ scope: 'global' });
            // every Kiro file and folder, with the base folder replaced
            const t = await tree(ha.home);
            return { texts: (await textsOf(ha.home)), registry: t.get('.kiro/powers/registries/user-added.json')?.hex };
          } finally {
            await removeDir(base);
          }
        };
        const ab = await run([a!, b!]);
        const ba = await run([b!, a!]);
        expect(ab.texts).toEqual(ba.texts);
        expect(ab.registry).toBe(ba.registry);
        // the other entries and folders are unchanged
        const orig = (seed.userAdded?.powers as unknown[] | undefined) ?? [];
        if (ab.registry !== undefined) expect((JSON.parse(Buffer.from(ab.registry, 'hex').toString('utf-8')) as Doc).powers).toEqual(orig);
        for (const n of seed.others) expect(ab.texts.some((t) => t.startsWith(`.kiro/powers/installed/${n}/POWER.md:`))).toBe(true);
      }),
      { numRuns: RUNS }
    );
    guard.assertClean();
  }, TIMEOUT);

  // ---- Property 14 ------------------------------------------------------------------------------------------

  // Feature: studio-kiro-power-install, Property 14: Repeating an update changes nothing
  it('Property 14: Repeating an update changes nothing', async () => {
    const variant = fc.constantFrom<[Mode, InstallScope]>(['power', 'global'], ['mcp', 'global'], ['mcp', 'project']);
    await fc.assert(
      fc.asyncProperty(variant, seedArb, configArb, async ([mode, scope], seed0, config) => {
        await withH({}, async (h) => {
          if (mode === 'power') await seedKiro(h.kiroGlobal, sanitize(seed0, [SERVER]));
          else {
            const file = mcpPathOf(h, scope);
            await mkdir(join(file, '..'), { recursive: true });
            await writeFile(file, renderConfig(config));
          }
          await h.autoAddStore.write({ enabled: true, scope, ...(scope === 'project' ? { workspacePath: h.ws } : {}), ...(mode === 'power' ? { mode } : {}) });
          const first = await h.installer.runAutoAdd();
          expect(['added', 'unchanged']).toContain(first.status);
          const watched = async () => [stampsOf(await tree(h.home)), stampsOf(await tree(h.ws))];
          const before = await watched();
          const appBefore = bytesOf(await tree(h.appDir));
          const recordsBefore = await h.records.list();
          h.clock.t += 60_000;
          const second = await h.installer.runAutoAdd();
          expect(second.status).toBe('unchanged');
          expect(await watched()).toEqual(before); // bytes and modification times
          expect(bytesOf(await tree(h.appDir))).toEqual(appBefore);
          expect(await h.records.list()).toEqual(recordsBefore);
        });
      }),
      { numRuns: RUNS }
    );
    guard.assertClean();
  }, TIMEOUT);

  // ---- Property 15 ------------------------------------------------------------------------------------------

  // Feature: studio-kiro-power-install, Property 15: The two modes exclude each other
  it('Property 15: The two modes exclude each other', async () => {
    const readJson = async (file: string): Promise<Doc | undefined> => {
      try {
        return JSON.parse((await readFile(file, 'utf-8')).replace(/^\uFEFF/, '')) as Doc;
      } catch {
        return undefined;
      }
    };
    const exists = (p: string): Promise<boolean> => lstat(p).then(() => true, () => false);
    await fc.assert(
      fc.asyncProperty(fc.array(fc.constantFrom<Mode>('mcp', 'power'), { minLength: 1, maxLength: 5 }), fc.boolean(), seedArb, async (modes, withProject, seed0, ) => {
        await withH({}, async (h) => {
          await seedKiro(h.kiroGlobal, sanitize(seed0, [SERVER]));
          let projectRecord: unknown;
          let projectFiles: string[] = [];
          if (withProject) {
            await install(h, 'mcp', 'project');
            projectRecord = (await h.records.list()).find((r) => r.slug === h.slug && r.scope === 'project');
            projectFiles = bytesOf(await tree(h.ws));
          }
          for (const mode of modes) {
            await install(h, mode, 'global');
            const settings = await readJson(mcpPathOf(h, 'global'));
            const direct = settings !== undefined && typeof settings.mcpServers === 'object' && settings.mcpServers !== null && SERVER in (settings.mcpServers as Doc);
            const skill = await exists(join(h.kiroGlobal, 'skills', SERVER));
            const reg = ((await readJson(join(h.kiroGlobal, 'powers', 'registries', 'user-added.json')))?.powers as Array<{ name?: unknown }> | undefined) ?? [];
            const inst = ((await readJson(join(h.kiroGlobal, 'powers', 'installed.json')))?.installedPowers as Array<{ name?: unknown }> | undefined) ?? [];
            const power = reg.some((e) => e.name === SERVER) || inst.some((e) => e.name === SERVER) || (await exists(join(h.kiroGlobal, 'powers', 'installed', SERVER)));
            const fullPower = reg.some((e) => e.name === SERVER) && inst.some((e) => e.name === SERVER) && (await exists(join(h.kiroGlobal, 'powers', 'installed', SERVER)));
            if (mode === 'mcp') {
              expect(direct && skill).toBe(true);
              expect(power).toBe(false);
            } else {
              expect(fullPower).toBe(true);
              expect(direct || skill).toBe(false);
            }
            const record = (await h.records.list()).find((r) => r.slug === h.slug && r.scope === 'global');
            expect(record?.mode ?? 'mcp').toBe(mode);
            if (withProject) {
              expect((await h.records.list()).find((r) => r.slug === h.slug && r.scope === 'project')).toEqual(projectRecord);
              expect(bytesOf(await tree(h.ws))).toEqual(projectFiles);
            }
          }
        });
      }),
      { numRuns: RUNS }
    );
    guard.assertClean();
  }, TIMEOUT);

  // ---- Property 16 ------------------------------------------------------------------------------------------

  // Feature: studio-kiro-power-install, Property 16: The Compiled_Folder is never changed
  it('Property 16: The Compiled_Folder is never changed', async () => {
    const variant = fc.constantFrom<[Mode, InstallScope]>(['power', 'global'], ['mcp', 'global'], ['mcp', 'project']);
    await fc.assert(
      fc.asyncProperty(variant, fc.option(fc.integer({ min: 1, max: 12 }), { nil: undefined }), fc.boolean(), seedArb, async ([mode, scope], failAt, keepFailing, seed0) => {
        const sw = swappableFs();
        await withH({ fsOps: sw.fsOps }, async (h) => {
          await seedKiro(h.kiroGlobal, sanitize(seed0, [SERVER]));
          const watched = () => tree(join(h.base, 'out'));
          const before = stampsOf(await watched());
          const attempt = async (f: () => Promise<unknown>): Promise<void> => {
            try {
              await f();
            } catch {
              // a failure is expected here for some steps
            }
          };
          sw.set(failingFsOps(failAt, { keepFailing }).fsOps);
          await attempt(() => h.installer.preview({ ...previewRequest(h, scope), mode }));
          await attempt(() => install(h, mode, scope));
          await attempt(() => h.installer.setApproval({ scope, askBeforeChanges: true }));
          await attempt(() => h.installer.setApproval({ scope, askBeforeChanges: false }));
          await attempt(() => h.autoAddStore.write({ enabled: true, scope, ...(scope === 'project' ? { workspacePath: h.ws } : {}), ...(mode === 'power' ? { mode } : {}) }));
          await attempt(() => h.installer.runAutoAdd());
          await attempt(() => h.installer.remove({ scope }));
          expect(stampsOf(await watched())).toEqual(before);
          sw.set(defaultFsOps);
          await attempt(() => install(h, mode, scope));
          await attempt(() => h.installer.remove({ scope }));
          expect(stampsOf(await watched())).toEqual(before);
        });
      }),
      { numRuns: RUNS }
    );
    guard.assertClean();
  }, TIMEOUT);
});
