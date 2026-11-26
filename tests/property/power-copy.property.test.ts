import { join } from 'node:path';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServerEntry } from '../../src/studio/mcp-snippet.js';
import { buildPowerCopy, findPlainEnvSecrets } from '../../src/studio/power-copy.js';
import { createCompiledFolder, secretEnvName, secretValue, DENY_LISTED_NAMES, SERVER } from '../helpers/power-fixture.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

describe('power-copy properties', () => {
  // Feature: studio-kiro-power-install, Property 7: The Power config holds placeholders only
  it('Property 7: the Power config holds placeholders only', async () => {
    // **Validates: Requirements 5.2, 5.4, 5.7, 5.8**
    await fc.assert(
      fc.asyncProperty(fc.dictionary(secretEnvName, secretValue, { minKeys: 1 }), async (env) => {
        const f = await createCompiledFolder({ env, denyListed: false, links: false });
        cleanups.push(f.cleanup);
        const entry = buildServerEntry({ env }, join(f.dir, 'mcp-server.js'));
        const copy = await buildPowerCopy({ outDir: f.dir, slug: f.slug, entry });
        expect(findPlainEnvSecrets(copy.config)).toEqual([]);
        const text = copy.files.find((x) => x.rel === 'mcp.json')!.bytes.toString('utf-8');
        for (const value of Object.values(env)) expect(text).not.toContain(value);
        for (const [key, value] of Object.entries(entry.env)) {
          if (/^DAEMONIZE_(SECRET_|MODEL_)/.test(key)) expect(value).toBe('${' + key + '}');
        }
        // a plain value under a secret name is reported by name, never by value
        const [name] = Object.keys(env);
        const bad = { mcpServers: { s: { env: { [name!]: env[name!]! } } } };
        const found = findPlainEnvSecrets(bad);
        expect(found).toEqual([name]);
        expect(JSON.stringify(found)).not.toContain(env[name!]!);
      }),
      { numRuns: 100 }
    );
  });

  // Feature: studio-kiro-power-install, Property 9: The copy stays inside the allow-list
  it('Property 9: the copy stays inside the allow-list', async () => {
    // **Validates: Requirements 2.3, 5.1, 5.5, 11.8, 11.9**
    const segment = fc.constantFrom('a', 'b', 'notes', ...DENY_LISTED_NAMES, '.env.local', 'storage-state.json', 'x.vault', 'k.key', 'node_modules', 'sandbox', 'tests');
    const path = fc.tuple(fc.constantFrom('skills', 'node_modules', 'sandbox', 'tests', 'src', '.daemonize', ''), fc.array(segment, { minLength: 1, maxLength: 5 }), fc.constantFrom('.md', '.js', '.ts', ''))
      .map(([top, parts, ext]) => [top, ...parts].filter((p) => p !== '').join('/') + ext)
      .filter((p) => !/(^|\/)(POWER\.md|plugin\.json|mcp\.json|mcp-server\.js)$/.test(p) && !(DENY_LISTED_NAMES as readonly string[]).includes(p.split('/')[0]!) && !p.startsWith(`skills/${SERVER}/`));
    await fc.assert(
      fc.asyncProperty(fc.uniqueArray(path, { maxLength: 12 }), async (paths) => {
        // drop paths that would be both a file and a folder of another path
        const files: Record<string, string> = {};
        for (const p of paths) {
          if (paths.some((q) => q !== p && q.startsWith(p + '/'))) continue;
          files[p] = 'content';
        }
        const f = await createCompiledFolder({ files });
        cleanups.push(f.cleanup);
        const entry = buildServerEntry({ env: f.env }, join(f.dir, 'mcp-server.js'));
        const copy = await buildPowerCopy({ outDir: f.dir, slug: f.slug, entry });
        const deny = [/^\.env/i, /^\.daemonize$/i, /storage-state/i, /\.vault/i, /\.key/i];
        for (const { rel } of copy.files) {
          if (rel === 'POWER.md' || rel === 'plugin.json' || rel === 'mcp.json') continue;
          expect(rel.startsWith('skills/')).toBe(true);
          expect(rel.split('/').some((seg) => deny.some((re) => re.test(seg)))).toBe(false);
          expect(rel.includes('..')).toBe(false);
        }
        expect(copy.files.some((x) => x.rel.endsWith('linked.md'))).toBe(false);
      }),
      { numRuns: 100 }
    );
    // 100 folders on disk: a few seconds alone, far more while the whole suite runs
  }, 120_000);
});
