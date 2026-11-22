/**
 * Pure helpers for the two Kiro Power files: `~/.kiro/powers/registries/user-added.json` and `~/.kiro/powers/installed.json`.
 * No file access. See design "2. Registry helpers".
 *
 * Assumption A1 (unverified): the format of these two files is an internal detail of Kiro. It was observed on one
 * machine on 2026-11-21 and is not documented. Kiro documents only the user flow:
 * https://kiro.dev/docs/powers/installation
 * The helpers therefore keep every field they do not own, and refuse a file that does not look as expected.
 */

export const KIRO_FILE_CAP = 2 * 1024 * 1024; // bytes, inclusive

export type KiroFileReason = 'json' | 'not-object' | 'list-not-array';
export type ParsedKiroFile = { ok: true; root: Record<string, unknown> } | { ok: false; reason: KiroFileReason };

type Doc = Record<string, unknown>;

const isPlainObject = (value: unknown): value is Doc => typeof value === 'object' && value !== null && !Array.isArray(value);

const has = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);

/** True when a file of `size` bytes may be read and changed (the limit itself is accepted). */
export const isWithinKiroCap = (size: number): boolean => size <= KIRO_FILE_CAP;

function parseWithList(bytes: Buffer, listKey: string): ParsedKiroFile {
  let text = bytes.toString('utf-8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'json' };
  }
  if (!isPlainObject(value)) return { ok: false, reason: 'not-object' };
  if (has(value, listKey) && !Array.isArray(value[listKey])) return { ok: false, reason: 'list-not-array' };
  return { ok: true, root: value };
}

/** `powers`, when present, must be an array. */
export const parseRegistry = (bytes: Buffer): ParsedKiroFile => parseWithList(bytes, 'powers');
/** `installedPowers`, when present, must be an array. */
export const parseInstalled = (bytes: Buffer): ParsedKiroFile => parseWithList(bytes, 'installedPowers');

export const emptyRegistry = (): Doc => ({ powers: [] });
export const emptyInstalled = (): Doc => ({ version: '1.0.0', installedPowers: [], dismissedAutoInstalls: [] });

export interface RegistryEntryInput {
  name: string;
  compiledPath: string;
}
export interface UpsertResult {
  root: Doc;
  /** The entry that was there before, if any. */
  previous?: Doc;
}

const listOf = (root: Doc, key: string): unknown[] => (Array.isArray(root[key]) ? (root[key] as unknown[]) : []);

const entryNamed = (item: unknown, name: string): item is Doc => isPlainObject(item) && item.name === name;

/** An installed entry of ours: the name and the `user-added` registry. */
const isOurInstalled = (item: unknown, name: string): item is Doc => entryNamed(item, name) && item.registryId === 'user-added';

/**
 * Replaces the first entry that `owns` at its index with `make(old)`, drops later duplicates, and appends a new
 * entry when none exists. Everything else keeps value and order. Objects are rebuilt with spread only.
 */
function upsertInList(
  root: Doc,
  key: string,
  owns: (item: unknown) => item is Doc,
  make: (old: Doc | undefined) => Doc
): UpsertResult {
  const list = listOf(root, key);
  const next: unknown[] = [];
  let previous: Doc | undefined;
  for (const item of list) {
    if (!owns(item)) {
      next.push(item);
    } else if (previous === undefined) {
      previous = item;
      next.push(make(item));
    }
  }
  if (previous === undefined) next.push(make(undefined));
  const result: UpsertResult = { root: { ...root, [key]: next } };
  if (previous !== undefined) result.previous = previous;
  return result;
}

/** Sets `name`, `description` ("Custom power from <path>"), `source.type` "local" and `source.path`. Keeps every other field. */
export function upsertRegistryEntry(root: Doc, input: RegistryEntryInput): UpsertResult {
  return upsertInList(
    root,
    'powers',
    (item): item is Doc => entryNamed(item, input.name),
    (old) => ({
      ...(old ?? {}),
      name: input.name,
      description: `Custom power from ${input.compiledPath}`,
      source: { ...(old !== undefined && isPlainObject(old.source) ? old.source : {}), type: 'local', path: input.compiledPath },
    })
  );
}

/** Removes every entry named `name`. With `expectedSourcePath`, an entry with another `source.path` stays. */
export function removeRegistryEntry(
  root: Doc,
  name: string,
  expectedSourcePath?: string
): { root: Doc; removed: boolean; kept?: 'source-changed' } {
  const list = listOf(root, 'powers');
  const next: unknown[] = [];
  let removed = false;
  let kept = false;
  for (const item of list) {
    if (!entryNamed(item, name)) {
      next.push(item);
      continue;
    }
    const path = isPlainObject(item.source) ? item.source.path : undefined;
    if (expectedSourcePath !== undefined && path !== expectedSourcePath) {
      kept = true;
      next.push(item);
    } else {
      removed = true;
    }
  }
  if (!removed) return kept ? { root, removed: false, kept: 'source-changed' } : { root, removed: false };
  const out: { root: Doc; removed: boolean; kept?: 'source-changed' } = { root: { ...root, powers: next }, removed: true };
  if (kept) out.kept = 'source-changed';
  return out;
}

/** Sets `{ name, registryId: 'user-added' }`, in place when an entry of ours exists. An entry of another registry is not touched. */
export function upsertInstalledEntry(root: Doc, name: string): Doc {
  return upsertInList(
    root,
    'installedPowers',
    (item): item is Doc => isOurInstalled(item, name),
    (old) => ({ ...(old ?? {}), name, registryId: 'user-added' })
  ).root;
}

/** Removes every entry of ours (`name` and `registryId` `user-added`). */
export function removeInstalledEntry(root: Doc, name: string): { root: Doc; removed: boolean } {
  const list = listOf(root, 'installedPowers');
  const next = list.filter((item) => !isOurInstalled(item, name));
  if (next.length === list.length) return { root, removed: false };
  return { root: { ...root, installedPowers: next }, removed: true };
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  if (isPlainObject(a)) {
    if (!isPlainObject(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => has(b, k) && deepEqual(a[k], b[k]));
  }
  return false;
}

/** Same value after parsing (key order does not matter). Used to decide whether a file needs a write at all. */
export const sameDocument = (a: Doc, b: Doc): boolean => deepEqual(a, b);

/** 2 spaces, trailing newline. */
export function serializeKiroJson(root: Doc): Buffer {
  return Buffer.from(JSON.stringify(root, null, 2) + '\n', 'utf-8');
}
