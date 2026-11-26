import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
vi.setConfig({ testTimeout: 180000, hookTimeout: 180000 });
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readFile, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { startStudio, type StudioHandle } from '../../src/studio/server.js';
import { deriveSlug } from '../../src/studio/app-names.js';
import { removeDir } from '../helpers/cleanup.js';
import { rawRequest } from '../helpers/http.js';

// One folder, two sites, one real Studio: each site gets its own workflow file and its own compiled tool.
const workspaceRoot = resolve(import.meta.dirname, '../..');
const page = (title: string): string => `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1><a href="/next">Open ${title}</a></body></html>`;

describe('Studio with two applications in one folder', () => {
  let sites: Server[] = [];
  let urls: string[] = [];
  let base: string;
  let dir: string;
  let studio: StudioHandle;
  const browsers: Browser[] = [];
  let launchSpy: { mockRestore(): void } | undefined;

  beforeAll(async () => {
    for (const title of ['Shop', 'Library']) {
      const server = createServer((_req, res) => {
        res.setHeader('content-type', 'text/html');
        res.end(page(title));
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      sites.push(server);
      urls.push(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    }
    base = await mkdtemp(join(tmpdir(), 'studio-apps-'));
    dir = join(base, 'project');
    // Dependencies come from the repository, so no compile runs npm install
    for (const url of urls) {
      const folder = join(dir, deriveSlug({ origin: new URL(url).origin }));
      await mkdir(folder, { recursive: true });
      await symlink(join(workspaceRoot, 'node_modules'), join(folder, 'node_modules'), 'junction');
    }
    const chromiumEnv: Record<string, string> = process.env.DAEMONIZE_CHROMIUM_PATH ? { DAEMONIZE_CHROMIUM_PATH: process.env.DAEMONIZE_CHROMIUM_PATH } : {};
    studio = await startStudio({
      workflowFile: join(dir, 'daemonize.workflows.json'),
      outDir: join(dir, 'out'),
      env: { ...chromiumEnv, DAEMONIZE_DATA_DIR: join(base, 'appdata'), DAEMONIZE_VAULT_KEY_PROVIDER: 'file' },
    });
    const original = chromium.launch.bind(chromium);
    launchSpy = vi.spyOn(chromium, 'launch').mockImplementation(async (options) => {
      const browser = await original({ ...options, headless: true });
      browsers.push(browser);
      return browser;
    });
  });

  afterAll(async () => {
    launchSpy?.mockRestore();
    for (const browser of browsers) await browser.close().catch(() => undefined);
    await studio?.close();
    for (const server of sites) await new Promise<void>((done) => server.close(() => done()));
    sites = [];
    urls = [];
    if (base) await removeDir(base);
  });

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await rawRequest(
      studio, method, path,
      { host: `127.0.0.1:${studio.port}`, 'x-studio-token': studio.token, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body === undefined ? undefined : JSON.stringify(body)
    );
    return { status: res.status, json: (res.text === '' ? {} : JSON.parse(res.text)) as Record<string, any> };
  };
  const apps = async (): Promise<Array<{ id: string; origin?: string; workflows: number; active: boolean }>> => (await call('GET', '/api/apps')).json.apps;
  const labels = async (): Promise<string[]> => (await call('GET', '/api/workflows')).json.workflows.map((w: { label: string }) => w.label);
  const finished = () => expect.poll(async () => (await call('GET', '/api/record/status')).json.state, { timeout: 120000 }).toMatch(/done|error/);

  /** Record one click on a site and end the recording from the Studio. */
  const record = async (name: string, url: string, title: string): Promise<void> => {
    const before = browsers.length;
    expect((await call('POST', '/api/record/start', { name, url })).status).toBe(202);
    await expect.poll(() => browsers.length, { timeout: 60000 }).toBeGreaterThan(before);
    const browser = browsers[browsers.length - 1]!;
    await expect.poll(async () => (await browser.contexts()[0]?.pages()[0]?.locator('[data-daemonize-panel]').count()) ?? 0, { timeout: 60000 }).toBe(1);
    // While it runs, the application can not be changed under it
    expect((await call('POST', '/api/apps/select', { id: 'main' })).status).toBe(409);
    await browser.contexts()[0]!.pages()[0]!.getByRole('link', { name: `Open ${title}` }).click();
    await expect.poll(async () => (await call('GET', '/api/record/status')).json.steps).toBe(1);
    expect((await call('POST', '/api/record/stop', {})).status).toBe(202);
    await finished();
    expect((await call('GET', '/api/record/status')).json.state).toBe('done');
  };

  it('records two sites one after the other, each into its own file and tool', async () => {
    await record('Open the shop', urls[0]!, 'Shop');
    await record('Open the library', urls[1]!, 'Library');

    const list = await apps();
    expect(list.map((a) => [a.origin, a.workflows, a.active])).toEqual([
      [new URL(urls[0]!).origin, 1, false],
      [new URL(urls[1]!).origin, 1, true],
    ]);
    expect(await labels()).toEqual(['Open the library']);
    // The first file holds the first site only
    const first = JSON.parse(await readFile(join(dir, 'daemonize.workflows.json'), 'utf-8')) as { startUrl: string; workflows: unknown[] };
    expect(first.startUrl).toBe(urls[0]);
    expect(first.workflows).toHaveLength(1);
    for (const url of urls) {
      expect((await stat(join(dir, deriveSlug({ origin: new URL(url).origin }), 'mcp-server.js'))).isFile()).toBe(true);
    }
  });

  it('shows the application that is chosen, and refuses one that does not exist', async () => {
    expect((await call('POST', '/api/apps/select', { id: 'main' })).status).toBe(200);
    expect(await labels()).toEqual(['Open the shop']);
    expect((await call('POST', '/api/apps/select', { id: '../daemonize' })).status).toBe(404);
    expect((await call('POST', '/api/apps/select', { id: 'nothing-here' })).status).toBe(404);
    expect(await labels()).toEqual(['Open the shop']);
  });

  it('records into the file that already holds the site, whatever is shown', async () => {
    await record('Open the library again', urls[1]!, 'Library');
    expect(await labels()).toEqual(['Open the library', 'Open the library again']);
    expect((await apps()).map((a) => a.workflows)).toEqual([1, 2]);
  });
});
