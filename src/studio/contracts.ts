/**
 * Cross-group contracts of the Studio first flow. The only coupling between the modules that different groups own.
 * Change this file only through the foundation owner.
 */

import type { AuditEntry } from '../replay/runtime/audit-log.js';

// ---- app data -------------------------------------------------------------
export type AppDataProblem = 'unresolved' | 'inside-working-dir' | 'inside-git-repo' | 'inside-output-dir' | 'not-writable';
export type AppDataCheck = { ok: true; dir: string } | { ok: false; problem: AppDataProblem };
export interface AppData {
  /** Resolved folder, even when excluded (for tests and messages that never print it). */
  readonly dir: string | undefined;
  /** Re-evaluated on every call: `.git` may appear later. Creates the folder (mode 0700) when ok. */
  ensure(): Promise<AppDataCheck>;
  /** Same decision without creating anything. */
  check(): Promise<AppDataCheck>;
}

// ---- secrets ----------------------------------------------------------------
/** OS protection or App_Data_Dir unusable: the routes answer 503. */
export class VaultUnavailableError extends Error { }
/** The file exists but the key is missing or decryption failed. */
export class VaultUnreadableError extends Error { }
export interface SecretVault {
  /** Names with a non-empty value. Unreadable vault -> empty set, never throws. */
  names(): Promise<ReadonlySet<string>>;
  /** Sync snapshot of every value held or just stored, plus normalized TOTP keys, for the Redactor. */
  values(): readonly string[];
  /** Throws VaultUnavailableError (nothing written, old values kept). Warms the cache before returning. */
  set(name: string, value: string): Promise<void>;
  /** Returns true when a value existed. Throws VaultUnavailableError. */
  remove(name: string): Promise<boolean>;
  has(name: string): Promise<boolean>;
  /** Name to value, for the Child_Server only. {} when no vault file. Throws VaultUnreadableError. */
  snapshot(): Promise<Record<string, string>>;

  /** Replaces the scoped value of (applicationKey, name). Throws VaultUnavailableError. */
  setFor(applicationKey: string, name: string, value: string): Promise<void>;
  /** Deletes only the scoped entry. true when it existed. */
  removeFor(applicationKey: string, name: string): Promise<boolean>;
  /** Names with a non-empty scoped or generic value. Unreadable vault -> empty set. Never returns a value. */
  namesFor(applicationKey: string): Promise<ReadonlySet<string>>;
  /** name -> value, scoped over generic, only non-empty values. For the Child_Server. Throws VaultUnreadableError. */
  snapshotFor(applicationKey: string): Promise<Record<string, string>>;
}

export interface RequiredSecret {
  name: string;
  kind: 'password' | 'totp' | 'token';
}

// ---- sessions ---------------------------------------------------------------
export class SessionSaveError extends Error { }
export interface SessionStore {
  /** Application_Key (normalized origin) for a URL, or undefined when it is not http(s). Pure. */
  keyFor(url: string): string | undefined;
  available(key: string): Promise<boolean>;
  /** Path of a usable saved storage state, or undefined (none, invalid, or App_Data_Dir excluded). */
  pathFor(key: string): Promise<string | undefined>;
  /** Atomic write (temp file plus rename). Throws SessionSaveError. */
  save(key: string, state: unknown): Promise<void>;
  /** Deletes the file when it exists. Never throws for a missing file. */
  forget(key: string): Promise<void>;
  /** Cookie and local-storage values of every saved state, from a cache refreshed by `refresh()`. */
  knownValues(): readonly string[];
  refresh(): Promise<void>;
  /** Plain-language problem when the App_Data_Dir is excluded, else undefined. */
  problem(): Promise<string | undefined>;
}

// ---- recording --------------------------------------------------------------
export type RecordingState = 'idle' | 'recording' | 'saving' | 'compiling' | 'done' | 'error';
export interface RecordingStatus {
  state: RecordingState;
  steps: number;
  /** At most 3, scrubbed. */
  labels: string[];
  /** Only in state 'error'. */
  error?: string;
  /** Only in state 'error', when a file was written. */
  recoveryFile?: string;
  /** Plain-language note: session not used, not saved, or storage unavailable. */
  sessionNote?: string;
  /** Only in state 'done', when the user chose a next step on the end sheet of the panel in the page. */
  intent?: 'test' | 'kiro';
  /** Only after the intent 'kiro': whether the tool was added to Kiro, with a plain message and where. */
  kiro?: { added: boolean; message: string; scope?: InstallScope; missingSecrets?: string[]; requiredSecrets?: string[] };
}
/** Already validated. */
export interface StartInput {
  name: string;
  url: string;
  reuseSession: boolean;
}
export type StartOutcome = { status: 202 } | { status: 409; message: string };
export type StopOutcome = { status: 202 } | { status: 409; message: string };
export interface RecordingManager {
  /** Synchronous accept or refuse: the single-flight guard. */
  start(input: StartInput): StartOutcome;
  /** Synchronous: sets 'saving' before returning 202. */
  stop(): StopOutcome;
  status(): RecordingStatus;
  /** recording | saving | compiling */
  isActive(): boolean;
  /** Ends the session through the signal path, 10 s deadline. */
  close(): Promise<void>;
}

// ---- compile ----------------------------------------------------------------
export type CompileState = 'idle' | 'running' | 'done' | 'error';
export type CompilePhaseView = 'generating' | 'installing' | null;
export interface CompileStatus {
  state: CompileState;
  phase: CompilePhaseView;
  error?: string;
}
export type CompileOutcome = { ok: true } | { ok: false; message: string; outputMayBeIncomplete: boolean };
/** The options of a compile: normalized, never written to a file. */
export interface CompileOptionsInput {
  http: 'off' | 'auto';
  healSupport: boolean;
}
export interface CompileRunner {
  status(): CompileStatus;
  /**
   * Sync: false when a compile is running (route answers 409). Otherwise starts and returns true.
   * options given: they become the stored options when the compile starts. Absent: the stored options.
   */
  tryStart(options?: CompileOptionsInput): boolean;
  /** For the RecordingManager: waits for a running compile, then runs one with the stored options and resolves with its outcome. */
  runExclusive(): Promise<CompileOutcome>;
  /** The stored options; { http: 'off', healSupport: false } until a request stores others. */
  options(): CompileOptionsInput;
  /** Kills a running installation. */
  close(): Promise<void>;
}

// ---- power ------------------------------------------------------------------
/** `path` is relative to `.kiro`, with forward slashes. */
export interface PowerFilePlan {
  path: string;
  outcome: 'create' | 'merge' | 'replace' | 'remove';
}
/** How a tool is added to Kiro: as a Kiro Power, or directly in the Kiro settings file. */
export type InstallMode = 'power' | 'mcp';
export interface PowerBackupPlan {
  /** Relative to `~/.kiro`, ends in `.bak`. */
  path: string;
  /** False when the file does not exist or the backup already exists. */
  willWrite: boolean;
}
export interface PowerNotice {
  code: 'kiro-missing' | 'powers-folder-created' | 'replaces-foreign' | 'removes-direct' | 'removes-power' | 'project-copy-remains' | 'adopts-existing';
  /** Plain-language sentence from `messages/power.ts`. May name a path, never a value. */
  text: string;
}
export type InstallScope = 'global' | 'project';
export interface InstallSummary {
  scope: InstallScope;
  slug: string;
  kiroPath: string;
  /** "Ask before changes" of this install (a record written before this setting reads as false). */
  askBeforeChanges?: boolean;
  /** `mcp` for every record written before Power mode. Optional only until group G-D fills it. */
  mode?: InstallMode;
}
export interface PowerInfo {
  available: boolean;
  defaultWorkspace: string;
  outputPath: string;
  /** The slug. */
  serverName?: string;
  /** Absolute path of <home>/.kiro. */
  kiroHome: string;
  kiroHomeExists: boolean;
  /** True when <home>/.kiro/powers exists. Optional only until group G-D fills it. */
  kiroPowersExists?: boolean;
  /** For "Remove from Kiro". */
  installs: InstallSummary[];
}
export interface PowerPreview {
  confirmationId: string;
  scope: InstallScope;
  /** Absolute, exactly what the UI shows. */
  kiroPath: string;
  files: PowerFilePlan[];
  /** settings/mcp.json already holds this server key. */
  replacesEntry: boolean;
  serverName: string;
  /** Variables that will be written as ${...}. */
  placeholders: string[];
  /** Secret_Names with no value yet, for the warning. */
  missingSecrets: string[];
  /** Sorted Secret_Names the tool needs, saved or not. Names only. */
  requiredSecrets: string[];
  /** True when settings/mcp.json exists and will be copied. */
  backup: boolean;
  otherScopeInstalled?: InstallScope;
  /** "Ask before changes" as it will be written to the entry. Optional only until group G-S fills it. */
  askBeforeChanges?: boolean;
  /** Compiled names of the tools that change data (the ones the setting holds back). Optional until group G-S. */
  askBeforeChangesTools?: string[];
  /** Present only when the mode is `power`. */
  mode?: 'power';
  backups?: PowerBackupPlan[];
  alreadyInstalled?: boolean;
  notices?: PowerNotice[];
  /** `source.path` of the entry that would be replaced. */
  replacedSourcePath?: string;
}
export interface AutoAddOutcome {
  status: 'disabled' | 'added' | 'unchanged' | 'failed';
  message?: string;
}
export interface AutoAddState {
  enabled: boolean;
  scope?: InstallScope;
  writable: boolean;
  last?: AutoAddOutcome;
}
export class PowerError extends Error {
  constructor(readonly status: 400 | 409 | 500, message: string) {
    super(message);
  }
}
export interface PowerInstaller {
  info(): Promise<PowerInfo>;
  /** Throws PowerError. */
  preview(request: { scope: unknown; workspacePath?: unknown; mode?: unknown }): Promise<PowerPreview>;
  install(request: { confirmationId: unknown; kiroPath: unknown; scope: unknown; mode?: unknown; autoAdd?: unknown }): Promise<{
    written: string[];
    placeholders: string[];
    missingSecrets: string[];
    requiredSecrets: string[];
    scope: InstallScope;
    /** Only when `autoAdd` was requested: false when the consent could not be stored. */
    autoAddSaved?: boolean;
  }>;
  remove(request: { scope: unknown }): Promise<{ removed: string[] }>;
  /** JSON text, placeholders only. */
  snippet(): Promise<string>;
  getAutoAdd(): Promise<AutoAddState>;
  disableAutoAdd(): Promise<AutoAddState>;
  /** Called by the server after a successful Playground call. Never throws. */
  runAutoAdd(): Promise<AutoAddOutcome>;
  /**
   * Rewrites "Ask before changes" of the install in `scope` (entry and record, one transaction). Throws PowerError.
   * Optional only so that the seam compiles before group G-S; G-S implements it.
   */
  setApproval?(request: { scope: unknown; askBeforeChanges: unknown }): Promise<{ scope: InstallScope; askBeforeChanges: boolean }>;
}

// ---- application location ---------------------------------------------------
export interface ActiveApplication {
  /** Application_Key, undefined for a non-http target. */
  applicationKey?: string;
  slug: string;
  /** Absolute, where the compiled tool is or will be. */
  outDir: string;
  /** True while the base folder (daemonize-out) is the one in use. */
  legacy: boolean;
}
export interface ApplicationLocator {
  /** Reads only. Compiled Name_Map folder, else compiled base folder (legacy), else the peeked slug. */
  current(): Promise<ActiveApplication>;
  /** Called by the compile runner before writing: creates the Name_Map entry and returns the target. Throws AppNamesError. */
  prepareCompile(): Promise<ActiveApplication>;
}

// ---- approvals --------------------------------------------------------------
export interface ApprovalView {
  id: string;
  tool: string;
  application: string;
  risk: 'write' | 'delete';
  riskText: 'Changes data' | 'Deletes data';
  source: 'kiro' | 'studio-mcp';
  kind: 'tool-call' | 'install' | 'delete-action' | 'test-action';
  summary?: string;
  arguments: unknown;
  writeSteps: Array<{ index: number; label: string; risk: 'write' | 'delete' }>;
  createdAt: string;
  expiresAt: string;
  secondsLeft: number;
}
export type DecideOutcome = { ok: true; decision: 'approved' | 'denied' } | { ok: false; reason: 'ended' | 'invalid' };
export interface ApprovalsService {
  /** Creates the folder and the key, writes the heartbeat, starts the 2 s timer (unref), starts the sweep. No-op when the data folder is unusable. */
  start(): Promise<void>;
  list(): Promise<ApprovalView[]>;
  decide(id: string, decision: 'approved' | 'denied'): Promise<DecideOutcome>;
  /** Stops the timers and removes the heartbeat. */
  close(): Promise<void>;
}

// ---- activity ---------------------------------------------------------------
export interface ActivityQuery {
  limit: number;
  tool?: string;
  decision?: 'auto' | 'approved' | 'denied' | 'timeout' | 'unavailable';
}
export interface ActivityService {
  list(query: ActivityQuery): Promise<{ entries: AuditEntry[]; tools: string[]; total: number }>;
}

// ---- browser check ----------------------------------------------------------
export interface BrowserCheck {
  check(): Promise<{ available: boolean; browser?: 'chromium' | 'chrome' | 'edge' | 'custom' }>;
}

// ---- the Daemonize Power (the Studio_MCP, the agent and the skill) ------------
export type DaemonizePowerParts = 'power' | 'agent';
export interface DaemonizePowerPlan {
  confirmationId: string;
  scope: InstallScope;
  parts: DaemonizePowerParts;
  kiroPath: string;
  files: PowerFilePlan[];
  conflicts: string[];
  alreadyInstalled: boolean;
  replacesEntry: boolean;
}
export interface DaemonizePowerInstaller {
  info(): Promise<{ installs: Array<{ scope: InstallScope; parts: DaemonizePowerParts }>; agentPresent: { project: boolean; global: boolean } }>;
  preview(request: { scope: unknown; parts?: unknown; workspacePath?: unknown }): Promise<DaemonizePowerPlan>;
  install(request: { confirmationId: unknown; kiroPath: unknown; scope: unknown; replace?: unknown }): Promise<{ written: string[]; skipped: string[]; alreadyInstalled: boolean }>;
  remove(request: { scope: unknown; parts?: unknown }): Promise<{ removed: string[] }>;
}

export interface StudioServices {
  appData: AppData;
  vault: SecretVault;
  sessions: SessionStore;
  recording: RecordingManager;
  compiler: CompileRunner;
  power: PowerInstaller;
  locator: ApplicationLocator;
  approvals: ApprovalsService;
  activity: ActivityService;
  browser: BrowserCheck;
  daemonizePower: DaemonizePowerInstaller;
}
