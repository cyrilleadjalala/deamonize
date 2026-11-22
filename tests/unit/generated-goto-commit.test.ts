/**
 * G-R16 (Requirements 16.1 to 16.3, 16.6, 16.7): every `page.goto` of the generated source waits for `commit` only,
 * every `//#fw` patch still matches its line, and the first step runs on a page whose `load` event never fires.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
vi.setConfig({ testTimeout: 120000, hookTimeout: 120000 });
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { McpGenerator } from '../../src/compiler/mcp-generator.js';
import { compile } from '../../src/cli/commands/compile.js';
import { serializeWorkflowSet } from '../../src/workflow/workflow-set.js';
import { closeClient, removeDir } from '../helpers/cleanup.js';
import { ISOLATED_VAULT_ENV } from '../helpers/isolated-vault.js';
import type { WorkflowSet } from '../../src/types.js';

const workspaceRoot = resolve(import.meta.dirname, '../..');

const webSet = (startUrl: string, extra: Record<string, unknown> = {}): WorkflowSet =>
  ({
    version: '1',
    targetType: 'web',
    targetName: 'Goto Fixture',
    startUrl,
    workflows: [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        label: 'Press go',
        steps: [{ actionType: 'click', selectors: ['#go'], label: 'Go', anchor: { role: 'button', name: 'Go', frame: [] }, risk: 'read' }],
        variables: [],
        observedPayloads: [{}],
        ...extra,
      },
    ],
  }) as unknown as WorkflowSet;

/** Every `page.goto(` call of the generated text, not the comments that name it. */
const gotoLines = (source: string): string[] => source.split('\n').filter((line) => line.includes('page.goto(') && !line.trimStart().startsWith('//'));

describe('generated page.goto uses waitUntil commit', () => {
  const generator = new McpGenerator();
  const variants: Array<[string, WorkflowSet, { http?: 'auto'; healSupport?: boolean }]> = [
    ['strict', webSet('https://desk.example.test/'), {}],
    ['strict with call', webSet('https://desk.example.test/', { startUrl: 'https://desk.example.test/other' }), {}],
    ['http', webSet('https://desk.example.test/'), { http: 'auto' }],
    ['http with call', webSet('https://desk.example.test/', { startUrl: 'https://desk.example.test/other' }), { http: 'auto' }],
    ['heal', webSet('https://desk.example.test/'), { healSupport: true }],
  ];

  it.each(variants)('every page.goto of the %s replay has waitUntil commit and no other value', (_name, set, options) => {
    const source = generator.generateReplay(set, options);
    const lines = gotoLines(source);
    expect(lines.length).toBeGreaterThanOrEqual(1);
    for (const line of lines) expect(line).toContain(`waitUntil: 'commit'`);
    expect(source.match(/waitUntil:\s*['"][a-z]+['"]/g)?.every((use) => use.includes('commit'))).toBe(true);
  });

  it('applies every //#fw call patch: generation does not throw and the patched lines carry call.startUrl and commit', () => {
    // patchLines throws "generated line not found" when an `at` string no longer matches its line
    for (const options of [{}, { http: 'auto' as const }]) {
      const source = generator.generateReplay(webSet('https://desk.example.test/', { startUrl: 'https://desk.example.test/other' }), options);
      const lines = gotoLines(source);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('call.startUrl ?? START_URL');
      expect(lines[0]).toContain(`waitUntil: 'commit'`);
      expect(source).not.toMatch(/page\.goto\(overrides\.url \?\? START_URL/);
    }
  });

  it('waitForEffect still runs right after the first goto', () => {
    for (const options of [{}, { http: 'auto' as const }]) {
      const lines = generator.generateReplay(webSet('https://desk.example.test/'), options).split('\n');
      const at = lines.findIndex((line) => line.includes('page.goto('));
      expect(lines[at + 1]).toContain('await waitForEffect(');
    }
  });
});

describe('first step runs on a page whose load event has not fired', () => {
  let site: Server;
  let baseUrl = '';
  let outputDir = '';
  let work = '';
  const hung: ServerResponse[] = [];
  let clicks = 0;

  beforeAll(async () => {
    site = createServer((req, res) => {
      if (req.url === '/never.png') {
        // Headers sent, body never finished: the `load` event of the page cannot fire
        res.writeHead(200, { 'content-type': 'image/png' });
        res.write(Buffer.from([0x89]));
        hung.push(res);
        return;
      }
      if (req.url === '/clicked') {
        clicks += 1;
        res.end('ok');
        return;
      }
      res.setHeader('content-type', 'text/html');
      res.end(`<!doctype html><title>Slow</title><img src="/never.png"><button id="go" onclick="fetch('/clicked')">Go</button>`);
    });
    await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
    baseUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
    work = await mkdtemp(join(tmpdir(), 'daemonize-goto-'));
    const file = join(work, 'workflows.json');
    await writeFile(file, serializeWorkflowSet(webSet(baseUrl)));
    outputDir = await mkdtemp(join(workspaceRoot, '.goto-'));
    const log = console.log;
    console.log = () => {};
    try {
      await compile(file, outputDir, {});
    } finally {
      console.log = log;
    }
  });

  afterAll(async () => {
    for (const res of hung) res.destroy();
    site?.closeAllConnections();
    await new Promise<void>((done) => (site ? site.close(() => done()) : done()));
    for (const dir of [outputDir, work]) if (dir !== '') await removeDir(dir);
  }, 60000);

  it('performs the first step although load never fires', async () => {
    const client = new Client({ name: 'goto-commit', version: '1.0.0' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [join(outputDir, 'mcp-server.js')],
      cwd: workspaceRoot,
      env: { ...ISOLATED_VAULT_ENV, DAEMONIZE_STEP_TIMEOUT_MS: '8000', DAEMONIZE_TIMEOUT_MS: '60000' } as Record<string, string>,
    });
    await client.connect(transport);
    try {
      const tools = (await client.listTools()).tools;
      expect(tools).toHaveLength(1);
      const response = await client.callTool({ name: tools[0].name, arguments: {} });
      const result = JSON.parse((response.content as Array<{ text: string }>)[0].text) as Record<string, unknown>;
      expect(result.success, JSON.stringify(result)).toBe(true);
      expect(clicks).toBe(1);
    } finally {
      await closeClient(client, transport);
    }
  });
});
