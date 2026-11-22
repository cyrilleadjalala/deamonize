import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SLUG_PATTERN } from '../../src/studio/app-names.js';
import {
  KIRO_FILE_CAP,
  isWithinKiroCap,
  parseInstalled,
  parseRegistry,
  removeInstalledEntry,
  removeRegistryEntry,
  sameDocument,
  upsertInstalledEntry,
  upsertRegistryEntry,
} from '../../src/studio/power-registry.js';
import { installedDoc, userAddedDoc, extraFields } from '../helpers/power-fixture.js';

const RUNS = { numRuns: 100 };
const NAME = 'sample-app';
const slug = fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,63}$/);
const compiledPath = fc.string({ minLength: 1, maxLength: 30 });
type Doc = Record<string, unknown>;
const list = (d: Doc, key: string): Doc[] => d[key] as Doc[];
const clone = <T>(v: T): T => structuredClone(v);

/** A document that may already hold entries with the Power_Name (one or several). */
const registryWithOurs = fc
  .tuple(userAddedDoc, fc.array(extraFields, { maxLength: 2 }), fc.nat(4))
  .map(([doc, extras, at]) => {
    const powers = [...list(doc, 'powers')];
    for (const e of extras) powers.splice(Math.min(at, powers.length), 0, { ...e, name: NAME, description: 'old', source: { type: 'git', path: 'old' } });
    return { ...doc, powers };
  });
const installedWithOurs = fc
  .tuple(installedDoc, fc.array(extraFields, { maxLength: 2 }), fc.nat(4))
  .map(([doc, extras, at]) => {
    const items = [...list(doc, 'installedPowers')];
    for (const e of extras) items.splice(Math.min(at, items.length), 0, { ...e, name: NAME, registryId: 'user-added' });
    return { ...doc, installedPowers: items };
  });

const notOurs = (items: Doc[]): Doc[] => items.filter((i) => i.name !== NAME);

describe('power-registry properties', () => {
  it('Property 2: Entries not owned are preserved', () => {
    // Feature: studio-kiro-power-install, Property 2: Entries not owned are preserved
    // **Validates: Requirements 2.1, 2.2, 2.8, 2.9, 3.1, 3.2, 3.3, 6.5, 6.6**
    fc.assert(
      fc.property(registryWithOurs, installedWithOurs, compiledPath, (reg, inst, path) => {
        const before = clone({ reg, inst });
        const r = upsertRegistryEntry(reg, { name: NAME, compiledPath: path }).root;
        const i = upsertInstalledEntry(inst, NAME);
        const ours = list(r, 'powers').filter((p) => p.name === NAME);
        expect(ours).toHaveLength(1);
        expect(ours[0]!.source).toMatchObject({ type: 'local', path });
        expect(ours[0]!.description).toBe(`Custom power from ${path}`);
        expect(notOurs(list(r, 'powers'))).toEqual(notOurs(list(before.reg, 'powers')));
        expect(list(i, 'installedPowers').filter((p) => p.name === NAME)).toHaveLength(1);
        expect(list(i, 'installedPowers').find((p) => p.name === NAME)).toMatchObject({ registryId: 'user-added' });
        expect(notOurs(list(i, 'installedPowers'))).toEqual(notOurs(list(before.inst, 'installedPowers')));
        for (const [k, v] of Object.entries(before.reg)) if (k !== 'powers') expect(r[k]).toEqual(v);
        for (const [k, v] of Object.entries(before.inst)) if (k !== 'installedPowers') expect(i[k]).toEqual(v);
        // the inputs are not changed
        expect({ reg, inst }).toEqual(before);
        // an existing entry keeps its unknown fields
        const first = list(before.reg, 'powers').find((p) => p.name === NAME);
        if (first !== undefined) for (const [k, v] of Object.entries(first)) if (!['description', 'source'].includes(k)) expect(ours[0]![k]).toEqual(v);
      }),
      RUNS
    );
  });

  it('Property 3: Add then remove round trip', () => {
    // Feature: studio-kiro-power-install, Property 3: Add then remove round trip
    // **Validates: Requirements 3.7**
    fc.assert(
      fc.property(fc.oneof(userAddedDoc, registryWithOurs), fc.oneof(installedDoc, installedWithOurs), compiledPath, (reg, inst, path) => {
        const holdsReg = list(reg, 'powers').some((p) => p.name === NAME);
        const back = removeRegistryEntry(upsertRegistryEntry(reg, { name: NAME, compiledPath: path }).root, NAME).root;
        if (holdsReg) {
          expect({ ...back, powers: notOurs(list(back, 'powers')) }).toEqual({ ...reg, powers: notOurs(list(reg, 'powers')) });
        } else {
          expect(back).toEqual(reg);
        }
        expect(list(back, 'powers').some((p) => p.name === NAME)).toBe(false);

        const holdsInst = list(inst, 'installedPowers').some((p) => p.name === NAME);
        const backInst = removeInstalledEntry(upsertInstalledEntry(inst, NAME), NAME).root;
        if (holdsInst) {
          expect({ ...backInst, installedPowers: notOurs(list(backInst, 'installedPowers')) }).toEqual({ ...inst, installedPowers: notOurs(list(inst, 'installedPowers')) });
        } else {
          expect(backInst).toEqual(inst);
        }
        expect(list(backInst, 'installedPowers').some((p) => p.name === NAME)).toBe(false);
      }),
      RUNS
    );
  });

  it('Property 4: Upsert is idempotent', () => {
    // Feature: studio-kiro-power-install, Property 4: Upsert is idempotent
    // **Validates: Requirements 3.8, 2.1, 2.2**
    fc.assert(
      fc.property(fc.oneof(userAddedDoc, registryWithOurs), fc.oneof(installedDoc, installedWithOurs), compiledPath, (reg, inst, path) => {
        const input = { name: NAME, compiledPath: path };
        const once = upsertRegistryEntry(reg, input).root;
        const twice = upsertRegistryEntry(once, input).root;
        expect(twice).toEqual(once);
        expect(sameDocument(once, twice)).toBe(true);
        const i1 = upsertInstalledEntry(inst, NAME);
        const i2 = upsertInstalledEntry(i1, NAME);
        expect(i2).toEqual(i1);
        expect(sameDocument(i1, i2)).toBe(true);
      }),
      RUNS
    );
  });

  it('Property 5: Unrecognized Kiro files are refused', () => {
    // Feature: studio-kiro-power-install, Property 5: Unrecognized Kiro files are refused
    // **Validates: Requirements 6.1, 6.2, 6.3, 6.4**
    const notJson = fc.string({ maxLength: 40 }).filter((s) => {
      try {
        JSON.parse(s);
        return false;
      } catch {
        return true;
      }
    });
    const notObject = fc.oneof(fc.array(fc.jsonValue({ maxDepth: 1 }), { maxLength: 3 }), fc.string(), fc.integer(), fc.boolean(), fc.constant(null));
    const notArray = fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null), fc.dictionary(fc.string({ maxLength: 4 }), fc.integer(), { maxKeys: 2 }));
    fc.assert(
      fc.property(notJson, notObject, notArray, extraFields, fc.integer({ min: 0, max: 2 * KIRO_FILE_CAP }), (text, top, bad, extra, size) => {
        for (const parse of [parseRegistry, parseInstalled]) expect(parse(Buffer.from(text))).toEqual({ ok: false, reason: 'json' });
        for (const parse of [parseRegistry, parseInstalled]) expect(parse(Buffer.from(JSON.stringify(top)))).toEqual({ ok: false, reason: 'not-object' });
        expect(parseRegistry(Buffer.from(JSON.stringify({ ...extra, powers: bad })))).toEqual({ ok: false, reason: 'list-not-array' });
        expect(parseInstalled(Buffer.from(JSON.stringify({ ...extra, installedPowers: bad })))).toEqual({ ok: false, reason: 'list-not-array' });
        expect(isWithinKiroCap(size)).toBe(size <= 2097152);
      }),
      RUNS
    );
    expect(isWithinKiroCap(2097152)).toBe(true);
    expect(isWithinKiroCap(2097153)).toBe(false);
  });

  it('Property 6: Names are validated before any path is built', () => {
    // Feature: studio-kiro-power-install, Property 6: Names are validated before any path is built
    // **Validates: Requirements 6.11**
    const rule = /^[a-z0-9][a-z0-9-]{0,63}$/;
    const bad = fc.oneof(
      fc.string({ maxLength: 80 }),
      fc.constantFrom('', '..', '.', '../x', 'a/b', 'a\\b', 'C:\\x', 'c:', '-a', 'A', 'a b', 'a\n'),
      fc.stringMatching(/^[a-z0-9][a-z0-9-]{64,90}$/),
      fc.tuple(slug, fc.constantFrom('/', '\\', '..', ':', '\0', ' ')).map(([s, c]) => s + c)
    );
    fc.assert(
      fc.property(bad, (name) => {
        expect(SLUG_PATTERN.test(name)).toBe(rule.test(name));
        if (!rule.test(name)) expect(SLUG_PATTERN.test(name)).toBe(false);
      }),
      RUNS
    );
    fc.assert(fc.property(slug, (name) => SLUG_PATTERN.test(name)), RUNS);
  });
});
