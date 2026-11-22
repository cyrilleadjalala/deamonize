import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PowerError } from '../../src/studio/contracts.js';
import { buildServerEntry } from '../../src/studio/mcp-snippet.js';
import { POWER_COPY_TOO_LARGE, POWER_NOT_COMPILED } from '../../src/studio/messages/power.js';
import { buildPowerCopy, findPlainEnvSecrets } from '../../src/studio/power-copy.js';
import { createCompiledFolder, type CompiledFolder } from '../helpers/power-fixture.js';

const folders: CompiledFolder[] = [];
afterEach(async () => {
  while (folders.length > 0) await folders.pop()!.cleanup();
});
async function folder(options: Parameters<typeof createCompiledFolder>[0] = {}): Promise<CompiledFolder> {
  const f = await createCompiledFolder(options);
  folders.push(f);
  return f;
}
const entryFor = (f: CompiledFolder) => buildServerEntry({ env: f.env }, join(f.dir, 'mcp-server.js'));
const rels = (files: Array<{ rel: string }>): string[] => files.map((x) => x.rel).sort();

describe('buildPowerCopy', () => {
  it('copies only the allow-list and a rebuilt mcp.json', async () => {
    const f = await folder();
    const copy = await buildPowerCopy({ outDir: f.dir, slug: f.slug, entry: entryFor(f) });
    expect(rels(copy.files)).toEqual(['POWER.md', 'mcp.json', `skills/${f.slug}/SKILL.md`].sort());
    const mcp = copy.files.find((x) => x.rel === 'mcp.json')!.bytes.toString('utf-8');
    for (const value of Object.values(f.env)) expect(mcp).not.toContain(value);
    expect(findPlainEnvSecrets(copy.config)).toEqual([]);
  });

  it('copies plugin.json when POWER.md is missing', async () => {
    const f = await folder({ files: { 'plugin.json': '{}' } });
    await rm(join(f.dir, 'POWER.md'));
    const copy = await buildPowerCopy({ outDir: f.dir, slug: f.slug, entry: entryFor(f) });
    expect(rels(copy.files)).toContain('plugin.json');
    expect(rels(copy.files)).not.toContain('POWER.md');
  });

  it('skips every deny name under skills/', async () => {
    const names = ['.env', '.env.local', '.daemonize/state.json', 'storage-state.json', 'a.vault', 'my.key'];
    const files: Record<string, string> = { 'skills/ok/keep.md': 'x' };
    for (const n of names) files[`skills/ok/${n}`] = 'secret';
    const f = await folder({ files });
    const copy = await buildPowerCopy({ outDir: f.dir, slug: f.slug, entry: entryFor(f) });
    expect(rels(copy.files).filter((r) => r.startsWith('skills/ok/'))).toEqual(['skills/ok/keep.md']);
  });

  it('skips a link under skills/', async () => {
    const f = await folder();
    const copy = await buildPowerCopy({ outDir: f.dir, slug: f.slug, entry: entryFor(f) });
    expect(rels(copy.files).some((r) => r.endsWith('linked.md'))).toBe(false);
  });

  it('never reads .js, .ts, node_modules, sandbox or tests', async () => {
    const f = await folder({ files: { 'node_modules/x/index.js': 'x', 'sandbox/Dockerfile': 'x', 'tests/a.ts': 'x', 'replay.js': 'x' } });
    const copy = await buildPowerCopy({ outDir: f.dir, slug: f.slug, entry: entryFor(f) });
    expect(rels(copy.files).every((r) => r === 'POWER.md' || r === 'mcp.json' || r === 'plugin.json' || r.startsWith('skills/'))).toBe(true);
  });

  it('skips folders deeper than 4 levels under skills/', async () => {
    const f = await folder({ files: { 'skills/a/b/c/ok.md': 'x', 'skills/a/b/c/d/deep.md': 'x' } });
    const copy = await buildPowerCopy({ outDir: f.dir, slug: f.slug, entry: entryFor(f) });
    expect(rels(copy.files)).toContain('skills/a/b/c/ok.md');
    expect(rels(copy.files)).not.toContain('skills/a/b/c/d/deep.md');
  });

  it('refuses more than 100 skill files, a file over 1 MiB and a total over 8 MiB', async () => {
    const many = await folder();
    await mkdir(join(many.dir, 'skills', 'bulk'), { recursive: true });
    for (let i = 0; i < 101; i++) await writeFile(join(many.dir, 'skills', 'bulk', `f${i}.md`), 'x');
    await expect(buildPowerCopy({ outDir: many.dir, slug: many.slug, entry: entryFor(many) })).rejects.toMatchObject({ status: 409, message: POWER_COPY_TOO_LARGE });

    const big = await folder({ files: { 'skills/big.md': 'x'.repeat(1024 * 1024 + 1) } });
    await expect(buildPowerCopy({ outDir: big.dir, slug: big.slug, entry: entryFor(big) })).rejects.toMatchObject({ message: POWER_COPY_TOO_LARGE });

    const files: Record<string, string> = {};
    for (let i = 0; i < 9; i++) files[`skills/s/p${i}.md`] = 'x'.repeat(1024 * 1024);
    const total = await folder({ files });
    await expect(buildPowerCopy({ outDir: total.dir, slug: total.slug, entry: entryFor(total) })).rejects.toMatchObject({ message: POWER_COPY_TOO_LARGE });
  });

  it('throws 409 POWER_NOT_COMPILED without POWER.md and plugin.json', async () => {
    const f = await folder();
    await rm(join(f.dir, 'POWER.md'));
    const error = await buildPowerCopy({ outDir: f.dir, slug: f.slug, entry: entryFor(f) }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PowerError);
    expect(error).toMatchObject({ status: 409, message: POWER_NOT_COMPILED });
  });

  it('keeps $schema only for an https string of at most 200 characters', async () => {
    const f = await folder();
    const entry = entryFor(f);
    const run = (sourceSchema: string) => buildPowerCopy({ outDir: f.dir, slug: f.slug, entry, sourceSchema });
    expect((await run('https://example.com/s.json')).config.$schema).toBe('https://example.com/s.json');
    expect((await run('http://example.com/s.json')).config).not.toHaveProperty('$schema');
    expect((await run('https://' + 'a'.repeat(200))).config).not.toHaveProperty('$schema');
  });

  it('leaves the Compiled_Folder mcp.json unchanged', async () => {
    const f = await folder();
    const before = await readFile(join(f.dir, 'mcp.json'));
    await buildPowerCopy({ outDir: f.dir, slug: f.slug, entry: entryFor(f) });
    expect((await readFile(join(f.dir, 'mcp.json'))).equals(before)).toBe(true);
  });
});

describe('findPlainEnvSecrets', () => {
  const wrap = (env: Record<string, unknown>) => ({ mcpServers: { s: { env } } });

  it('accepts placeholders and the five plain keys', () => {
    expect(
      findPlainEnvSecrets(
        wrap({
          DAEMONIZE_SECRET_X: '${DAEMONIZE_SECRET_X}',
          DAEMONIZE_MODEL_API_KEY: '${DAEMONIZE_MODEL_API_KEY}',
          DAEMONIZE_MODE: 'strict',
          DAEMONIZE_DATA_DIR: 'd',
          DAEMONIZE_APP_KEY: 'k',
          DAEMONIZE_ASK_BEFORE_CHANGES: 'true',
          DAEMONIZE_APPROVAL_TIMEOUT_MS: '90000',
        })
      )
    ).toEqual([]);
  });

  it('reports plain values under secret names and unknown keys, by name only', () => {
    const value = 'plain-value-123';
    const found = findPlainEnvSecrets(wrap({ DAEMONIZE_SECRET_X: value, DAEMONIZE_MODEL_NAME: '${OTHER}', OTHER_TOKEN: value }));
    expect(found).toEqual(['DAEMONIZE_MODEL_NAME', 'DAEMONIZE_SECRET_X', 'OTHER_TOKEN']);
    expect(JSON.stringify(found)).not.toContain(value);
  });

  it('rewrites a plain value under a secret name to its placeholder when the entry is rebuilt', () => {
    const entry = buildServerEntry({ env: { DAEMONIZE_SECRET_X: 'plain-value-123' } }, 'x.js');
    expect(entry.env.DAEMONIZE_SECRET_X).toBe('${DAEMONIZE_SECRET_X}');
    expect(findPlainEnvSecrets({ mcpServers: { s: entry } })).toEqual([]);
  });
});
