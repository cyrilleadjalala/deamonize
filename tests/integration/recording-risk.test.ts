import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
vi.setConfig({ testTimeout: 60000, hookTimeout: 60000 });
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser, type Page } from 'playwright';
import { LiveRecorder } from '../../src/recorder/live-recorder.js';
import { WorkflowRecorder } from '../../src/recorder/workflow-recorder.js';
import { isGeneratedId } from '../../src/recorder/minimal-selector.js';

// What a step may change decides whether the user is asked before it runs: a search must not ask, adding something must.
const PAGE = `<!doctype html><html><head><title>Risk</title></head><body>
<form method="get" action="/results" onsubmit="return false"><label for="a">Words</label><input id="a" type="text"><button type="submit">Go</button></form>
<label for="b">What needs to be done?</label><input id="b" type="text">
<label for="c">Rechercher sur le site</label><input id="c" type="text">
<form onsubmit="return false"><label for="d">Title</label><input id="d" type="text"></form>
<div id="swap"><label for="e">City</label><input id="e" type="text"></div>
<div id="mw-content-text"><p id="mwNA">First paragraph</p></div>
<ul id="list"><li>Blue widget <button type="button">Add to basket</button></li><li><button type="button">Only a button</button></li></ul>
</body></html>`;

describe('risk of recorded steps, swapped fields, generated ids and list items', () => {
  let server: Server;
  let browser: Browser;
  let page: Page;
  let url: string;

  beforeAll(async () => {
    server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end(PAGE);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    browser = await chromium.launch({ headless: true, executablePath: process.env.DAEMONIZE_CHROMIUM_PATH || undefined });
  });
  beforeEach(async () => {
    page = await browser.newPage();
  });
  afterEach(async () => {
    await page?.close();
  });
  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((done) => server?.close(() => done()));
  });

  async function attach(): Promise<{ live: LiveRecorder; recorder: WorkflowRecorder }> {
    const recorder = new WorkflowRecorder('Risk');
    const live = new LiveRecorder(page, recorder);
    await page.goto(url);
    await live.attach();
    return { live, recorder };
  }

  it.each([
    ['a field of a GET form', '#a', 'read'],
    ['a plain text field outside any form', '#b', 'write'],
    ['a field named like a search', '#c', 'read'],
    ['a field of a form without a method', '#d', 'write'],
  ])('Enter in %s is %s', async (_name, field, risk) => {
    const { live, recorder } = await attach();
    await page.locator(field).click();
    await page.keyboard.type('abc');
    await page.keyboard.press('Enter');
    await expect.poll(() => recorder.stepsSoFar().filter((s) => s.actionType === 'keypress').length).toBe(1);
    await live.idle();
    expect(recorder.stepsSoFar().find((s) => s.actionType === 'keypress')?.risk).toBe(risk);
  });

  it('the submit button of a search form only reads', async () => {
    const { live, recorder } = await attach();
    await page.getByRole('button', { name: 'Go' }).click();
    await expect.poll(() => recorder.stepsSoFar().length).toBe(1);
    await live.idle();
    expect(recorder.stepsSoFar()[0]?.risk).toBe('read');
  });

  it('keeps one typed step when the page replaces the field during typing', async () => {
    const { live, recorder } = await attach();
    await page.locator('#e').click();
    await page.keyboard.type('Coto');
    await expect.poll(() => live.stepCount, { timeout: 4000 }).toBe(1);
    // The page swaps the element, like a search box that is upgraded by a script
    await page.evaluate(() => {
      const old = document.getElementById('e') as HTMLInputElement;
      const next = document.createElement('input');
      next.id = 'e';
      next.type = 'text';
      next.value = old.value;
      old.replaceWith(next);
      next.focus();
      next.setSelectionRange(next.value.length, next.value.length);
    });
    await page.keyboard.type('nou');
    await expect.poll(() => recorder.stepsSoFar()[0]?.value, { timeout: 4000 }).toBe('Cotonou');
    expect(live.stepCount).toBe(1);
  });

  it('adds no step when the field is replaced after it became a Variable and its text did not change', async () => {
    const { live, recorder } = await attach();
    await page.locator('#e').click();
    await page.keyboard.type('Porto');
    await expect.poll(() => live.stepCount, { timeout: 4000 }).toBe(1);
    await page.getByRole('button', { name: 'Make variable' }).click();
    await page.locator('[data-daemonize-action=variable-name]').press('Enter');
    await expect.poll(() => recorder.stepsSoFar()[0]?.variable).toBeDefined();
    await page.evaluate(() => {
      const old = document.getElementById('e') as HTMLInputElement;
      const next = document.createElement('input');
      next.id = 'e';
      next.type = 'text';
      next.value = old.value;
      old.replaceWith(next);
    });
    await page.locator('#e').press('Enter');
    await expect.poll(() => recorder.stepsSoFar().map((s) => s.actionType)).toEqual(['type', 'keypress']);
  });

  it('does not anchor a result zone on an id that changes from one article to the next', async () => {
    expect(isGeneratedId('mwNA')).toBe(true);
    expect(isGeneratedId('mwBg')).toBe(true);
    expect(isGeneratedId('mw-content-text')).toBe(false);
    expect(isGeneratedId('mw-head')).toBe(false);
    const { live } = await attach();
    await page.locator('[data-daemonize-action=mark-result]').click();
    await page.locator('#mwNA').click();
    await expect.poll(() => live.resultZone?.selector).toBeDefined();
    expect(live.resultZone?.selector).not.toContain('mwNA');
    expect(await page.locator(live.resultZone!.selector!).textContent()).toBe('First paragraph');
  });

  it('shows list items without the labels of their buttons', async () => {
    await attach();
    await page.locator('[data-daemonize-action=mark-result]').click();
    await page.locator('#list li').first().click({ position: { x: 4, y: 4 } });
    const preview = page.locator('[data-daemonize-action=result-preview]');
    await expect.poll(() => preview.textContent()).toContain('Blue widget');
    expect(await preview.textContent()).not.toContain('Add to basket');
    expect(await preview.textContent()).toContain('Only a button');
  });
});
