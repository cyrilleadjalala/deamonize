/**
 * Connects the compiled tool to Kiro, for all projects (`global`, `<home>/.kiro`) or one project
 * (`<workspace>/.kiro`). Two steps (preview, then install), bound by a confirmation id, the scope and the exact
 * `.kiro` path shown to the user. One code path for both scopes: only the root differs. Writes go through one
 * all-or-nothing transaction. Entries are rebuilt with placeholders only. See design "8. Power installer".
 */
import { randomUUID } from 'node:crypto';
import { lstat, readFile, realpath, rmdir, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import {
  PowerError,
  type ActiveApplication,
  type AppData,
  type AutoAddOutcome,
  type AutoAddState,
  type InstallMode,
  type InstallScope,
  type PowerFilePlan,
  type PowerInfo,
  type PowerInstaller,
  type PowerPreview,
  type SecretVault,
} from './contracts.js';
import type { AutoAddStore } from './auto-add-store.js';
import type { InstallRecord, InstallRecords } from './install-records.js';
import { APPROVAL_TIMEOUT_MS, buildServerEntry, buildSnippetText, secretPlaceholders, type ServerEntry } from './mcp-snippet.js';
import { mergeServer, parseConfig, removeServer, serialize, sha256, targetPaths, type TargetPaths } from './power-config.js';
import { beginTransaction, inside, realDeepest, type FsOps, type Transaction } from './power-fs.js';
import { checkTargets as sharedCheckTargets, confineKiro as sharedConfineKiro, confineRecordRoot } from './kiro-confine.js';
import { PowerModeEngine, type PowerSource } from './power-mode.js';
import {
  POWER_APPROVAL_FAILED,
  POWER_APPROVAL_INVALID,
  POWER_APPROVAL_NO_INSTALL,
  POWER_AUTO_ADD_FAILED,
  POWER_AUTO_ADD_MODE_CONFLICT,
  POWER_CONFIRM_INVALID,
  POWER_FIELD_REQUIRED,
  POWER_KIRO_OUTSIDE,
  POWER_MODE_INVALID,
  POWER_MODE_NEEDS_GLOBAL,
  POWER_NOT_COMPILED,
  POWER_NOTHING_TO_REMOVE,
  POWER_NOTICE_REMOVES_POWER,
  POWER_PATH_INVALID,
  POWER_PATH_NOT_ALLOWED,
  POWER_PATH_NOT_FOLDER,
  POWER_REMOVE_FAILED,
  POWER_SCOPE_INVALID,
  POWER_SETTINGS_NOT_JSON,
  POWER_SETTINGS_NOT_OBJECT,
  POWER_SETTINGS_SERVERS_NOT_OBJECT,
  POWER_SETTINGS_TOO_LARGE,
  POWER_SETTINGS_UNREADABLE,
  POWER_WRITE_FAILED,
} from './messages/power.js';

export interface PowerInstallerDeps {
  /** The active application: slug, key and the folder of the compiled tool. */
  locate: () => Promise<ActiveApplication>;
  /** The folder the Studio runs in: the default Target_Workspace. */
  cwd: string;
  /** Injected home folder (default the account's home). */
  home?: string;
  appData: AppData;
  vault: Pick<SecretVault, 'namesFor' | 'names'>;
  records: InstallRecords;
  autoAdd: AutoAddStore;
  /** Compiled name and risk of each tool (from 	oolRiskOf). Never throws. Absent: the default is off. */
  toolRisks?: () => Promise<Array<{ toolName: string; risk: 'read' | 'write' | 'delete' }>>;
  /** Test seams. */
  now?: () => number;
  fsOps?: FsOps;
}

const SOURCE_CAP = 1024 * 1024;
const SETTINGS_CAP = 2 * 1024 * 1024;
const CONFIRM_TTL_MS = 10 * 60 * 1000;
const CONFIRM_MAX = 8;
const SERVER_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SECRET_VARIABLE = /^DAEMONIZE_SECRET_([A-Za-z0-9_]+)$/;

interface Source {
  slug: string;
  entry: ServerEntry;
  skill: Buffer;
  /** Names (without the prefix) of the secrets the compiled tool needs. */
  required: string[];
  /** `$schema` of the compiled `mcp.json`, when it is a string. */
  schema?: string;
}
interface Plan {
  scope: InstallScope;
  slug: string;
  applicationKey?: string;
  /** Real workspace (project scope only). */
  workspace?: string;
  /** The `.kiro` path shown to the user. */
  kiroPath: string;
  paths: TargetPaths;
  existing?: Buffer;
  existingBackup?: Buffer;
  existingSkill?: Buffer;
  skillExists: boolean;
  /** Folders this install would create, deepest first. */
  newDirs: string[];
  merged: Buffer;
  skill: Buffer;
  configWrite: boolean;
  skillWrite: boolean;
  entry: ServerEntry;
  replacesEntry: boolean;
  missing: string[];
  /** Sorted names of every secret the tool needs (names only). */
  required: string[];
  otherScopeInstalled?: InstallScope;
  /** Ask before changes as written to the entry, the tools it holds back, and whether the user chose it. */
  ask: boolean;
  askTools: string[];
  askChosen: boolean;
  /** Power record of the same (slug, global) that this Direct install removes (the switch). */
  switchFrom?: InstallRecord;
}
interface Confirmation {
  id: string;
  mode: InstallMode;
  /** `source.path` of the foreign entry the Preview listed (may be ''). */
  foreign?: string;
  scope: InstallScope;
  kiroPath: string;
  slug: string;
  workspace?: string;
  expires: number;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
const foldCase = process.platform === 'win32' || process.platform === 'darwin';
const same = (a: string, b: string): boolean => (foldCase ? a.toLowerCase() === b.toLowerCase() : a === b);

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

async function readCapped(path: string, cap: number): Promise<Buffer | undefined> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > cap) return undefined;
    return await readFile(path);
  } catch {
    return undefined;
  }
}

function parseScope(value: unknown): InstallScope {
  if (value === 'global' || value === 'project') return value;
  throw new PowerError(400, POWER_SCOPE_INVALID);
}

/** Undefined is Direct; only `power` or `mcp` pass; Power needs the global scope. Runs before any path or confirmation. */
function parseMode(value: unknown, scope: InstallScope): InstallMode {
  if (value === undefined) return 'mcp';
  if (value !== 'power' && value !== 'mcp') throw new PowerError(400, POWER_MODE_INVALID);
  if (value === 'power' && scope === 'project') throw new PowerError(400, POWER_MODE_NEEDS_GLOBAL);
  return value;
}

export class StudioPowerInstaller implements PowerInstaller {
  private confirmations: Confirmation[] = [];
  private lastAutoAdd: AutoAddOutcome | undefined;
  private readonly now: () => number;
  private readonly home: string;
  private readonly engine: PowerModeEngine;

  constructor(private readonly deps: PowerInstallerDeps) {
    this.now = deps.now ?? Date.now;
    this.home = deps.home ?? homedir();
    this.engine = new PowerModeEngine({
      home: this.home,
      records: deps.records,
      ...(deps.fsOps === undefined ? {} : { fsOps: deps.fsOps }),
      now: this.now,
      removeDirect: (record, tx) => this.removeDirect(record, tx),
    });
  }

  async info(): Promise<PowerInfo> {
    let app: ActiveApplication | undefined;
    try {
      app = await this.deps.locate();
    } catch {
      app = undefined;
    }
    const source = app === undefined ? undefined : await this.readSource(app).catch(() => undefined);
    const kiroHome = join(this.home, '.kiro');
    const records = await this.deps.records.list().catch(() => [] as InstallRecord[]);
    const installs = records
      .filter((r) => r.slug !== 'daemonize-power' && r.slug !== 'daemonize-agent')
      .filter((r) => app === undefined || r.slug === app.slug)
      .map((r) => ({
        scope: r.scope,
        slug: r.slug,
        kiroPath: r.kiroPath,
        askBeforeChanges: r.askBeforeChanges === true,
        // Direct rows keep their exact shape (an absent mode reads as 'mcp'); only a Power row carries the key
        ...(r.mode === 'power' ? { mode: 'power' as InstallMode } : {}),
      }));
    const powersInfo = await stat(join(kiroHome, 'powers')).catch(() => undefined);
    return {
      kiroHome,
      kiroHomeExists: await exists(kiroHome),
      kiroPowersExists: powersInfo?.isDirectory() === true,
      installs,
      available: source !== undefined,
      defaultWorkspace: this.deps.cwd,
      outputPath: app?.outDir ?? this.deps.cwd,
      ...(source === undefined ? {} : { serverName: source.slug }),
    };
  }

  async snippet(): Promise<string> {
    const app = await this.deps.locate();
    const source = await this.readSource(app);
    const { ask } = await this.resolveAsk(undefined, undefined);
    const { entry } = await this.buildEntry(app, source, ask);
    return buildSnippetText(source.slug, entry);
  }

  async preview(request: { scope: unknown; workspacePath?: unknown; mode?: unknown }): Promise<PowerPreview> {
    const scope = parseScope(request.scope);
    const mode = parseMode(request.mode, scope);
    const app = await this.deps.locate();
    if (mode === 'power') return this.previewPower(app);
    const plan = await this.plan(app, scope, request.workspacePath);
    const id = randomUUID();
    this.remember({
      id,
      mode,
      scope,
      kiroPath: plan.kiroPath,
      slug: plan.slug,
      ...(plan.workspace === undefined ? {} : { workspace: plan.workspace }),
      expires: this.now() + CONFIRM_TTL_MS,
    });
    const files: PowerFilePlan[] = [
      { path: 'settings/mcp.json', outcome: plan.existing === undefined ? 'create' : 'merge' },
      { path: `skills/${plan.slug}/SKILL.md`, outcome: plan.skillExists ? 'replace' : 'create' },
    ];
    if (plan.switchFrom !== undefined) {
      // Direct over a Kiro Power: the Power's files are listed as removed (only in this case)
      const power = plan.switchFrom;
      for (const written of power.written) {
        if (written.endsWith('.bak') || !inside(written, power.kiroPath)) continue;
        const rel = relative(power.kiroPath, written).split(sep).join('/');
        if (!files.some((f) => f.path === rel)) files.push({ path: rel, outcome: 'remove' });
      }
    }
    return {
      confirmationId: id,
      scope,
      kiroPath: plan.kiroPath,
      files,
      replacesEntry: plan.replacesEntry,
      serverName: plan.slug,
      placeholders: secretPlaceholders(plan.entry),
      missingSecrets: plan.missing,
      requiredSecrets: plan.required,
      backup: plan.existing !== undefined,
      ...(plan.otherScopeInstalled === undefined ? {} : { otherScopeInstalled: plan.otherScopeInstalled }),
      askBeforeChanges: plan.ask,
      askBeforeChangesTools: plan.askTools,
      ...(plan.switchFrom === undefined ? {} : { notices: [{ code: 'removes-power' as const, text: POWER_NOTICE_REMOVES_POWER }] }),
    };
  }

  /** Power mode Preview: the engine plans (foreign entry shown as a notice), the confirmation keeps mode and foreign path. */
  private async previewPower(app: ActiveApplication): Promise<PowerPreview> {
    const { source, ask } = await this.powerSource(app, undefined);
    const plan = await this.engine.plan(app, source, { allowForeign: 'any', interactive: true });
    const id = randomUUID();
    this.remember({
      id,
      mode: 'power',
      scope: 'global',
      kiroPath: plan.kiroPath,
      slug: plan.slug,
      ...(plan.foreign === undefined ? {} : { foreign: plan.foreign.sourcePath }),
      expires: this.now() + CONFIRM_TTL_MS,
    });
    return {
      ...this.engine.preview(plan),
      confirmationId: id,
      scope: 'global',
      kiroPath: plan.kiroPath,
      serverName: plan.slug,
      askBeforeChanges: ask.ask,
      askBeforeChangesTools: ask.askTools,
    };
  }

  /** The compiled tool and the Ask-before-changes value for a Power install of the active application. */
  private async powerSource(
    app: ActiveApplication,
    explicitAsk: boolean | undefined
  ): Promise<{ source: PowerSource; ask: { ask: boolean; askTools: string[]; askChosen: boolean } }> {
    const raw = await this.readSource(app);
    const prior = await this.priorRecord(raw.slug, 'global');
    const ask = await this.resolveAsk(prior, explicitAsk);
    const { entry, missing } = await this.buildEntry(app, raw, ask.ask);
    const source: PowerSource = {
      slug: raw.slug,
      ...(app.applicationKey === undefined ? {} : { applicationKey: app.applicationKey }),
      outDir: app.outDir,
      entry,
      required: [...raw.required],
      missing,
      ...(raw.schema === undefined ? {} : { sourceSchema: raw.schema }),
    };
    return { source, ask };
  }

  private async priorRecord(slug: string, scope: InstallScope): Promise<InstallRecord | undefined> {
    try {
      return (await this.deps.records.list()).find((r) => r.slug === slug && r.scope === scope);
    } catch {
      return undefined;
    }
  }

  async install(request: { confirmationId: unknown; kiroPath: unknown; scope: unknown; mode?: unknown; autoAdd?: unknown; askBeforeChanges?: unknown }): Promise<{
    written: string[];
    placeholders: string[];
    missingSecrets: string[];
    requiredSecrets: string[];
    scope: InstallScope;
    autoAddSaved?: boolean;
    askBeforeChanges: boolean;
    askBeforeChangesTools: string[];
  }> {
    const scope = parseScope(request.scope);
    const mode = parseMode(request.mode, scope);
    if (request.askBeforeChanges !== undefined && typeof request.askBeforeChanges !== 'boolean') throw new PowerError(400, POWER_APPROVAL_INVALID);
    const { confirmationId, kiroPath } = request;
    if (typeof confirmationId !== 'string' || typeof kiroPath !== 'string') throw new PowerError(409, POWER_CONFIRM_INVALID);
    this.prune();
    const app = await this.deps.locate();
    const index = this.confirmations.findIndex((c) => c.id === confirmationId);
    const stored = index < 0 ? undefined : this.confirmations[index];
    // A mode mismatch leaves the confirmation unused, like a scope mismatch
    if (stored === undefined || stored.mode !== mode || stored.scope !== scope || stored.kiroPath !== kiroPath || stored.slug !== app.slug) {
      throw new PowerError(409, POWER_CONFIRM_INVALID);
    }
    this.confirmations.splice(index, 1); // single use
    const explicitAsk = typeof request.askBeforeChanges === 'boolean' ? request.askBeforeChanges : undefined;

    let written: string[];
    let placeholders: string[];
    let missing: string[];
    let required: string[];
    let ask: boolean;
    let askTools: string[];
    let workspace: string | undefined;
    if (mode === 'power') {
      const { source, ask: askValue } = await this.powerSource(app, explicitAsk);
      const plan = await this.engine.plan(app, source, { allowForeign: stored.foreign ?? false, interactive: true });
      if (plan.kiroPath !== stored.kiroPath) throw new PowerError(409, POWER_CONFIRM_INVALID);
      const result = await this.engine.perform(plan, app, { ask: askValue.ask, chosen: askValue.askChosen });
      written = result.written;
      placeholders = secretPlaceholders(source.entry);
      missing = source.missing;
      required = source.required;
      ask = askValue.ask;
      askTools = askValue.askTools;
    } else {
      const plan = await this.plan(app, scope, stored.workspace, request.askBeforeChanges);
      if (plan.kiroPath !== stored.kiroPath) throw new PowerError(409, POWER_CONFIRM_INVALID);
      const result = await this.perform(plan, app);
      written = result.written;
      placeholders = secretPlaceholders(plan.entry);
      missing = plan.missing;
      required = plan.required;
      ask = plan.ask;
      askTools = plan.askTools;
      workspace = plan.workspace;
    }
    let autoAddSaved: boolean | undefined;
    if (request.autoAdd === true) {
      try {
        await this.deps.autoAdd.write({
          enabled: true,
          scope,
          ...(scope === 'project' && workspace !== undefined ? { workspacePath: workspace } : {}),
          ...(mode === 'power' ? { mode } : {}),
        });
        autoAddSaved = true;
      } catch {
        autoAddSaved = false;
      }
    }
    return {
      written,
      placeholders,
      missingSecrets: missing,
      requiredSecrets: required,
      scope,
      ...(autoAddSaved === undefined ? {} : { autoAddSaved }),
      askBeforeChanges: ask,
      askBeforeChangesTools: askTools,
    };
  }

  async setApproval(request: { scope: unknown; askBeforeChanges: unknown }): Promise<{ scope: InstallScope; askBeforeChanges: boolean }> {
    const scope = parseScope(request.scope);
    const value = request.askBeforeChanges;
    if (typeof value !== 'boolean') throw new PowerError(400, POWER_APPROVAL_INVALID);
    const app = await this.deps.locate();
    let records: InstallRecord[];
    try {
      records = await this.deps.records.list();
    } catch {
      throw new PowerError(500, POWER_APPROVAL_FAILED);
    }
    const record = records.find((r) => r.slug === app.slug && r.scope === scope);
    if (record === undefined) throw new PowerError(409, POWER_APPROVAL_NO_INSTALL);

    if (record.mode === 'power') {
      await this.engine.setApproval(record, value);
      return { scope, askBeforeChanges: value };
    }

    // Same confinement as the remove path
    const realKiro = await confineRecordRoot(record, this.home);
    const paths = targetPaths(scope, realKiro, record.slug);
    await this.checkTargets(realKiro, [paths.mcp, paths.backup, paths.skill], paths.skillDir);

    const bytes = await this.readSettings(paths.mcp);
    if (bytes === undefined) throw new PowerError(409, POWER_APPROVAL_NO_INSTALL);
    const root = this.parseSettings(bytes);
    const servers = root.mcpServers;
    const current = isPlainObject(servers) && has(servers, record.slug) ? servers[record.slug] : undefined;
    if (!isPlainObject(servers) || !isPlainObject(current)) throw new PowerError(409, POWER_APPROVAL_NO_INSTALL);
    const env: Record<string, unknown> = isPlainObject(current.env) ? { ...current.env } : {};
    env.DAEMONIZE_ASK_BEFORE_CHANGES = value ? 'true' : 'false';
    if (value) env.DAEMONIZE_APPROVAL_TIMEOUT_MS = APPROVAL_TIMEOUT_MS;
    else delete env.DAEMONIZE_APPROVAL_TIMEOUT_MS;
    const next = serialize({ ...root, mcpServers: { ...servers, [record.slug]: { ...current, env } } });

    // The backup keeps the file as it was before the first install and is not touched here
    if (!next.equals(bytes)) {
      const tx = beginTransaction(this.deps.fsOps);
      tx.write(paths.mcp, next);
      try {
        await tx.commit();
      } catch {
        throw new PowerError(500, POWER_APPROVAL_FAILED);
      }
    }
    try {
      await this.deps.records.put({ ...record, configSha256: sha256(next), askBeforeChanges: value, askBeforeChangesChosen: true });
    } catch {
      if (!next.equals(bytes)) {
        const undo = beginTransaction(this.deps.fsOps);
        undo.write(paths.mcp, bytes);
        await undo.commit().catch(() => undefined);
      }
      throw new PowerError(500, POWER_APPROVAL_FAILED);
    }
    return { scope, askBeforeChanges: value };
  }

  async remove(request: { scope: unknown }): Promise<{ removed: string[] }> {
    const scope = parseScope(request.scope);
    const app = await this.deps.locate();
    let records: InstallRecord[];
    try {
      records = await this.deps.records.list();
    } catch {
      throw new PowerError(500, POWER_REMOVE_FAILED);
    }
    const record = records.find((r) => r.slug === app.slug && r.scope === scope);
    if (record === undefined) throw new PowerError(409, POWER_NOTHING_TO_REMOVE);

    if (record.mode === 'power') {
      const result = await this.engine.remove(record);
      return { removed: result.removed };
    }
    const tx = beginTransaction(this.deps.fsOps);
    const removed = await this.removeDirect(record, tx);
    try {
      await tx.commit();
    } catch {
      throw new PowerError(500, POWER_REMOVE_FAILED);
    }
    // The files are already restored; a stale record is harmless because removal can be repeated
    await this.deps.records.delete(record.slug, record.scope).catch(() => undefined);
    return { removed };
  }

  /** The Direct removal, shared by `remove` and the Direct-over-Power switch. Queues operations on `tx`, returns the paths it will remove. */
  private async removeDirect(record: InstallRecord, tx: Transaction): Promise<string[]> {
    const scope = record.scope;
    // Re-check confinement of what the record names
    const kiroPath = record.kiroPath;
    const realKiro = await confineRecordRoot(record, this.home);
    const paths = targetPaths(scope, realKiro, record.slug);
    if (!same(paths.skillDir, record.skillDir) && !same(join(kiroPath, 'skills', record.slug), record.skillDir)) {
      throw new PowerError(409, POWER_KIRO_OUTSIDE);
    }
    await this.checkTargets(realKiro, [paths.mcp, paths.backup, paths.skill], paths.skillDir);

    // What the config needs
    const removed: string[] = [];
    const bytes = await this.readSettings(paths.mcp);
    if (bytes !== undefined) {
      const parsed = this.parseSettings(bytes);
      if (sha256(bytes) === record.configSha256 && record.backup && (await exists(paths.backup))) {
        const backupBytes = await readCapped(paths.backup, SETTINGS_CAP);
        if (backupBytes === undefined) throw new PowerError(409, POWER_SETTINGS_UNREADABLE);
        tx.write(paths.mcp, backupBytes);
        removed.push(paths.mcp);
      } else {
        const servers = parsed.mcpServers;
        const onlyOurs =
          sha256(bytes) === record.configSha256 && !record.backup && Object.keys(parsed).length === 1 &&
          isPlainObject(servers) && Object.keys(servers).length === 1 && has(servers, record.slug);
        if (onlyOurs) {
          tx.remove(paths.mcp);
          removed.push(paths.mcp);
        } else {
          const result = removeServer(parsed, record.slug);
          if (result.removed) {
            tx.write(paths.mcp, serialize(result.root));
            removed.push(paths.mcp);
          }
        }
      }
    }
    if (await exists(paths.skillDir)) {
      tx.removeDir(paths.skillDir);
      removed.push(paths.skillDir);
    }
    return removed;
  }

  async getAutoAdd(): Promise<AutoAddState> {
    let enabled = false;
    let scope: InstallScope | undefined;
    try {
      const setting = await this.deps.autoAdd.read();
      if (setting !== undefined) {
        enabled = true;
        scope = setting.scope;
      }
    } catch {
      enabled = false;
    }
    const writable = (await this.deps.appData.check()).ok;
    return { enabled, ...(scope === undefined ? {} : { scope }), writable, ...(this.lastAutoAdd === undefined ? {} : { last: this.lastAutoAdd }) };
  }

  async disableAutoAdd(): Promise<AutoAddState> {
    try {
      await this.deps.autoAdd.clear();
    } catch {
      throw new PowerError(500, POWER_AUTO_ADD_FAILED);
    }
    return this.getAutoAdd();
  }

  async runAutoAdd(): Promise<AutoAddOutcome> {
    try {
      let setting;
      try {
        setting = await this.deps.autoAdd.read();
      } catch {
        return { status: 'disabled' };
      }
      if (setting === undefined) return { status: 'disabled' };
      let outcome: AutoAddOutcome;
      try {
        if (setting.mode === 'power') {
          // Power: never interactive, never replaces a foreign entry, never switches modes
          if (setting.scope !== 'global') throw new PowerError(409, POWER_AUTO_ADD_FAILED);
          const app = await this.deps.locate();
          const { source, ask } = await this.powerSource(app, undefined);
          const plan = await this.engine.plan(app, source, { allowForeign: false, interactive: false });
          if (plan.switchFrom !== undefined) throw new PowerError(409, POWER_AUTO_ADD_MODE_CONFLICT);
          const result = await this.engine.perform(plan, app, { ask: ask.ask, chosen: ask.askChosen });
          outcome = { status: result.changed ? 'added' : 'unchanged' };
        } else {
          if (setting.scope === 'project' && setting.workspacePath === undefined) throw new PowerError(409, POWER_AUTO_ADD_FAILED);
          const app = await this.deps.locate();
          const plan = await this.plan(app, setting.scope, setting.workspacePath);
          // Switching from a Kiro Power needs a Preview the user has seen
          if (plan.switchFrom !== undefined) throw new PowerError(409, POWER_AUTO_ADD_MODE_CONFLICT);
          const result = await this.perform(plan, app);
          outcome = { status: result.changed ? 'added' : 'unchanged' };
        }
      } catch (error) {
        outcome = { status: 'failed', message: error instanceof PowerError ? error.message : POWER_AUTO_ADD_FAILED };
      }
      this.lastAutoAdd = outcome;
      return outcome;
    } catch {
      return { status: 'failed', message: POWER_AUTO_ADD_FAILED };
    }
  }

  // ---- internals -----------------------------------------------------------

  private prune(): void {
    const now = this.now();
    this.confirmations = this.confirmations.filter((c) => c.expires > now);
  }

  private remember(entry: Confirmation): void {
    this.prune();
    this.confirmations = this.confirmations.filter((c) => !(c.scope === entry.scope && c.mode === entry.mode && same(c.kiroPath, entry.kiroPath)));
    this.confirmations.push(entry);
    while (this.confirmations.length > CONFIRM_MAX) this.confirmations.shift();
  }

  /** The compiled `mcp.json` entry, the skill, and the secret names the tool needs. */
  private async readSource(app: ActiveApplication): Promise<Source> {
    const notCompiled = new PowerError(409, POWER_NOT_COMPILED);
    if (!SERVER_NAME.test(app.slug)) throw notCompiled;
    const serverJs = join(app.outDir, 'mcp-server.js');
    const serverInfo = await stat(serverJs).catch(() => undefined);
    if (serverInfo === undefined || !serverInfo.isFile()) throw notCompiled;
    const raw = await readCapped(join(app.outDir, 'mcp.json'), SOURCE_CAP);
    if (raw === undefined) throw notCompiled;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString('utf-8'));
    } catch {
      throw notCompiled;
    }
    const servers = isPlainObject(parsed) ? parsed.mcpServers : undefined;
    if (!isPlainObject(servers)) throw notCompiled;
    const source = has(servers, app.slug) ? servers[app.slug] : servers[Object.keys(servers)[0] ?? ''];
    if (!isPlainObject(source)) throw notCompiled;
    const skill = await readCapped(join(app.outDir, 'skills', app.slug, 'SKILL.md'), SOURCE_CAP);
    if (skill === undefined) throw notCompiled;
    const env = isPlainObject(source.env) ? source.env : {};
    const required = Object.keys(env)
      .map((k) => SECRET_VARIABLE.exec(k)?.[1])
      .filter((n): n is string => n !== undefined)
      .sort();
    // Placeholders only: the entry is rebuilt below, the source is never copied
    const schema = isPlainObject(parsed) && typeof parsed.$schema === 'string' ? parsed.$schema : undefined;
    return { slug: app.slug, entry: buildServerEntry(source, resolve(serverJs)), skill, required, ...(schema === undefined ? {} : { schema }) };
  }

  /** The entry for this application, with the vault status of each required name (names only). */
  private async buildEntry(app: ActiveApplication, source: Source, ask?: boolean): Promise<{ entry: ServerEntry; missing: string[] }> {
    let configured: ReadonlySet<string>;
    try {
      configured = app.applicationKey === undefined ? await this.deps.vault.names() : await this.deps.vault.namesFor(app.applicationKey);
    } catch {
      configured = new Set<string>();
    }
    const appData = await this.deps.appData.check().catch(() => undefined);
    const serverJs = resolve(join(app.outDir, 'mcp-server.js'));
    const sourceEnv: Record<string, string> = {};
    for (const name of source.required) sourceEnv[`DAEMONIZE_SECRET_${name}`] = '';
    const entry = buildServerEntry({ env: sourceEnv }, serverJs, {
      ...(appData?.ok === true ? { dataDir: appData.dir } : {}),
      ...(app.applicationKey === undefined ? {} : { applicationKey: app.applicationKey }),
      configuredNames: configured,
      ...(ask === undefined ? {} : { askBeforeChanges: ask }),
    });
    const missing = source.required.filter((n) => !configured.has(n));
    return { entry, missing };
  }

  /** `.kiro` must be a folder whose real path lies inside `base`. Returns its real path (or the plain path when absent). */
  private confineKiro(base: string, kiroPath: string): Promise<string> {
    return sharedConfineKiro(base, kiroPath);
  }

  /** Every target stays inside the real `.kiro`, is not a link and is a regular file when it exists. */
  private checkTargets(realKiro: string, files: string[], skillDir: string): Promise<void> {
    return sharedCheckTargets(realKiro, files, { linkDirs: [skillDir] });
  }

  /** Bytes of `settings/mcp.json`, or undefined when absent. Over the cap is a refusal. */
  private async readSettings(path: string): Promise<Buffer | undefined> {
    const info = await lstat(path).catch(() => undefined);
    if (info === undefined) return undefined;
    if (info.size > SETTINGS_CAP) throw new PowerError(409, POWER_SETTINGS_TOO_LARGE);
    try {
      return await readFile(path);
    } catch {
      throw new PowerError(409, POWER_SETTINGS_UNREADABLE);
    }
  }

  private parseSettings(bytes: Buffer): Record<string, unknown> {
    const parsed = parseConfig(bytes);
    if (parsed.ok) return parsed.root;
    throw new PowerError(
      409,
      parsed.reason === 'json' ? POWER_SETTINGS_NOT_JSON : parsed.reason === 'not-object' ? POWER_SETTINGS_NOT_OBJECT : POWER_SETTINGS_SERVERS_NOT_OBJECT
    );
  }

  /** The base folder (real) of the scope: the home, or the validated workspace. */
  private async resolveBase(app: ActiveApplication, scope: InstallScope, workspacePath: unknown): Promise<{ base: string; workspace?: string }> {
    if (scope === 'global') return { base: await realDeepest(this.home) };
    if (typeof workspacePath !== 'string' || workspacePath.trim().length === 0) throw new PowerError(400, POWER_FIELD_REQUIRED);
    const text = workspacePath.trim();
    const absolute = process.platform === 'win32' ? /^[A-Za-z]:[\\/]/.test(text) || /^\\\\[^\\]/.test(text) : isAbsolute(text);
    if (text.length > 1024 || text.includes('\0') || !absolute || !isAbsolute(text)) throw new PowerError(400, POWER_PATH_INVALID);
    let realWorkspace: string;
    try {
      realWorkspace = await realpath(text);
      if (!(await stat(realWorkspace)).isDirectory()) throw new Error('not a folder');
    } catch {
      throw new PowerError(400, POWER_PATH_NOT_FOLDER);
    }
    if (realWorkspace.split(/[\\/]/).includes('node_modules')) throw new PowerError(400, POWER_PATH_NOT_ALLOWED);
    const forbidden = [await realDeepest(app.outDir)];
    if (this.deps.appData.dir !== undefined) forbidden.push(await realDeepest(this.deps.appData.dir));
    if (forbidden.some((f) => inside(realWorkspace, f))) throw new PowerError(400, POWER_PATH_NOT_ALLOWED);
    return { base: realWorkspace, workspace: realWorkspace };
  }

  /**
   * The value of Ask before changes for an install: an explicit choice of the request, else the choice kept in the
   * record of the same (slug, scope), else on when some tool changes data. Names of the tools it holds back are listed.
   */
  private async resolveAsk(
    prior: InstallRecord | undefined,
    explicit: boolean | undefined
  ): Promise<{ ask: boolean; askTools: string[]; askChosen: boolean }> {
    let risks: Array<{ toolName: string; risk: string }> = [];
    try {
      risks = (await this.deps.toolRisks?.()) ?? [];
    } catch {
      risks = [];
    }
    const askTools = risks.filter((t) => t.risk !== 'read').map((t) => t.toolName).sort();
    if (explicit !== undefined) return { ask: explicit, askTools, askChosen: true };
    if (prior?.askBeforeChangesChosen === true) return { ask: prior.askBeforeChanges === true, askTools, askChosen: true };
    return { ask: askTools.length > 0, askTools, askChosen: false };
  }

  /** Validates the scope root and the files to write, and builds the bytes. Reads only. */
  private async plan(app: ActiveApplication, scope: InstallScope, workspacePath: unknown, explicitAsk?: unknown): Promise<Plan> {
    const { base, workspace } = await this.resolveBase(app, scope, workspacePath);
    const realKiro = await this.confineKiro(base, join(base, '.kiro'));
    const source = await this.readSource(app);
    const paths = targetPaths(scope, realKiro, source.slug);
    await this.checkTargets(realKiro, [paths.mcp, paths.backup, paths.skill], paths.skillDir);

    const existing = await this.readSettings(paths.mcp);
    const root = existing === undefined ? {} : this.parseSettings(existing);
    let priorRecord: InstallRecord | undefined;
    try {
      priorRecord = (await this.deps.records.list()).find((r) => r.slug === source.slug && r.scope === scope);
    } catch {
      priorRecord = undefined;
    }
    const switchFrom = scope === 'global' && priorRecord?.mode === 'power' ? priorRecord : undefined;
    const { ask, askTools, askChosen } = await this.resolveAsk(priorRecord, typeof explicitAsk === 'boolean' ? explicitAsk : undefined);
    const { entry, missing } = await this.buildEntry(app, source, ask);
    const merged = serialize(mergeServer(root, source.slug, entry));
    const servers = root.mcpServers;
    const skillExists = await exists(paths.skill);
    const existingSkill = skillExists ? await readCapped(paths.skill, SETTINGS_CAP) : undefined;
    const existingBackup = (await exists(paths.backup)) ? await readCapped(paths.backup, SETTINGS_CAP) : undefined;

    const newDirs: string[] = [];
    for (const dir of [paths.skillDir, dirname(paths.skillDir), dirname(paths.mcp), realKiro]) if (!(await exists(dir))) newDirs.push(dir);
    let otherScopeInstalled: InstallScope | undefined;
    try {
      const other: InstallScope = scope === 'global' ? 'project' : 'global';
      if ((await this.deps.records.list()).some((r) => r.slug === source.slug && r.scope === other)) otherScopeInstalled = other;
    } catch {
      otherScopeInstalled = undefined;
    }
    return {
      scope,
      slug: source.slug,
      ...(app.applicationKey === undefined ? {} : { applicationKey: app.applicationKey }),
      ...(workspace === undefined ? {} : { workspace }),
      kiroPath: join(base, '.kiro'),
      paths,
      ...(existing === undefined ? {} : { existing }),
      ...(existingBackup === undefined ? {} : { existingBackup }),
      ...(existingSkill === undefined ? {} : { existingSkill }),
      skillExists,
      newDirs,
      merged,
      skill: source.skill,
      configWrite: existing === undefined || !existing.equals(merged),
      skillWrite: existingSkill === undefined || !existingSkill.equals(source.skill),
      entry,
      replacesEntry: isPlainObject(servers) && has(servers, source.slug),
      missing,
      required: [...source.required],
      ...(otherScopeInstalled === undefined ? {} : { otherScopeInstalled }),
      ask,
      askTools,
      askChosen,
      ...(switchFrom === undefined ? {} : { switchFrom }),
    };
  }

  /** Writes the plan in one transaction, then stores the record. Nothing is written when the bytes already match. */
  private async perform(plan: Plan, app: ActiveApplication): Promise<{ written: string[]; changed: boolean }> {
    if (plan.switchFrom !== undefined) return this.performSwitch(plan, app, plan.switchFrom);
    const written = [plan.paths.mcp, plan.paths.skill];
    const changed = plan.configWrite || plan.skillWrite;
    if (changed) {
      const tx = beginTransaction(this.deps.fsOps);
      if (plan.configWrite && plan.existing !== undefined) tx.write(plan.paths.backup, plan.existing);
      if (plan.skillWrite) tx.write(plan.paths.skill, plan.skill);
      if (plan.configWrite) tx.write(plan.paths.mcp, plan.merged); // last
      try {
        await tx.commit();
      } catch {
        throw new PowerError(500, POWER_WRITE_FAILED);
      }
    }
    let prior: InstallRecord | undefined;
    try {
      prior = (await this.deps.records.list()).find((r) => r.slug === plan.slug && r.scope === plan.scope);
    } catch {
      prior = undefined;
    }
    const recordStale =
      prior === undefined || prior.askBeforeChanges !== plan.ask || (plan.askChosen && prior.askBeforeChangesChosen !== true);
    if (changed || recordStale) {
      const record = this.directRecord(plan, app, prior?.backup ?? false);
      try {
        await this.deps.records.put(record);
      } catch {
        await this.undo(plan);
        throw new PowerError(500, POWER_WRITE_FAILED);
      }
    }
    return { written, changed };
  }

  /** The Install_Record of a Direct install. `priorBackup` is kept when the config is not written again. */
  private directRecord(plan: Plan, app: ActiveApplication, priorBackup: boolean): InstallRecord {
    const written = [plan.paths.mcp, plan.paths.skill];
    const backup = plan.configWrite ? plan.existing !== undefined : priorBackup;
    return {
      slug: plan.slug,
      ...(app.applicationKey === undefined ? {} : { applicationKey: app.applicationKey }),
      scope: plan.scope,
      kiroPath: plan.kiroPath,
      written: backup ? [...written, plan.paths.backup] : written,
      skillDir: plan.paths.skillDir,
      configSha256: sha256(plan.configWrite ? plan.merged : (plan.existing as Buffer)),
      backup,
      installedAt: new Date(this.now()).toISOString(),
      askBeforeChanges: plan.ask,
      ...(plan.askChosen ? { askBeforeChangesChosen: true as const } : {}),
    };
  }

  /**
   * Direct install over a Kiro Power of the same (slug, global): one transaction removes the Power and writes the Direct
   * files. Record first, as in Power mode: a failed commit puts the Power record back (the files are rolled back).
   */
  private async performSwitch(plan: Plan, app: ActiveApplication, power: InstallRecord): Promise<{ written: string[]; changed: boolean }> {
    const written = [plan.paths.mcp, plan.paths.skill];
    const record = this.directRecord(plan, app, false);
    try {
      await this.deps.records.put(record);
    } catch {
      throw new PowerError(500, POWER_WRITE_FAILED);
    }
    let rollback: (() => Promise<void>) | undefined;
    try {
      const tx = beginTransaction(this.deps.fsOps);
      rollback = (await this.engine.queueRemove(power, tx)).rollback;
      if (plan.configWrite && plan.existing !== undefined) tx.write(plan.paths.backup, plan.existing);
      if (plan.skillWrite) tx.write(plan.paths.skill, plan.skill);
      if (plan.configWrite) tx.write(plan.paths.mcp, plan.merged); // last
      await tx.commit();
    } catch (error) {
      await rollback?.();
      await this.deps.records.put(power).catch(() => undefined);
      if (error instanceof PowerError) throw error;
      throw new PowerError(500, POWER_WRITE_FAILED);
    }
    return { written, changed: true };
  }

  /** Puts every file the install touched back to its previous bytes, or removes it. Best effort. */
  private async undo(plan: Plan): Promise<void> {
    const tx = beginTransaction(this.deps.fsOps);
    if (plan.configWrite) {
      if (plan.existing === undefined) tx.remove(plan.paths.mcp);
      else tx.write(plan.paths.mcp, plan.existing);
      if (plan.existingBackup === undefined) tx.remove(plan.paths.backup);
      else tx.write(plan.paths.backup, plan.existingBackup);
    }
    if (plan.skillWrite) {
      if (plan.existingSkill === undefined) tx.remove(plan.paths.skill);
      else tx.write(plan.paths.skill, plan.existingSkill);
    }
    await tx.commit().catch(() => undefined);
    // Folders the install created, deepest first; rmdir only removes empty ones
    for (const dir of plan.newDirs) await rmdir(dir).catch(() => undefined);
  }
}

export function createPowerInstaller(deps: PowerInstallerDeps): PowerInstaller {
  return new StudioPowerInstaller(deps);
}
