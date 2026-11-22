// checkpoint-only: needs G-D, G-E, G-F
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, readFile, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { startStudio, type StudioHandle } from '../../src/studio/server.js';
import { createCompiledFolder, createPowerHome, snapshotTree, type CompiledFolder, type PowerHome } from '../helpers/power-fixture.js';
import { rawRequest } from '../helpers/http.js';
import { removeDir } from '../helpers/cleanup.js';

vi.setConfig({ testTimeout: 60000, hookTimeout: 60000 });

/** Read-only snapshot: every path below `dir` with its mtime. A missing folder gives []. */
async function listing(dir: string): Promise<string[]> {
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
      const s = await stat(p);
      found.push(`${p} ${s.mtimeMs}`);
      if (e.isDirectory()) await walk(p);
    }
  };
  await walk(dir);
  return found.sort();
}

// Auto-update is not reachable through the HTTP API: the server runs it only after a compile (server.ts calls
// power.runAutoAdd), and /api/power/auto-add only reads or disables the setting. The unit tests cover it.
describe('Studio Kiro Power mode on a temporary home', () => {
  let work: string;
  let home: PowerHome;
  let tool: CompiledFolder;
  let handle: StudioHandle | undefined;

  beforeEach(async () => {
    work = await mkdtemp(join(tmpdir(), 'studio-power-mode-'));
  });
  afterEach(async () => {
    await handle?.close();
    handle = undefined;
    await tool?.cleanup();
    await home?.cleanup();
    await removeDir(work);
  });

  it('previews, installs, reports, and removes without touching another Power or the real ~/.kiro', async () => {
    const realPowers = join(homedir(), '.kiro', 'powers');
    const realBefore = await listing(realPowers);

    home = await createPowerHome({
      installed: { version: '1.0.0', installedPowers: [{ name: 'other-power', registryId: 'user-added', xKeep: [1, 2] }], dismissedAutoInstalls: [] },
      userAdded: { xTop: true, powers: [{ name: 'other-power', description: 'd', source: { type: 'local', path: 'p' }, autoInstall: true }] },
      installedNames: ['other-power'],
    });
    tool = await createCompiledFolder({ links: false });
    const secrets = Object.values(tool.env);
    expect(secrets.every((s) => s.length >= 8)).toBe(true);

    const otherBefore = {
      installed: await readFile(home.installed),
      userAdded: await readFile(home.userAdded),
      tree: await snapshotTree(join(home.installedDir, 'other-power')),
    };

    handle = await startStudio({
      workflowFile: join(work, 'daemonize.workflows.json'),
      outDir: tool.dir,
      staticDir: join(work, 'ui'),
      env: { DAEMONIZE_DATA_DIR: join(work, 'appdata') },
      home: home.home,
    });
    const h = handle;
    const answers: string[] = [];
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await rawRequest(
        h,
        method,
        path,
        { host: `127.0.0.1:${h.port}`, 'x-studio-token': h.token, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body === undefined ? undefined : JSON.stringify(body)
      );
      answers.push(res.text);
      return { status: res.status, json: res.text === '' ? undefined : (JSON.parse(res.text) as Record<string, any>) };
    };

    const preview = await call('POST', '/api/power/preview', { scope: 'global', mode: 'power' });
    expect(preview.status).toBe(200);
    expect(preview.json?.mode).toBe('power');
    expect(Array.isArray(preview.json?.files)).toBe(true);
    expect((preview.json?.files as unknown[]).length).toBeGreaterThan(0);

    const done = await call('POST', '/api/power/install', { confirmationId: preview.json?.confirmationId, kiroPath: preview.json?.kiroPath, scope: 'global', mode: 'power' });
    expect(done.status).toBe(200);

    const info = await call('GET', '/api/power/info');
    expect(info.status).toBe(200);
    expect(info.json?.kiroPowersExists).toBe(true);
    expect(info.json?.installs).toEqual(expect.arrayContaining([expect.objectContaining({ mode: 'power', scope: 'global' })]));

    const removed = await call('POST', '/api/power/remove', { scope: 'global' });
    expect(removed.status).toBe(200);

    // The other Power: same bytes, same fields, same folder
    expect((await readFile(home.installed)).equals(otherBefore.installed)).toBe(true);
    expect((await readFile(home.userAdded)).equals(otherBefore.userAdded)).toBe(true);
    expect(await snapshotTree(join(home.installedDir, 'other-power'))).toEqual(otherBefore.tree);

    // The real ~/.kiro/powers was only read
    expect(await listing(realPowers)).toEqual(realBefore);

    // No secret value in any answer or written file
    const written = [...(await snapshotTree(home.kiro)), ...(await snapshotTree(join(work, 'appdata')))];
    for (const s of secrets) {
      expect(answers.some((a) => a.includes(s))).toBe(false);
      expect(written.some((w) => w.split(':').pop() !== undefined && Buffer.from(w.split(':').pop() as string, 'hex').includes(s))).toBe(false);
    }
  });
});
