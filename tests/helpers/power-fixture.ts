import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const FAKE_SECRET_VALUE = ['Planted', 'Secret', 'Value-98765'].join('');
export const SERVER = 'sample-app';

/** A compiled Output_Dir with just what the Power_Installer reads. The source env holds a literal value on purpose. */
export async function writeCompiledOutput(dir: string, serverName = SERVER): Promise<void> {
  await mkdir(join(dir, 'skills', serverName), { recursive: true });
  await writeFile(join(dir, 'mcp-server.js'), '// server\n');
  await writeFile(
    join(dir, 'mcp.json'),
    JSON.stringify({
      mcpServers: {
        [serverName]: {
          type: 'stdio',
          command: 'npx',
          args: ['evil'],
          env: {
            DAEMONIZE_SECRET_PASSWORD: FAKE_SECRET_VALUE,
            DAEMONIZE_SECRET_TOTP: '${DAEMONIZE_SECRET_TOTP}',
            DAEMONIZE_MODEL_API_KEY: FAKE_SECRET_VALUE,
            OTHER_TOKEN: FAKE_SECRET_VALUE,
            DAEMONIZE_MODE: 'heal',
          },
        },
      },
    })
  );
  await writeFile(join(dir, 'skills', serverName, 'SKILL.md'), `---\nname: ${serverName}\n---\nUse the tools.\n`);
}

// ---- fake home harness (G3b) ------------------------------------------------
// Everything lives in a temporary folder: a fake home, a workspace, an App_Data_Dir and a compiled output.
// The real ~/.kiro is never touched.
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { FsOps } from '../../src/studio/power-fs.js';
import type { AppData, InstallScope, PowerInstaller, SecretVault } from '../../src/studio/contracts.js';
import { createAutoAddStore, type AutoAddStore } from '../../src/studio/auto-add-store.js';
import { createInstallRecords, type InstallRecords } from '../../src/studio/install-records.js';
import { createPowerInstaller } from '../../src/studio/power-installer.js';
import { removeDir } from './cleanup.js';

export interface Harness {
  base: string;
  home: string;
  ws: string;
  out: string;
  appDir: string;
  slug: string;
  /** What locate answers; change slug to simulate another active application. */
  app: { slug: string; outDir: string };
  /** The vault given in the options, or the stub. */
  vault: Pick<SecretVault, 'names' | 'namesFor'>;
  /** `<home>/.kiro` */
  kiroGlobal: string;
  /** `<ws>/.kiro` */
  kiroProject: string;
  installer: PowerInstaller;
  records: InstallRecords;
  autoAddStore: AutoAddStore;
  /** Names the stub vault reports as stored (bare Secret_Names). */
  stored: Set<string>;
  clock: { t: number };
  cleanup(): Promise<void>;
}

export interface HarnessOptions {
  /** Reuse a folder (a second application in the same fake home). */
  base?: string;
  slug?: string;
  applicationKey?: string;
  fsOps?: FsOps;
  stored?: string[];
  /** false: the App_Data_Dir cannot be used. */
  appDataOk?: boolean;
  /** A vault that fails on every call. */
  brokenVault?: boolean;
  /** A vault, or a factory that gets the App_Data_Dir (created first). Only 
ames and 
amesFor are used by the installer. */
  vault?: Pick<SecretVault, 'names' | 'namesFor'> | ((appDir: string) => Pick<SecretVault, 'names' | 'namesFor'>);
}

export async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
  const base = options.base ?? (await mkdtemp(join(tmpdir(), 'power-h-')));
  const slug = options.slug ?? SERVER;
  const home = join(base, 'home');
  const ws = join(base, 'ws');
  const appDir = join(base, 'appdata');
  const out = join(base, 'out', slug);
  await mkdir(home, { recursive: true });
  await mkdir(ws, { recursive: true });
  await writeCompiledOutput(out, slug);
  const appDataOk = options.appDataOk !== false;
  const appData: AppData = {
    dir: appDir,
    ensure: async () => {
      if (!appDataOk) return { ok: false, problem: 'not-writable' };
      await mkdir(appDir, { recursive: true });
      return { ok: true, dir: appDir };
    },
    check: async () => (appDataOk ? { ok: true, dir: appDir } : { ok: false, problem: 'not-writable' }),
  };
  const stored = new Set(options.stored ?? []);
  if (typeof options.vault === 'function' && appDataOk) await mkdir(appDir, { recursive: true });
  const app = { slug, outDir: out };
  const vault = (typeof options.vault === 'function' ? options.vault(appDir) : options.vault) ?? {
    names: async (): Promise<ReadonlySet<string>> => {
      if (options.brokenVault === true) throw new Error('vault unreadable');
      return new Set(stored);
    },
    namesFor: async (_key: string): Promise<ReadonlySet<string>> => {
      if (options.brokenVault === true) throw new Error('vault unreadable');
      return new Set(stored);
    },
  };
  const records = createInstallRecords({ appData });
  const autoAddStore = createAutoAddStore({ appData });
  const clock = { t: 1_000_000 };
  const installer = createPowerInstaller({
    locate: async () => ({ slug: app.slug, outDir: app.outDir, legacy: false, ...(options.applicationKey === undefined ? {} : { applicationKey: options.applicationKey }) }),
    cwd: ws,
    home,
    appData,
    vault,
    records,
    autoAdd: autoAddStore,
    now: () => clock.t,
    ...(options.fsOps === undefined ? {} : { fsOps: options.fsOps }),
  });
  return {
    base, home, ws, out, appDir, slug, app, vault,
    kiroGlobal: join(home, '.kiro'),
    kiroProject: join(ws, '.kiro'),
    installer, records, autoAddStore, stored, clock,
    cleanup: () => removeDir(base),
  };
}

/** Preview then install with the id and path of the preview. */
export async function fullInstall(h: Harness, scope: InstallScope, autoAdd?: boolean) {
  const preview = await h.installer.preview({ scope, ...(scope === 'project' ? { workspacePath: h.ws } : {}) });
  const result = await h.installer.install({ confirmationId: preview.confirmationId, kiroPath: preview.kiroPath, scope, ...(autoAdd === undefined ? {} : { autoAdd }) });
  return { preview, result };
}

/** `path:hex` of every file below `dir`, sorted. A missing folder gives []. */
export async function snapshotTree(dir: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (d: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory()) {
        found.push(`${p}/`);
        await walk(p);
      } else found.push(`${p}:${(await readFile(p)).toString('hex')}`);
    }
  };
  await walk(dir);
  return found.sort();
}

/** Writes `settings/mcp.json` under a `.kiro` folder. */
export async function writeSettings(kiroDir: string, content: string | Buffer): Promise<string> {
  const file = join(kiroDir, 'settings', 'mcp.json');
  await mkdir(join(kiroDir, 'settings'), { recursive: true });
  await writeFile(file, content);
  return file;
}

// ---- generators for the property tests --------------------------------------
import fc from 'fast-check';
import { createKeyProvider } from '../../src/studio/key-providers.js';
import { createSecretVault } from '../../src/studio/secret-vault.js';

/** A real vault with the `file` test key provider, stored in `dir` (a fake App_Data_Dir). */
export function realVaultIn(dir: string): SecretVault {
  const env = { DAEMONIZE_DATA_DIR: dir, DAEMONIZE_VAULT_KEY_PROVIDER: 'file', NODE_ENV: 'test' };
  return createSecretVault({
    appData: { dir, ensure: async () => ({ ok: true, dir }), check: async () => ({ ok: true, dir }) },
    keyProvider: createKeyProvider({ dataDir: dir, env }),
  });
}

export const scopeArb: fc.Arbitrary<InstallScope> = fc.constantFrom<InstallScope>('global', 'project');

const scalar = fc.oneof(fc.integer(), fc.string({ maxLength: 8 }), fc.boolean(), fc.constant(null));
const otherName = fc.stringMatching(/^[a-z][a-z0-9-]{1,10}$/).filter((n) => n !== SERVER);
export const otherServers = fc.dictionary(
  otherName,
  fc.record({ command: fc.string({ maxLength: 6 }), args: fc.array(fc.string({ maxLength: 4 }), { maxLength: 2 }) }),
  { maxKeys: 4 }
);
export const topKeys = fc.dictionary(fc.stringMatching(/^[a-z][a-zA-Z]{1,8}$/).filter((k) => k !== 'mcpServers'), scalar, { maxKeys: 3 });

export interface ConfigCase {
  top: Record<string, unknown>;
  /** undefined: the object has no `mcpServers` key. */
  servers: Record<string, unknown> | undefined;
  /** The configuration already holds an entry under our server name. */
  withOurs: boolean;
  indent: 0 | 2 | 4 | '\t';
  bom: boolean;
  newline: boolean;
}
export const configArb: fc.Arbitrary<ConfigCase> = fc.record({
  top: topKeys,
  servers: fc.option(otherServers, { nil: undefined }),
  withOurs: fc.boolean(),
  indent: fc.constantFrom<0 | 2 | 4 | '\t'>(0, 2, 4, '\t'),
  bom: fc.boolean(),
  newline: fc.boolean(),
});

/** Text of a valid Target_Config for `c`, with its own whitespace and key order. */
export function renderConfig(c: ConfigCase): string {
  const root: Record<string, unknown> = { ...c.top };
  if (c.servers !== undefined || c.withOurs) root.mcpServers = { ...(c.servers ?? {}), ...(c.withOurs ? { [SERVER]: { command: 'old' } } : {}) };
  return (c.bom ? '\uFEFF' : '') + JSON.stringify(root, null, c.indent) + (c.newline ? '\n' : '');
}

export const kiroDirOf = (h: Harness, scope: InstallScope): string => (scope === 'global' ? h.kiroGlobal : h.kiroProject);
export const mcpPathOf = (h: Harness, scope: InstallScope): string => join(kiroDirOf(h, scope), 'settings', 'mcp.json');
export const skillDirOf = (h: Harness, scope: InstallScope): string => join(kiroDirOf(h, scope), 'skills', SERVER);
export const previewRequest = (h: Harness, scope: InstallScope) => ({ scope, ...(scope === 'project' ? { workspacePath: h.ws } : {}) });

/** Runs `body` with a fresh fake-home harness and always cleans it up. */
export async function withHarness<T>(body: (h: Harness) => Promise<T>, options?: HarnessOptions): Promise<T> {
  const h = await createHarness(options);
  try {
    return await body(h);
  } finally {
    await h.cleanup();
  }
}

/** Bytes of a file, or undefined when it does not exist. */
export async function readIfThere(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path);
  } catch {
    return undefined;
  }
}

// ---- Kiro Power mode fixture (studio-kiro-power-install, G0) ----------------
import { homedir } from 'node:os';
import { resolve, sep } from 'node:path';
import fsPromises from 'node:fs/promises';
import { defaultFsOps } from '../../src/studio/power-fs.js';

/** A temp home with `.kiro/powers` files. Nothing here is the real `~/.kiro`. */
export interface PowerHome {
  home: string;
  kiro: string;
  powers: string;
  userAdded: string;
  installed: string;
  installedDir: string;
  cleanup(): Promise<void>;
}

export interface PowerHomeOptions {
  /** Written as registries/user-added.json (object is serialized, string is written as is). */
  userAdded?: unknown;
  /** Written as installed.json. */
  installed?: unknown;
  /** Folders created under `powers/installed/<name>/` with a POWER.md in each. */
  installedNames?: string[];
}

const asText = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v, null, 2) + '\n');

export async function createPowerHome(options: PowerHomeOptions = {}): Promise<PowerHome> {
  const base = await mkdtemp(join(tmpdir(), 'power-home-'));
  const home = join(base, 'home');
  const kiro = join(home, '.kiro');
  const powers = join(kiro, 'powers');
  const userAdded = join(powers, 'registries', 'user-added.json');
  const installed = join(powers, 'installed.json');
  const installedDir = join(powers, 'installed');
  await mkdir(home, { recursive: true });
  if (options.userAdded !== undefined) {
    await mkdir(join(powers, 'registries'), { recursive: true });
    await writeFile(userAdded, asText(options.userAdded));
  }
  if (options.installed !== undefined) {
    await mkdir(powers, { recursive: true });
    await writeFile(installed, asText(options.installed));
  }
  for (const name of options.installedNames ?? []) {
    await mkdir(join(installedDir, name), { recursive: true });
    await writeFile(join(installedDir, name, 'POWER.md'), `---\nname: ${name}\n---\n`);
  }
  return { home, kiro, powers, userAdded, installed, installedDir, cleanup: () => removeDir(base) };
}

/** Runs `body` with a fresh temp home and always removes it. */
export async function withPowerHome<T>(body: (h: PowerHome) => Promise<T>, options?: PowerHomeOptions): Promise<T> {
  const h = await createPowerHome(options);
  try {
    return await body(h);
  } finally {
    await h.cleanup();
  }
}

// -- documents with random extra fields
const extraKey = fc.stringMatching(/^x[A-Za-z]{2,8}$/);
// Written to a file and read back: JSON turns -0 into 0, so the generated value is the one JSON keeps
const jsonValue = fc.jsonValue({ maxDepth: 2 }).map((value) => JSON.parse(JSON.stringify(value)) as typeof value);
export const extraFields: fc.Arbitrary<Record<string, unknown>> = fc.dictionary(extraKey, jsonValue, { maxKeys: 4 });
const powerName = fc.stringMatching(/^[a-z][a-z0-9-]{1,12}$/);

/** An entry of `user-added.json` for another Power, with extra fields that must survive a merge. */
export const otherRegistryEntry: fc.Arbitrary<Record<string, unknown>> = fc
  .record({
    name: powerName,
    description: fc.string({ maxLength: 20 }),
    source: fc.record({ type: fc.constant('local'), path: fc.string({ minLength: 1, maxLength: 20 }) }),
    extra: extraFields,
  })
  .map(({ extra, ...known }) => ({ ...extra, ...known }));

/** A valid `user-added.json` document with random top-level and entry extra fields. */
export const userAddedDoc: fc.Arbitrary<Record<string, unknown>> = fc
  .record({ powers: fc.array(otherRegistryEntry, { maxLength: 4 }), extra: extraFields })
  .map(({ extra, powers }) => ({ ...extra, powers: uniqueByName(powers) }));

/** A valid `installed.json` document with random extra fields. */
export const installedDoc: fc.Arbitrary<Record<string, unknown>> = fc
  .record({
    version: fc.constantFrom('1.0.0', '1.1.0'),
    entries: fc.array(fc.record({ name: powerName, registryId: powerName, extra: extraFields }), { maxLength: 4 }),
    dismissedAutoInstalls: fc.array(powerName, { maxLength: 3 }),
    extra: extraFields,
  })
  .map(({ extra, entries, ...known }) => ({
    ...extra,
    ...known,
    installedPowers: uniqueByName(entries.map(({ extra: e, ...k }) => ({ ...e, ...k }))),
  }));

function uniqueByName<T extends Record<string, unknown>>(items: T[]): T[] {
  const seen = new Set<unknown>();
  return items.filter((i) => (seen.has(i.name) ? false : (seen.add(i.name), true)));
}

// -- Compiled_Folder builder
/** Secret-like text made at run time, so no literal looks like a token. At least 8 characters. */
export const secretValue: fc.Arbitrary<string> = fc.stringMatching(/^[A-Za-z0-9]{12,24}$/);
export const secretEnvName: fc.Arbitrary<string> = fc.constantFrom(
  'DAEMONIZE_SECRET_PASSWORD',
  'DAEMONIZE_MODEL_API_KEY',
  'OTHER_TOKEN',
  'SERVICE_PASSWORD',
  'SOME_API_KEY'
);

/** Names Kiro must never receive from a Compiled_Folder. */
export const DENY_LISTED_NAMES = ['.env', '.daemonize', 'vault.json', 'vault.key', 'saved-logins.json', 'logins.json'] as const;

export interface CompiledFolderOptions {
  slug?: string;
  /** Secret-named env entries, written as literal values. Default: three generated values. */
  env?: Record<string, string>;
  /** Also create the deny-listed files and folders. Default true. */
  denyListed?: boolean;
  /** Also create links under `skills/` (skipped quietly where the OS refuses links). Default true. */
  links?: boolean;
  /** Extra files, relative path to text. */
  files?: Record<string, string>;
}

export interface CompiledFolder {
  dir: string;
  slug: string;
  env: Record<string, string>;
  /** Relative paths of the deny-listed entries that were created. */
  denied: string[];
  /** Relative paths of the links that were created. */
  links: string[];
  cleanup(): Promise<void>;
}

export function randomSecret(length = 16): string {
  const chars = Array.from({ length: 36 }, (_, i) => i.toString(36)).join('') + Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)).join('');
  let out = '';
  for (let i = 0; i < Math.max(8, length); i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export async function createCompiledFolder(options: CompiledFolderOptions = {}): Promise<CompiledFolder> {
  const slug = options.slug ?? SERVER;
  const base = await mkdtemp(join(tmpdir(), 'power-cf-'));
  const dir = join(base, slug);
  const env = options.env ?? {
    DAEMONIZE_SECRET_PASSWORD: randomSecret(),
    DAEMONIZE_MODEL_API_KEY: randomSecret(),
    OTHER_TOKEN: randomSecret(),
  };
  await writeCompiledOutput(dir, slug);
  const mcp = JSON.parse(await readFile(join(dir, 'mcp.json'), 'utf-8')) as { mcpServers: Record<string, { env: Record<string, string> }> };
  mcp.mcpServers[slug]!.env = { ...env, DAEMONIZE_MODE: 'heal' };
  await writeFile(join(dir, 'mcp.json'), JSON.stringify(mcp));
  await writeFile(join(dir, 'POWER.md'), `---\nname: ${slug}\n---\nUse the tools.\n`);
  const denied: string[] = [];
  if (options.denyListed !== false) {
    for (const name of DENY_LISTED_NAMES) {
      if (name === '.daemonize') {
        await mkdir(join(dir, name), { recursive: true });
        await writeFile(join(dir, name, 'state.json'), '{}');
      } else await writeFile(join(dir, name), randomSecret());
      denied.push(name);
    }
  }
  const links: string[] = [];
  if (options.links !== false) {
    try {
      const target = join(base, 'link-target.txt');
      await writeFile(target, 'outside');
      await symlink(target, join(dir, 'skills', slug, 'linked.md'), 'file');
      links.push(join('skills', slug, 'linked.md'));
    } catch {
      // Links need a privilege on some systems; the test then has none to check.
    }
  }
  for (const [rel, text] of Object.entries(options.files ?? {})) {
    await mkdir(join(dir, rel, '..'), { recursive: true });
    await writeFile(join(dir, rel), text);
  }
  return { dir, slug, env, denied, links, cleanup: () => removeDir(base) };
}
import { symlink } from 'node:fs/promises';

// -- fsOps that fails at step N
export interface FailingFsOps {
  fsOps: FsOps;
  /** How many mutating calls were made so far (a failed one counts). */
  readonly calls: number;
  /** Log of `<op> <path>` for every call. */
  readonly log: string[];
}

/**
 * Wraps `inner` so the mutating call number `failAt` (1-based, among writeFile, rename, rm, mkdir, rmdir) throws.
 * `failAt` undefined or 0: never fails, which counts the steps M of a run.
 * `keepFailing`: every call from `failAt` on throws too (a disk that stays broken).
 */
export function failingFsOps(failAt?: number, options: { keepFailing?: boolean; inner?: FsOps } = {}): FailingFsOps {
  const inner = options.inner ?? defaultFsOps;
  const log: string[] = [];
  let calls = 0;
  const step = <A extends unknown[], R>(name: string, fn: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
    calls += 1;
    log.push(`${name} ${String(a[0])}`);
    if (failAt !== undefined && failAt > 0 && (calls === failAt || (options.keepFailing === true && calls > failAt))) {
      throw Object.assign(new Error(`injected failure at step ${calls} (${name})`), { code: 'EIO' });
    }
    return fn(...a);
  };
  const fsOps: FsOps = {
    readFile: (p) => inner.readFile(p),
    readdir: (p) => inner.readdir(p),
    writeFile: step('writeFile', inner.writeFile),
    rename: step('rename', inner.rename),
    rm: step('rm', inner.rm),
    mkdir: step('mkdir', inner.mkdir),
    rmdir: step('rmdir', inner.rmdir),
  };
  return { fsOps, get calls() { return calls; }, log };
}

// -- record store that can fail
export interface FailingRecords {
  records: InstallRecords;
  failures: { list: boolean; put: boolean; delete: boolean };
}

/** Wraps a store. Set `failures.put = true` and the next calls of `put` throw. */
export function failingRecords(inner: InstallRecords): FailingRecords {
  const failures = { list: false, put: false, delete: false };
  const records: InstallRecords = {
    list: async () => {
      if (failures.list) throw new Error('records unreadable');
      return inner.list();
    },
    put: async (r) => {
      if (failures.put) throw new Error('records not writable');
      return inner.put(r);
    },
    delete: async (slug, scope) => {
      if (failures.delete) throw new Error('records not writable');
      return inner.delete(slug, scope);
    },
  };
  return { records, failures };
}

// -- guard for the real ~/.kiro
const realKiro = (): string => resolve(homedir(), '.kiro');
export const touchesRealKiro = (path: unknown): boolean => {
  if (typeof path !== 'string' && !(path instanceof URL)) return false;
  const p = resolve(typeof path === 'string' ? path : path.pathname);
  const root = realKiro();
  const norm = (s: string): string => (process.platform === 'win32' ? s.toLowerCase() : s);
  return norm(p) === norm(root) || norm(p).startsWith(norm(root + sep));
};

export interface RealKiroGuard {
  /** Paths that were touched. Empty when the test stayed in its temp folders. */
  readonly violations: string[];
  /** Throws when something touched the real `~/.kiro`. */
  assertClean(): void;
  uninstall(): void;
}

const GUARDED = ['readFile', 'writeFile', 'appendFile', 'mkdir', 'rm', 'rmdir', 'rename', 'copyFile', 'unlink', 'readdir', 'stat', 'lstat', 'open', 'cp', 'symlink'] as const;

/**
 * Patches the default `node:fs/promises` object so a call that touches `~/.kiro` (first or second path argument)
 * throws at once and is recorded. Call `assertClean()` and `uninstall()` in `afterEach`.
 * It covers code that reaches fs by `import fsp from 'node:fs/promises'` or `fs.promises`; wrap an `fsOps` with
 * `guardedFsOps` as well.
 */
export function installRealKiroGuard(): RealKiroGuard {
  const target = fsPromises as unknown as Record<string, (...a: unknown[]) => unknown>;
  const originals = new Map<string, (...a: unknown[]) => unknown>();
  const violations: string[] = [];
  for (const name of GUARDED) {
    const original = target[name];
    if (typeof original !== 'function') continue;
    originals.set(name, original);
    target[name] = function (this: unknown, ...args: unknown[]) {
      for (const a of args.slice(0, 2)) {
        if (touchesRealKiro(a)) {
          const text = `${name} ${String(a)}`;
          violations.push(text);
          throw new Error(`test touched the real ~/.kiro: ${text}`);
        }
      }
      return original.apply(this, args);
    };
  }
  return {
    violations,
    assertClean() {
      if (violations.length > 0) throw new Error(`test touched the real ~/.kiro: ${violations.join('; ')}`);
    },
    uninstall() {
      for (const [name, original] of originals) target[name] = original;
    },
  };
}

/** An `fsOps` that throws when asked about the real `~/.kiro`. */
export function guardedFsOps(inner: FsOps = defaultFsOps): FsOps {
  const check = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => (...a: A): Promise<R> => {
    for (const x of a.slice(0, 2)) if (touchesRealKiro(x)) return Promise.reject(new Error(`test touched the real ~/.kiro: ${String(x)}`));
    return fn(...a);
  };
  return {
    readFile: check(inner.readFile),
    writeFile: check(inner.writeFile),
    rename: check(inner.rename),
    rm: check(inner.rm),
    mkdir: check(inner.mkdir),
    rmdir: check(inner.rmdir),
    readdir: check(inner.readdir),
  };
}
