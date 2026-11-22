/**
 * Kiro Power mode engine: plan, preview, perform (with the exclusive-mode switch), remove and setApproval.
 * Registers the Compiled_Folder as a local Kiro Power: one entry in `powers/registries/user-added.json`, one in
 * `powers/installed.json`, and a small sanitized copy in `powers/installed/<name>/`. Reads in `plan`, writes only in
 * `perform`, `remove` and `setApproval`, always through one all-or-nothing transaction. See design "6. Power mode engine".
 */
import { lstat, readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import {
  PowerError,
  type ActiveApplication,
  type PowerBackupPlan,
  type PowerFilePlan,
  type PowerNotice,
  type PowerPreview,
} from './contracts.js';
import type { InstallRecord, InstallRecords, PowerRecordPart } from './install-records.js';
import { checkTargets, confineKiro, confinePowersFolder, confineRecordRoot, pathExists, sameFold } from './kiro-confine.js';
import { APPROVAL_TIMEOUT_MS, secretPlaceholders, type ServerEntry } from './mcp-snippet.js';
import {
  POWER_APPROVAL_FAILED,
  POWER_APPROVAL_NO_INSTALL,
  POWER_CHANGED_WHILE_WRITING,
  POWER_FOREIGN_NEEDS_CONFIRM,
  POWER_KIRO_OUTSIDE,
  POWER_NAME_INVALID,
  POWER_NAME_TAKEN,
  POWER_NOTHING_TO_REMOVE,
  POWER_NOTICE_ADOPTS_EXISTING,
  POWER_NOTICE_KIRO_MISSING,
  POWER_NOTICE_POWERS_FOLDER_CREATED,
  POWER_NOTICE_PROJECT_COPY_REMAINS,
  POWER_NOTICE_REMOVES_DIRECT,
  POWER_NOTICE_REPLACES_FOREIGN,
  POWER_PLAIN_SECRET,
  POWER_REMOVE_FAILED_POWER,
  POWER_SETTINGS_UNREADABLE,
  POWER_WRITE_FAILED,
  powerFileNotText,
  powerFileTooLarge,
  powerFileWrongShape,
} from './messages/power.js';
import { sha256 } from './power-config.js';
import { buildPowerCopy, findPlainEnvSecrets } from './power-copy.js';
import { beginTransaction, defaultFsOps, inside, realDeepest, type FsOps, type Transaction } from './power-fs.js';
import {
  emptyInstalled,
  emptyRegistry,
  isWithinKiroCap,
  parseInstalled,
  parseRegistry,
  removeInstalledEntry,
  removeRegistryEntry,
  sameDocument,
  serializeKiroJson,
  upsertInstalledEntry,
  upsertRegistryEntry,
  type KiroFileReason,
  type ParsedKiroFile,
} from './power-registry.js';

type Doc = Record<string, unknown>;

/** The compiled tool as the installer read it (placeholders only, no value). */
export interface PowerSource {
  slug: string;
  applicationKey?: string;
  outDir: string;
  entry: ServerEntry;
  /** Sorted Secret_Names the tool needs. */
  required: string[];
  /** Secret_Names with no stored value. */
  missing: string[];
  sourceSchema?: string;
}

export interface PowerPaths {
  kiro: string;
  powers: string;
  registry: string;
  registryBak: string;
  installed: string;
  installedBak: string;
  /** `powers/installed/<name>` */
  folder: string;
}

const NAME_RULE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Every path Power mode touches for `name`, below the (real) `.kiro` folder. The name must be validated first. */
export function powerPaths(realKiro: string, name: string): PowerPaths {
  const powers = join(realKiro, 'powers');
  const registry = join(powers, 'registries', 'user-added.json');
  const installed = join(powers, 'installed.json');
  return {
    kiro: realKiro,
    powers,
    registry,
    registryBak: `${registry}.bak`,
    installed,
    installedBak: `${installed}.bak`,
    folder: join(powers, 'installed', name),
  };
}

export interface BackupPlan {
  /** Absolute path of the `.bak`. */
  path: string;
  /** False when the file does not exist, nothing is written to it, or the backup already exists. */
  willWrite: boolean;
}

export interface KiroFilePlan {
  before?: Buffer;
  doc: Doc;
  next: Doc;
  write: boolean;
  create: boolean;
  backup: BackupPlan;
}

export interface CopyPlanFile {
  abs: string;
  rel: string;
  bytes: Buffer;
  existing?: Buffer;
  outcome: 'create' | 'replace' | 'same';
}

export interface PowerModePlan {
  slug: string;
  paths: PowerPaths;
  /** `<real home>/.kiro`, the path stored in the record and shown to the user. */
  kiroPath: string;
  /** `source.path` this install writes: the Compiled_Folder. */
  compiledPath: string;
  source: PowerSource;
  registry: KiroFilePlan;
  installed: KiroFilePlan;
  copy: CopyPlanFile[];
  /** Files of the previous Power record that the new copy no longer has. */
  staleOwned: string[];
  /** Entry with this name that no record of Daemonize owns. `sourcePath` is '' when the entry names none. */
  foreign?: { sourcePath: string };
  /** The Direct record of the same (slug, global) to remove. */
  switchFrom?: InstallRecord;
  projectCopyRemains: boolean;
  /** Folders this install would create, deepest first. */
  newDirs: string[];
  alreadyInstalled: boolean;
  /** SHA-256 of the two Kiro files as the plan read them (absent: file did not exist). */
  baseHashes: { registry?: string; installed?: string };
  /** The previous Power record of (slug, global), if any. */
  priorPower?: InstallRecord;
}

/**
 * The Direct removal, extracted from `StudioPowerInstaller.remove` so the switch and `remove` share it. It queues
 * operations on `tx` and returns the paths it will remove. `record` is the Direct record to remove.
 */
export type DirectRemover = (record: InstallRecord, tx: Transaction) => Promise<string[]>;

export interface PowerModeDeps {
  /** The account's home folder (not yet resolved to its real path). */
  home: string;
  records: InstallRecords;
  fsOps?: FsOps;
  /** Clock, milliseconds. Default `Date.now`. */
  now?: () => number;
  removeDirect: DirectRemover;
}

export interface PlanOptions {
  /**
   * `source.path` of the foreign entry the user confirmed, `'any'` (preview only: build the notice) or `false`.
   * Compare the confirmation's `foreign` with `plan.foreign.sourcePath` using `!== undefined`: it may be ''.
   */
  allowForeign: string | false;
  /** False for auto-update: a foreign entry is then always refused. */
  interactive: boolean;
}

export type PowerPreviewPart = Omit<PowerPreview, 'confirmationId' | 'scope' | 'kiroPath' | 'serverName'>;

const isObject = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);
const sortedKeys = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sortedKeys) : isObject(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortedKeys(v[k])])) : v;
const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(sortedKeys(a)) === JSON.stringify(sortedKeys(b));
const posix = (rel: string): string => rel.split(sep).join('/');
const relKiro = (kiro: string, abs: string): string => posix(relative(kiro, abs));
const bySame = (a: string) => (b: string): boolean => sameFold(a, b);
const COPY_READ_CAP = 16 * 1024 * 1024;

function wrongFile(rel: string, reason: KiroFileReason): PowerError {
  return new PowerError(409, reason === 'json' ? powerFileNotText(rel) : powerFileWrongShape(rel));
}

/** Bytes of a Kiro file, or undefined when absent. Over 2 MiB or unreadable is a refusal. Never follows a link (checked before). */
async function readKiroFile(path: string, rel: string): Promise<Buffer | undefined> {
  const info = await lstat(path).catch(() => undefined);
  if (info === undefined) return undefined;
  if (!info.isFile()) throw new PowerError(409, POWER_SETTINGS_UNREADABLE);
  if (!isWithinKiroCap(info.size)) throw new PowerError(409, powerFileTooLarge(rel));
  try {
    return await readFile(path);
  } catch {
    throw new PowerError(409, POWER_SETTINGS_UNREADABLE);
  }
}

const hashOf = (bytes: Buffer | undefined): string | undefined => (bytes === undefined ? undefined : sha256(bytes));

function backupPlan(path: string, before: Buffer | undefined, write: boolean, bakExists: boolean): BackupPlan {
  return { path, willWrite: before !== undefined && write && !bakExists };
}

export class PowerModeEngine {
  private readonly fsOps: FsOps;
  private readonly now: () => number;

  constructor(private readonly deps: PowerModeDeps) {
    this.fsOps = deps.fsOps ?? defaultFsOps;
    this.now = deps.now ?? Date.now;
  }

  // ---- plan --------------------------------------------------------------------------------------------------

  /** Reads only. Validates, confines, parses both Kiro files and builds the next documents and the copy. */
  async plan(app: ActiveApplication, source: PowerSource, opts: PlanOptions): Promise<PowerModePlan> {
    const slug = source.slug;
    // 1. name
    if (!NAME_RULE.test(slug)) throw new PowerError(400, POWER_NAME_INVALID);
    // 2. confinement
    const realHome = await realDeepest(this.deps.home);
    const realKiro = await confineKiro(realHome, join(realHome, '.kiro'));
    const realPowers = await confinePowersFolder(realKiro);
    const paths = powerPaths(realKiro, slug);
    const kiroFiles = [paths.registry, paths.registryBak, paths.installed, paths.installedBak];
    await checkTargets(realPowers, kiroFiles, { walkParents: true, linkDirs: [paths.folder] });

    // 3. read both Kiro files
    const registryRel = relKiro(realKiro, paths.registry);
    const installedRel = relKiro(realKiro, paths.installed);
    const registryBytes = await readKiroFile(paths.registry, registryRel);
    const installedBytes = await readKiroFile(paths.installed, installedRel);
    const registryDoc = this.parseDoc(registryBytes, parseRegistry, registryRel, emptyRegistry);
    const installedDoc = this.parseDoc(installedBytes, parseInstalled, installedRel, emptyInstalled);

    const records = await this.deps.records.list().catch(() => [] as InstallRecord[]);
    const priorPower = records.find((r) => r.slug === slug && r.scope === 'global' && r.mode === 'power');
    const directGlobal = records.find((r) => r.slug === slug && r.scope === 'global' && r.mode !== 'power');
    const directProject = records.find((r) => r.slug === slug && r.scope === 'project' && r.mode !== 'power');

    // 4. name collision
    const installedList = Array.isArray(installedDoc.installedPowers) ? (installedDoc.installedPowers as unknown[]) : [];
    const named = installedList.filter((i): i is Doc => isObject(i) && i.name === slug);
    if (named.some((i) => i.registryId !== 'user-added')) throw new PowerError(409, POWER_NAME_TAKEN);
    const folderExists = await pathExists(paths.folder);
    if (folderExists && named.length === 0 && priorPower === undefined) throw new PowerError(409, POWER_NAME_TAKEN);

    // 5. ownership
    const registryList = Array.isArray(registryDoc.powers) ? (registryDoc.powers as unknown[]) : [];
    const existingEntry = registryList.find((p): p is Doc => isObject(p) && p.name === slug);
    let foreign: { sourcePath: string } | undefined;
    if (existingEntry !== undefined && priorPower === undefined) {
      const path = isObject(existingEntry.source) ? existingEntry.source.path : undefined;
      foreign = { sourcePath: typeof path === 'string' ? path : '' };
      const confirmed = opts.allowForeign === 'any' || (opts.interactive && opts.allowForeign === foreign.sourcePath);
      if (!confirmed) throw new PowerError(409, POWER_FOREIGN_NEEDS_CONFIRM);
    }

    // 6. the copy, and the plain-secret check
    const copy = await buildPowerCopy({
      outDir: source.outDir,
      slug,
      entry: source.entry,
      ...(source.sourceSchema === undefined ? {} : { sourceSchema: source.sourceSchema }),
    });
    const plain = findPlainEnvSecrets(copy.config);
    if (plain.length > 0) throw new PowerError(409, POWER_PLAIN_SECRET(plain[0] as string));
    const copyAbs = copy.files.map((f) => join(paths.folder, ...f.rel.split('/')));
    const stale = (priorPower?.written ?? []).filter(
      (w) => inside(w, paths.folder) && !sameFold(w, paths.folder) && !copyAbs.some(bySame(w))
    );
    await checkTargets(realPowers, [...copyAbs, ...stale], { walkParents: true, linkDirs: [paths.folder] });
    const copyPlan: CopyPlanFile[] = [];
    for (const [index, file] of copy.files.entries()) {
      const abs = copyAbs[index] as string;
      const info = await lstat(abs).catch(() => undefined);
      let existing: Buffer | undefined;
      if (info !== undefined && info.size <= COPY_READ_CAP) existing = await readFile(abs).catch(() => undefined);
      const outcome: CopyPlanFile['outcome'] =
        info === undefined ? 'create' : existing !== undefined && existing.equals(file.bytes) ? 'same' : 'replace';
      copyPlan.push({ abs, rel: file.rel, bytes: file.bytes, ...(existing === undefined ? {} : { existing }), outcome });
    }
    const staleOwned: string[] = [];
    for (const path of stale) if ((await lstat(path).catch(() => undefined)) !== undefined) staleOwned.push(path);

    // 7. next documents
    const compiledPath = resolve(source.outDir);
    const registryNext = upsertRegistryEntry(registryDoc, { name: slug, compiledPath }).root;
    const installedNext = upsertInstalledEntry(installedDoc, slug);
    const registryWrite = !sameDocument(registryDoc, registryNext);
    const installedWrite = !sameDocument(installedDoc, installedNext);
    const registryBak = await pathExists(paths.registryBak);
    const installedBak = await pathExists(paths.installedBak);
    const registry: KiroFilePlan = {
      ...(registryBytes === undefined ? {} : { before: registryBytes }),
      doc: registryDoc,
      next: registryNext,
      write: registryWrite,
      create: registryBytes === undefined,
      backup: backupPlan(paths.registryBak, registryBytes, registryWrite, registryBak),
    };
    const installed: KiroFilePlan = {
      ...(installedBytes === undefined ? {} : { before: installedBytes }),
      doc: installedDoc,
      next: installedNext,
      write: installedWrite,
      create: installedBytes === undefined,
      backup: backupPlan(paths.installedBak, installedBytes, installedWrite, installedBak),
    };

    const newDirs: string[] = [];
    for (const dir of [paths.folder, dirname(paths.folder), dirname(paths.registry), paths.powers, realKiro]) {
      if (!(await pathExists(dir))) newDirs.push(dir);
    }

    // 8 and 9
    const noFileChange =
      !registryWrite && !installedWrite && copyPlan.every((c) => c.outcome === 'same') && staleOwned.length === 0 && directGlobal === undefined;
    const alreadyInstalled = noFileChange && priorPower !== undefined;
    const baseHashes: PowerModePlan['baseHashes'] = {};
    const rh = hashOf(registryBytes);
    const ih = hashOf(installedBytes);
    if (rh !== undefined) baseHashes.registry = rh;
    if (ih !== undefined) baseHashes.installed = ih;
    return {
      slug,
      paths,
      kiroPath: join(realHome, '.kiro'),
      compiledPath,
      source,
      registry,
      installed,
      copy: copyPlan,
      staleOwned,
      ...(foreign === undefined ? {} : { foreign }),
      ...(directGlobal === undefined ? {} : { switchFrom: directGlobal }),
      projectCopyRemains: directProject !== undefined,
      newDirs,
      alreadyInstalled,
      baseHashes,
      ...(priorPower === undefined ? {} : { priorPower }),
    };
  }

  private parseDoc(bytes: Buffer | undefined, parse: (b: Buffer) => ParsedKiroFile, rel: string, empty: () => Doc): Doc {
    if (bytes === undefined) return empty();
    const parsed = parse(bytes);
    if (!parsed.ok) throw wrongFile(rel, parsed.reason);
    return parsed.root;
  }

  // ---- preview -----------------------------------------------------------------------------------------------

  /** Pure: no file access. Lists only the changes, sorted by path, with no path twice. */
  preview(plan: PowerModePlan): PowerPreviewPart {
    const kiro = plan.paths.kiro;
    const files = new Map<string, PowerFilePlan['outcome']>();
    if (plan.registry.write) files.set(relKiro(kiro, plan.paths.registry), plan.registry.create ? 'create' : 'merge');
    if (plan.installed.write) files.set(relKiro(kiro, plan.paths.installed), plan.installed.create ? 'create' : 'merge');
    for (const c of plan.copy) if (c.outcome !== 'same') files.set(relKiro(kiro, c.abs), c.outcome);
    for (const path of plan.staleOwned) files.set(relKiro(kiro, path), 'remove');
    if (plan.switchFrom !== undefined) {
      const direct = plan.switchFrom;
      for (const written of direct.written) {
        if (written.endsWith('.bak') || !inside(written, direct.kiroPath)) continue;
        files.set(posix(relative(direct.kiroPath, written)), 'remove');
      }
    }
    const list: PowerFilePlan[] = [...files.entries()]
      .map(([path, outcome]) => ({ path, outcome }))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

    const backups: PowerBackupPlan[] = [plan.registry, plan.installed].map((f) => ({
      path: relKiro(kiro, f.backup.path),
      willWrite: f.backup.willWrite,
    }));
    backups.sort((a, b) => (a.path < b.path ? -1 : 1));

    const notices: PowerNotice[] = [];
    const notice = (code: PowerNotice['code'], text: string): void => void notices.push({ code, text });
    const kiroMissing = plan.newDirs.some((d) => sameFold(d, plan.paths.kiro));
    if (kiroMissing) notice('kiro-missing', POWER_NOTICE_KIRO_MISSING);
    else if (plan.newDirs.some((d) => sameFold(d, plan.paths.powers))) notice('powers-folder-created', POWER_NOTICE_POWERS_FOLDER_CREATED);
    if (plan.foreign !== undefined) {
      const path = plan.foreign.sourcePath;
      notice('replaces-foreign', path === '' ? POWER_NOTICE_REPLACES_FOREIGN : `${POWER_NOTICE_REPLACES_FOREIGN} (${path})`);
    }
    if (plan.switchFrom !== undefined) notice('removes-direct', POWER_NOTICE_REMOVES_DIRECT);
    if (plan.projectCopyRemains) notice('project-copy-remains', POWER_NOTICE_PROJECT_COPY_REMAINS);
    if (list.length === 0 && !plan.alreadyInstalled) notice('adopts-existing', POWER_NOTICE_ADOPTS_EXISTING);

    return {
      mode: 'power',
      files: plan.alreadyInstalled ? [] : list,
      replacesEntry: plan.foreign !== undefined,
      placeholders: secretPlaceholders(plan.source.entry),
      missingSecrets: [...plan.source.missing],
      requiredSecrets: [...plan.source.required],
      backup: backups.some((b) => b.willWrite),
      backups,
      alreadyInstalled: plan.alreadyInstalled,
      notices,
      ...(plan.foreign === undefined ? {} : { replacedSourcePath: plan.foreign.sourcePath }),
    };
  }

  // ---- perform -----------------------------------------------------------------------------------------------

  /** Writes the plan: record first, then one transaction. Nothing is written when no file changes. */
  async perform(plan: PowerModePlan, app: ActiveApplication, ask: { ask: boolean; chosen: boolean }): Promise<{ written: string[]; changed: boolean }> {
    // 1. the two Kiro files must be as the plan saw them
    for (const [path, expected] of [
      [plan.paths.registry, plan.baseHashes.registry],
      [plan.paths.installed, plan.baseHashes.installed],
    ] as const) {
      let now: Buffer | undefined;
      try {
        now = await readKiroFile(path, relKiro(plan.paths.kiro, path));
      } catch {
        throw new PowerError(409, POWER_CHANGED_WHILE_WRITING);
      }
      if (hashOf(now) !== expected) throw new PowerError(409, POWER_CHANGED_WHILE_WRITING);
    }

    const prior = plan.priorPower;
    const registryBytes = plan.registry.write ? serializeKiroJson(plan.registry.next) : (plan.registry.before as Buffer);
    const installedBytes = plan.installed.write ? serializeKiroJson(plan.installed.next) : (plan.installed.before as Buffer);
    const filesChange =
      plan.registry.write ||
      plan.installed.write ||
      plan.copy.some((c) => c.outcome !== 'same') ||
      plan.staleOwned.length > 0 ||
      plan.switchFrom !== undefined;

    // 2. the record
    const registryBackup = (prior?.power?.registryBackup ?? false) || plan.registry.backup.willWrite;
    const installedBackup = (prior?.power?.installedBackup ?? false) || plan.installed.backup.willWrite;
    const part: PowerRecordPart = {
      compiledPath: plan.compiledPath,
      registrySha256: sha256(registryBytes),
      installedSha256: sha256(installedBytes),
      registryCreated: (prior?.power?.registryCreated ?? false) || plan.registry.create,
      installedCreated: (prior?.power?.installedCreated ?? false) || plan.installed.create,
      registryBackup,
      installedBackup,
    };
    const written = [plan.paths.registry, plan.paths.installed, ...plan.copy.map((c) => c.abs)];
    const record: InstallRecord = {
      slug: plan.slug,
      ...((app.applicationKey ?? plan.source.applicationKey) === undefined ? {} : { applicationKey: (app.applicationKey ?? plan.source.applicationKey) as string }),
      scope: 'global',
      kiroPath: plan.kiroPath,
      written: [...written, ...(registryBackup ? [plan.paths.registryBak] : []), ...(installedBackup ? [plan.paths.installedBak] : [])],
      skillDir: plan.paths.folder,
      configSha256: part.registrySha256,
      backup: registryBackup || installedBackup,
      installedAt: !filesChange && prior !== undefined ? prior.installedAt : new Date(this.now()).toISOString(),
      askBeforeChanges: ask.ask,
      ...(ask.chosen ? { askBeforeChangesChosen: true as const } : {}),
      mode: 'power',
      power: part,
    };

    // no file changes: no transaction, and the record only when it differs
    if (!filesChange) {
      if (prior === undefined || !sameValue(prior, record)) {
        try {
          await this.deps.records.put(record);
        } catch {
          throw new PowerError(500, POWER_WRITE_FAILED);
        }
        return { written, changed: false };
      }
      return { written, changed: false };
    }

    // 3. the record first, so a record whose files are absent (harmless) is never the other way round
    const previous = plan.switchFrom ?? prior;
    try {
      await this.deps.records.put(record);
    } catch {
      throw new PowerError(500, POWER_WRITE_FAILED);
    }

    // 4. one transaction
    try {
      const tx = beginTransaction(this.fsOps);
      if (plan.registry.backup.willWrite) tx.write(plan.registry.backup.path, plan.registry.before as Buffer);
      if (plan.installed.backup.willWrite) tx.write(plan.installed.backup.path, plan.installed.before as Buffer);
      if (plan.switchFrom !== undefined) await this.deps.removeDirect(plan.switchFrom, tx);
      for (const path of plan.staleOwned) tx.remove(path);
      for (const c of plan.copy) if (c.outcome !== 'same') tx.write(c.abs, c.bytes);
      if (plan.registry.write) tx.write(plan.paths.registry, registryBytes);
      if (plan.installed.write) tx.write(plan.paths.installed, installedBytes); // last
      await tx.commit();
    } catch (error) {
      // 5. the files are already put back by the transaction; put the previous record back
      if (previous === undefined) await this.deps.records.delete(plan.slug, 'global').catch(() => undefined);
      else await this.deps.records.put(previous).catch(() => undefined);
      if (error instanceof PowerError) throw error;
      throw new PowerError(500, POWER_WRITE_FAILED);
    }
    return { written, changed: true };
  }

  // ---- remove ------------------------------------------------------------------------------------------------

  /** Confines the record, then removes everything it owns in one transaction. */
  async remove(record: InstallRecord): Promise<{ removed: string[]; restored: string[]; kept: string[] }> {
    const tx = beginTransaction(this.fsOps);
    const { removed, restored, kept, rollback } = await this.queueRemove(record, tx);
    try {
      await tx.commit();
    } catch {
      await rollback();
      throw new PowerError(500, POWER_REMOVE_FAILED_POWER);
    }
    // The files are already done; a stale record is harmless because removal can be repeated
    await this.deps.records.delete(record.slug, record.scope).catch(() => undefined);
    return { removed, restored, kept };
  }

  /**
   * Confines the record and queues its removal on `tx` (no commit, the record itself untouched).
   * Used by `remove` and by the Direct-over-Power switch.
   *
   * Removals depend only on the set of Daemonize Power records still installed, never on their order:
   * - A Kiro file is shared by every Daemonize Power record of the same `.kiro` folder. "Daemonize created this file",
   *   "Daemonize wrote this .bak" and "unchanged since Daemonize wrote it" (the stored hash of ANY of those records
   *   equals the file) are properties of that whole group, not of one record.
   * - A record that is not the last one on the file only filters out its own entry. The file is never restored from a
   *   .bak then, because the .bak may hold the entry of a Power that was removed.
   * - The last record deletes the file (and the .bak Daemonize wrote) when Daemonize created it and it is now empty,
   *   restores the .bak when Daemonize did not create the file, and otherwise only filters. Both need an unchanged file.
   * - The flags and hashes of the removed record move to the records that remain. These record updates are made here,
   *   before the commit; the returned `rollback` puts them back when the commit fails.
   */
  async queueRemove(
    record: InstallRecord,
    tx: Transaction
  ): Promise<{ removed: string[]; restored: string[]; kept: string[]; rollback: () => Promise<void> }> {
    const { part, paths, realPowers } = await this.confine(record);
    const removed: string[] = [];
    const restored: string[] = [];
    const kept: string[] = [];

    const all = await this.deps.records.list().catch(() => [] as InstallRecord[]);
    const siblings = all.filter(
      (r) =>
        r.mode === 'power' &&
        r.power !== undefined &&
        r.scope === 'global' &&
        !(r.slug === record.slug && r.scope === record.scope) &&
        sameFold(r.kiroPath, record.kiroPath)
    );
    // what each sibling's part becomes, by slug
    const nextParts = new Map<string, PowerRecordPart>(siblings.map((s) => [s.slug, { ...(s.power as PowerRecordPart) }]));

    type Lineage = { sha: string; created: boolean; backup: boolean };
    const handle = async (
      kind: 'registry' | 'installed',
      file: string,
      bak: string,
      parse: (b: Buffer) => ParsedKiroFile,
      drop: (root: Doc) => { root: Doc; removed: boolean; kept?: 'source-changed' },
      empty: () => Doc
    ): Promise<void> => {
      const pick = (p: PowerRecordPart): Lineage =>
        kind === 'registry'
          ? { sha: p.registrySha256, created: p.registryCreated, backup: p.registryBackup }
          : { sha: p.installedSha256, created: p.installedCreated, backup: p.installedBackup };
      const group = [pick(part), ...siblings.map((s) => pick(s.power as PowerRecordPart))];
      const created = group.some((g) => g.created);
      const backupOurs = group.some((g) => g.backup);
      const last = siblings.length === 0;
      const transfer = (sha: string): void => {
        for (const next of nextParts.values()) {
          if (kind === 'registry') Object.assign(next, { registryCreated: created, registryBackup: backupOurs, registrySha256: sha });
          else Object.assign(next, { installedCreated: created, installedBackup: backupOurs, installedSha256: sha });
        }
      };

      const rel = relKiro(paths.kiro, file);
      const bytes = await readKiroFile(file, rel);
      if (bytes === undefined) return; // missing counts as removed
      const hash = sha256(bytes);
      const matches = group.some((g) => g.sha === hash);
      // A sibling keeps its own hash when the file was changed by someone else
      const siblingSha = (written: string): string => (matches ? written : hash);

      if (last && matches && backupOurs && !created && (await pathExists(bak))) {
        const bakBytes = await readKiroFile(bak, relKiro(paths.kiro, bak));
        if (bakBytes !== undefined) {
          tx.write(file, bakBytes);
          tx.remove(bak);
          restored.push(file);
          removed.push(file, bak);
          return;
        }
      }
      const parsed = parse(bytes);
      if (!parsed.ok) throw wrongFile(rel, parsed.reason);
      const result = drop(parsed.root);
      if (result.kept !== undefined) kept.push(file);
      if (!result.removed) {
        if (!last) transfer(siblingSha(hash));
        return;
      }
      if (last && created && matches && sameDocument(result.root, empty())) {
        tx.remove(file);
        if (backupOurs && (await pathExists(bak))) {
          tx.remove(bak);
          removed.push(bak);
        }
      } else {
        const out = serializeKiroJson(result.root);
        tx.write(file, out);
        if (!last) transfer(siblingSha(sha256(out)));
      }
      removed.push(file);
    };

    await handle('registry', paths.registry, paths.registryBak, parseRegistry,
      (root) => removeRegistryEntry(root, record.slug, part.compiledPath), emptyRegistry);
    await handle('installed', paths.installed, paths.installedBak, parseInstalled,
      (root) => removeInstalledEntry(root, record.slug), emptyInstalled);

    const folderInfo = await lstat(paths.folder).catch(() => undefined);
    if (folderInfo !== undefined && !folderInfo.isSymbolicLink() && sameFold(paths.folder, join(realPowers, 'installed', record.slug))) {
      tx.removeDirAside(paths.folder);
      removed.push(paths.folder);
    } else if (folderInfo?.isSymbolicLink() === true) {
      throw new PowerError(409, POWER_KIRO_OUTSIDE);
    }

    // The records that remain take over the flags and hashes. Record first, as `perform` does.
    const changed: InstallRecord[] = [];
    const rollback = async (): Promise<void> => {
      for (const prev of changed.reverse()) await this.deps.records.put(prev).catch(() => undefined);
    };
    for (const sibling of siblings) {
      const next = nextParts.get(sibling.slug) as PowerRecordPart;
      const written = [...sibling.written];
      for (const [flag, bak] of [[next.registryBackup, paths.registryBak], [next.installedBackup, paths.installedBak]] as const) {
        if (flag && !written.some(bySame(bak))) written.push(bak);
      }
      const updated: InstallRecord = { ...sibling, power: next, written, backup: sibling.backup || next.registryBackup || next.installedBackup };
      if (sameValue(updated, sibling)) continue;
      try {
        await this.deps.records.put(updated);
        changed.push(sibling);
      } catch {
        await rollback();
        throw new PowerError(500, POWER_REMOVE_FAILED_POWER);
      }
    }

    return { removed, restored, kept, rollback };
  }

  // ---- setApproval -------------------------------------------------------------------------------------------

  /** Rewrites the two approval settings in `installed/<name>/mcp.json` only, then stores the record. */
  async setApproval(record: InstallRecord, value: boolean): Promise<void> {
    const { paths } = await this.confine(record);
    const mcp = join(paths.folder, 'mcp.json');
    const info = await lstat(mcp).catch(() => undefined);
    if (info === undefined || !info.isFile()) throw new PowerError(409, POWER_APPROVAL_NO_INSTALL);
    const bytes = await readFile(mcp);
    let root: unknown;
    try {
      root = JSON.parse(bytes.toString('utf-8').replace(/^\uFEFF/, ''));
    } catch {
      throw new PowerError(409, POWER_APPROVAL_NO_INSTALL);
    }
    const servers = isObject(root) ? root.mcpServers : undefined;
    const current = isObject(servers) && Object.prototype.hasOwnProperty.call(servers, record.slug) ? servers[record.slug] : undefined;
    if (!isObject(root) || !isObject(servers) || !isObject(current)) throw new PowerError(409, POWER_APPROVAL_NO_INSTALL);
    const env: Doc = isObject(current.env) ? { ...current.env } : {};
    env.DAEMONIZE_ASK_BEFORE_CHANGES = value ? 'true' : 'false';
    if (value) env.DAEMONIZE_APPROVAL_TIMEOUT_MS = APPROVAL_TIMEOUT_MS;
    else delete env.DAEMONIZE_APPROVAL_TIMEOUT_MS;
    const next = Buffer.from(JSON.stringify({ ...root, mcpServers: { ...servers, [record.slug]: { ...current, env } } }, null, 2) + '\n', 'utf-8');

    const changed = !next.equals(bytes);
    if (changed) {
      const tx = beginTransaction(this.fsOps);
      tx.write(mcp, next);
      try {
        await tx.commit();
      } catch {
        throw new PowerError(500, POWER_APPROVAL_FAILED);
      }
    }
    try {
      await this.deps.records.put({ ...record, askBeforeChanges: value, askBeforeChangesChosen: true });
    } catch {
      if (changed) {
        const undo = beginTransaction(this.fsOps);
        undo.write(mcp, bytes);
        await undo.commit().catch(() => undefined);
      }
      throw new PowerError(500, POWER_APPROVAL_FAILED);
    }
  }

  // ---- shared ------------------------------------------------------------------------------------------------

  /** Re-checks everything a Power record names before a removal or an approval change. */
  private async confine(record: InstallRecord): Promise<{ part: PowerRecordPart; paths: PowerPaths; realPowers: string }> {
    const part = record.mode === 'power' ? record.power : undefined;
    if (part === undefined) throw new PowerError(409, POWER_NOTHING_TO_REMOVE);
    if (!NAME_RULE.test(record.slug)) throw new PowerError(409, POWER_KIRO_OUTSIDE);
    const realKiro = await confineRecordRoot(record, this.deps.home);
    const realPowers = await confinePowersFolder(realKiro);
    const paths = powerPaths(realKiro, record.slug);
    if (!sameFold(paths.folder, record.skillDir) && !sameFold(join(record.kiroPath, 'powers', 'installed', record.slug), record.skillDir)) {
      throw new PowerError(409, POWER_KIRO_OUTSIDE);
    }
    await checkTargets(realPowers, [paths.registry, paths.registryBak, paths.installed, paths.installedBak, join(paths.folder, 'mcp.json')], {
      walkParents: true,
      linkDirs: [paths.folder],
    });
    return { part, paths, realPowers };
  }
}
