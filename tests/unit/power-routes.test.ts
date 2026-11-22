import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startStudio, type StudioHandle } from '../../src/studio/server.js';
import { PowerError, type PowerInstaller } from '../../src/studio/contracts.js';
import { POWER_MODE_INVALID, POWER_UNEXPECTED_FIELD } from '../../src/studio/messages/power.js';
import { FAKE_SECRET_VALUE, SERVER, writeCompiledOutput } from '../helpers/power-fixture.js';
import { rawRequest } from '../helpers/http.js';
import { removeDir } from '../helpers/cleanup.js';

vi.setConfig({ testTimeout: 60000, hookTimeout: 60000 });

/** The six Power routes, through the real dispatcher: remote refusal, method, unknown field, scope. */
describe('Power routes through the Studio', () => {
  let dir: string;
  let ws: string;
  let local: StudioHandle;
  let remote: StudioHandle;
  const JSON_HEADERS = { 'content-type': 'application/json' };
  const call = (h: StudioHandle, method: string, path: string, body?: unknown) =>
    rawRequest(h, method, path, { host: `127.0.0.1:${h.port}`, 'x-studio-token': h.token, ...(body === undefined ? {} : JSON_HEADERS) }, body === undefined ? undefined : JSON.stringify(body));
  const json = (text: string) => JSON.parse(text) as Record<string, any>;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'power-routes-'));
    ws = join(dir, 'ws');
    await mkdir(ws, { recursive: true });
    await mkdir(join(dir, 'ui'), { recursive: true });
    const out = join(dir, 'out');
    await writeCompiledOutput(out);
    const base = { workflowFile: join(dir, 'w.json'), outDir: out, staticDir: join(dir, 'ui'), env: { DAEMONIZE_DATA_DIR: join(dir, 'appdata') }, home: join(dir, 'home') };
    local = await startStudio(base);
    remote = await startStudio({ ...base, host: '0.0.0.0', allowRemote: true });
  });
  afterAll(async () => {
    await local.close();
    await remote.close();
    await removeDir(dir);
  });

  const routes: Array<[string, string[]]> = [
    ['/api/power/info', ['GET']],
    ['/api/power/snippet', ['GET']],
    ['/api/power/preview', ['POST']],
    ['/api/power/install', ['POST']],
    ['/api/power/remove', ['POST']],
    ['/api/power/auto-add', ['GET', 'POST']],
  ];

  it('answers 403 from a remote listener on every route and method', async () => {
    for (const [path, methods] of routes) {
      for (const method of methods) {
        const res = await call(remote, method, path, method === 'POST' ? {} : undefined);
        expect(res.status, `${method} ${path}`).toBe(403);
      }
    }
  });

  it('answers 405 for a method a route does not define', async () => {
    for (const [path, methods] of routes) {
      if (methods.length > 1) continue;
      const wrong = methods[0] === 'GET' ? 'POST' : 'GET';
      const res = await call(local, wrong, path, wrong === 'POST' ? {} : undefined);
      expect(res.status, path).toBe(405);
    }
  });

  it('answers 400 for an unknown body field on every POST route', async () => {
    const bodies: Record<string, Record<string, unknown>> = {
      '/api/power/preview': { scope: 'global', extra: 1 },
      '/api/power/install': { confirmationId: 'x', kiroPath: 'y', scope: 'global', extra: 1 },
      '/api/power/remove': { scope: 'global', extra: 1 },
      '/api/power/auto-add': { enabled: false, extra: 1 },
    };
    for (const [path, body] of Object.entries(bodies)) {
      const res = await call(local, 'POST', path, body);
      expect(res.status, path).toBe(400);
    }
  });

  it('answers 400 POWER_SCOPE_INVALID for a bad scope, and 400 for an auto-add body that is not enabled:false', async () => {
    for (const path of ['/api/power/preview', '/api/power/install', '/api/power/remove']) {
      for (const scope of [undefined, 'both', 5, null]) {
        const res = await call(local, 'POST', path, { scope, confirmationId: 'x', kiroPath: 'y' } as never);
        expect(res.status, `${path} ${String(scope)}`).toBe(400);
      }
    }
    expect((await call(local, 'POST', '/api/power/auto-add', { enabled: true })).status).toBe(400);
    expect((await call(local, 'POST', '/api/power/auto-add', {})).status).toBe(400);
  });

  it('answers a refused install with 409, and the working routes with names, paths and booleans only', async () => {
    const info = await call(local, 'GET', '/api/power/info');
    expect(info.status).toBe(200);
    expect(json(info.text)).toMatchObject({ available: true, serverName: SERVER, kiroHomeExists: false, installs: [] });
    const refused = await call(local, 'POST', '/api/power/install', { confirmationId: 'nope', kiroPath: 'x', scope: 'global' });
    expect(refused.status).toBe(409);
    expect((await call(local, 'POST', '/api/power/remove', { scope: 'global' })).status).toBe(409);
    const state = await call(local, 'GET', '/api/power/auto-add');
    expect(json(state.text)).toMatchObject({ enabled: false });
    const off = await call(local, 'POST', '/api/power/auto-add', { enabled: false });
    expect(off.status).toBe(200);
    const preview = await call(local, 'POST', '/api/power/preview', { scope: 'global' });
    expect(preview.status).toBe(200);
    const done = await call(local, 'POST', '/api/power/install', { confirmationId: json(preview.text).confirmationId, kiroPath: json(preview.text).kiroPath, scope: 'global', autoAdd: true });
    expect(done.status).toBe(200);
    expect(typeof json(done.text).autoAddSaved).toBe('boolean');
    expect(json(preview.text).requiredSecrets).toEqual(['PASSWORD', 'TOTP']);
    expect(json(done.text).requiredSecrets).toEqual(['PASSWORD', 'TOTP']);
    const snippet = await call(local, 'GET', '/api/power/snippet');
    for (const res of [info, refused, state, off, preview, done, snippet]) expect(res.text).not.toContain(FAKE_SECRET_VALUE);
    const removed = await call(local, 'POST', '/api/power/remove', { scope: 'global' });
    expect(removed.status).toBe(200);
    expect(Array.isArray(json(removed.text).removed)).toBe(true);
  });
});

/** Mode field and guards, against a fake installer that records every call. */
describe('Power routes: mode, guards and writes, with a fake installer', () => {
  let dir: string;
  let local: StudioHandle;
  let remote: StudioHandle;
  let sample: StudioHandle;
  const calls: Array<{ method: string; request: Record<string, unknown> }> = [];
  const fake = {
    async info() { return { available: true, installs: [] }; },
    async preview(request: Record<string, unknown>) {
      calls.push({ method: 'preview', request });
      if (request.mode === 'power' && request.scope === 'project') throw new PowerError(400, 'Power mode needs the global scope.');
      return { confirmationId: 'c', kiroPath: 'k' };
    },
    async install(request: Record<string, unknown>) {
      calls.push({ method: 'install', request });
      return { written: [] };
    },
    async remove() { return { removed: [] }; },
    async snippet() { return ''; },
    async getAutoAdd() { return { enabled: false, writable: true }; },
    async disableAutoAdd() { return { enabled: false, writable: true }; },
    async runAutoAdd() { return { status: 'disabled' }; },
  } as unknown as PowerInstaller;
  const headers = (h: StudioHandle, extra: Record<string, string> = {}) => ({ host: `127.0.0.1:${h.port}`, 'content-type': 'application/json', ...extra });
  const post = (h: StudioHandle, path: string, body: unknown, token: string | null = h.token) =>
    rawRequest(h, 'POST', path, headers(h, token === null ? {} : { 'x-studio-token': token }), JSON.stringify(body));

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'power-routes-fake-'));
    await mkdir(join(dir, 'ui'), { recursive: true });
    const out = join(dir, 'out');
    await writeCompiledOutput(out);
    const base = { workflowFile: join(dir, 'w.json'), outDir: out, staticDir: join(dir, 'ui'), env: { DAEMONIZE_DATA_DIR: join(dir, 'appdata') }, home: join(dir, 'home'), services: { power: fake } };
    local = await startStudio(base);
    remote = await startStudio({ ...base, host: '0.0.0.0', allowRemote: true });
    sample = await startStudio({ ...base, sampleData: true });
  });
  afterAll(async () => {
    await local.close();
    await remote.close();
    await sample.close();
    await removeDir(dir);
  });
  beforeEach(() => {
    calls.length = 0;
  });

  it('passes a request without mode (Direct) to the installer with no mode key', async () => {
    const res = await post(local, '/api/power/preview', { scope: 'global' });
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect('mode' in calls[0]!.request).toBe(false);
    const inst = await post(local, '/api/power/install', { confirmationId: 'c', kiroPath: 'k', scope: 'global' });
    expect(inst.status).toBe(200);
    expect('mode' in calls[1]!.request).toBe(false);
  });

  it('passes mode power and mcp through to the installer', async () => {
    expect((await post(local, '/api/power/preview', { scope: 'global', mode: 'power' })).status).toBe(200);
    expect((await post(local, '/api/power/install', { confirmationId: 'c', kiroPath: 'k', scope: 'global', mode: 'mcp' })).status).toBe(200);
    expect(calls.map((c) => c.request.mode)).toEqual(['power', 'mcp']);
  });

  it('answers 400 POWER_MODE_INVALID for a bad mode and never calls the installer', async () => {
    for (const path of ['/api/power/preview', '/api/power/install']) {
      for (const mode of ['', 'POWER', 'Mcp', null, 5, true, {}]) {
        const res = await post(local, path, path.endsWith('install') ? { scope: 'global', mode, confirmationId: 'c', kiroPath: 'k' } : { scope: 'global', mode });
        expect(res.status, `${path} ${JSON.stringify(mode)}`).toBe(400);
        expect(JSON.parse(res.text).error).toBe(POWER_MODE_INVALID);
      }
    }
    expect(calls).toHaveLength(0);
  });

  it('answers 400 for an unknown field, before scope and mode, and does not call the installer', async () => {
    const res = await post(local, '/api/power/preview', { scope: 'nope', mode: 'bad', extra: 1 });
    expect(res.status).toBe(400);
    expect(JSON.parse(res.text).error).toBe(POWER_UNEXPECTED_FIELD);
    expect((await post(local, '/api/power/remove', { scope: 'global', mode: 'power' })).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('answers 400 for mode power with scope project, through the installer', async () => {
    const res = await post(local, '/api/power/preview', { scope: 'project', mode: 'power', workspacePath: 'w' });
    expect(res.status).toBe(400);
    expect(calls.map((c) => c.method)).toEqual(['preview']);
  });

  it('refuses a non-loopback request with 403 before the installer runs', async () => {
    const res = await post(remote, '/api/power/preview', { scope: 'global', mode: 'mcp' });
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('refuses a missing or wrong owner token before the installer runs', async () => {
    for (const token of [null, 'wrong']) {
      for (const path of ['/api/power/preview', '/api/power/install']) {
        const res = await post(local, path, path.endsWith('install') ? { scope: 'global', mode: 'mcp', confirmationId: 'c', kiroPath: 'k' } : { scope: 'global', mode: 'mcp' }, token);
        expect([401], `${path} ${String(token)}`).toContain(res.status);
      }
    }
    expect(calls).toHaveLength(0);
  });

  it('answers 409 to a write in sample mode and never calls the installer', async () => {
    for (const [path, body] of [
      ['/api/power/preview', { scope: 'global', mode: 'power' }],
      ['/api/power/install', { confirmationId: 'c', kiroPath: 'k', scope: 'global', mode: 'mcp' }],
    ] as const) {
      expect((await post(sample, path, body)).status, path).toBe(409);
    }
    expect(calls).toHaveLength(0);
  });
});