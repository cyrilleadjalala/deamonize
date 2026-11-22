import { describe, expect, it } from 'vitest';
import {
  KIRO_FILE_CAP,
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
} from '../../src/studio/power-registry.js';

const input = { name: 'sample-app', compiledPath: 'C:\\out\\sample-app' };
const buf = (v: unknown): Buffer => Buffer.from(JSON.stringify(v));
const other = { name: 'other', description: 'd', source: { type: 'local', path: 'x' }, autoInstall: true };

describe('power-registry', () => {
  it('adds an entry to an empty registry', () => {
    const { root, previous } = upsertRegistryEntry(emptyRegistry(), input);
    expect(previous).toBeUndefined();
    expect(root).toEqual({
      powers: [{ name: 'sample-app', description: 'Custom power from C:\\out\\sample-app', source: { type: 'local', path: 'C:\\out\\sample-app' } }],
    });
  });

  it('replaces an existing entry in place and keeps unknown fields', () => {
    const old = { name: 'sample-app', description: 'old', source: { type: 'git', path: 'old', extra: 1 }, autoInstall: true };
    const { root, previous } = upsertRegistryEntry({ keep: 1, powers: [other, old, { ...old }] }, input);
    expect(previous).toEqual(old);
    expect(root.keep).toBe(1);
    expect(root.powers).toEqual([
      other,
      { name: 'sample-app', description: 'Custom power from C:\\out\\sample-app', source: { type: 'local', path: 'C:\\out\\sample-app', extra: 1 }, autoInstall: true },
    ]);
  });

  it('removes the entry and leaves the others', () => {
    const { root } = upsertRegistryEntry({ powers: [other] }, input);
    const out = removeRegistryEntry(root, 'sample-app');
    expect(out.removed).toBe(true);
    expect(out.root).toEqual({ powers: [other] });
  });

  it('keeps an entry whose source path changed when a path is expected', () => {
    const { root } = upsertRegistryEntry(emptyRegistry(), input);
    const out = removeRegistryEntry(root, 'sample-app', 'elsewhere');
    expect(out).toEqual({ root, removed: false, kept: 'source-changed' });
  });

  it('adds, keeps unknown fields of and removes an installed entry', () => {
    const doc = { version: '1.0.0', installedPowers: [{ name: 'a', registryId: 'x' }, { name: 'sample-app', registryId: 'user-added', note: 1 }], dismissedAutoInstalls: ['z'] };
    const once = upsertInstalledEntry(doc, 'sample-app');
    expect(once).toEqual(doc);
    const removed = removeInstalledEntry(once, 'sample-app');
    expect(removed.removed).toBe(true);
    expect(removed.root).toEqual({ ...doc, installedPowers: [{ name: 'a', registryId: 'x' }] });
    expect(upsertInstalledEntry(emptyInstalled(), 'n')).toEqual({ version: '1.0.0', installedPowers: [{ name: 'n', registryId: 'user-added' }], dismissedAutoInstalls: [] });
  });

  it('does not take an entry of another registry for its own', () => {
    const doc = { installedPowers: [{ name: 'sample-app', registryId: 'other' }] };
    const added = upsertInstalledEntry(doc, 'sample-app');
    expect(added.installedPowers).toHaveLength(2);
    expect(removeInstalledEntry(added, 'sample-app').root).toEqual(doc);
  });

  it('parses a valid file and a file with a BOM', () => {
    expect(parseRegistry(buf({ powers: [] })).ok).toBe(true);
    expect(parseInstalled(Buffer.concat([Buffer.from('\uFEFF'), buf({})])).ok).toBe(true);
  });

  it('refuses invalid JSON', () => {
    expect(parseRegistry(Buffer.from('{nope'))).toEqual({ ok: false, reason: 'json' });
    expect(parseInstalled(Buffer.from(''))).toEqual({ ok: false, reason: 'json' });
  });

  it('refuses a top-level value that is not an object, and a list that is not an array', () => {
    for (const v of [[], 'x', 3, null]) {
      expect(parseRegistry(buf(v))).toEqual({ ok: false, reason: 'not-object' });
      expect(parseInstalled(buf(v))).toEqual({ ok: false, reason: 'not-object' });
    }
    expect(parseRegistry(buf({ powers: {} }))).toEqual({ ok: false, reason: 'list-not-array' });
    expect(parseInstalled(buf({ installedPowers: 'x' }))).toEqual({ ok: false, reason: 'list-not-array' });
    expect(parseRegistry(buf({ installedPowers: 'x' })).ok).toBe(true);
  });

  it('accepts exactly 2,097,152 bytes and refuses one more', () => {
    expect(KIRO_FILE_CAP).toBe(2097152);
    const head = '{"powers":[],"pad":"';
    const tail = '"}';
    const make = (size: number): Buffer => Buffer.from(head + 'a'.repeat(size - head.length - tail.length) + tail);
    const exact = make(KIRO_FILE_CAP);
    const over = make(KIRO_FILE_CAP + 1);
    expect(exact.length).toBe(2097152);
    expect(isWithinKiroCap(exact.length)).toBe(true);
    expect(parseRegistry(exact).ok).toBe(true);
    expect(isWithinKiroCap(over.length)).toBe(false);
  });

  it('builds the minimal documents of a missing file', () => {
    expect(emptyRegistry()).toEqual({ powers: [] });
    expect(emptyInstalled()).toEqual({ version: '1.0.0', installedPowers: [], dismissedAutoInstalls: [] });
  });

  it('is idempotent: a second add changes nothing', () => {
    const once = upsertRegistryEntry({ powers: [other] }, input).root;
    const twice = upsertRegistryEntry(once, input).root;
    expect(sameDocument(once, twice)).toBe(true);
    const i1 = upsertInstalledEntry(emptyInstalled(), 'n');
    expect(sameDocument(i1, upsertInstalledEntry(i1, 'n'))).toBe(true);
  });

  it('sameDocument ignores key order but sees a value change', () => {
    expect(sameDocument({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true);
    expect(sameDocument({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameDocument({ a: [1] }, { a: [1, 2] })).toBe(false);
  });

  it('round trip: add then remove gives the original document', () => {
    const reg = { top: 1, powers: [other] };
    const added = upsertRegistryEntry(reg, input).root;
    expect(removeRegistryEntry(added, 'sample-app').root).toEqual(reg);
    const inst = emptyInstalled();
    expect(removeInstalledEntry(upsertInstalledEntry(inst, 'n'), 'n').root).toEqual(inst);
  });

  it('serializes with 2 spaces and a trailing newline, and treats __proto__ as data', () => {
    const parsed = parseRegistry(Buffer.from('{"__proto__":{"polluted":true},"powers":[]}'));
    if (!parsed.ok) throw new Error('should parse');
    const { root } = upsertRegistryEntry(parsed.root, input);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(root)).toBe(Object.prototype);
    expect(Object.keys(root)).toContain('__proto__');
    expect(serializeKiroJson({ a: 1 }).toString()).toBe('{\n  "a": 1\n}\n');
  });
});
