import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { APPS_FOLDER, AppFiles, BASE_APP } from '../../src/studio/app-files.js';
import { serializeWorkflowSet } from '../../src/workflow/workflow-set.js';
import { WorkflowRecorder } from '../../src/recorder/workflow-recorder.js';
import type { WorkflowSet } from '../../src/types.js';
import { removeDir } from '../helpers/cleanup.js';

const set = (startUrl: string): WorkflowSet => {
  const recorder = new WorkflowRecorder('Find');
  recorder.addStep({ actionType: 'click', selectors: ['#a'], label: 'click a' });
  return { version: '1', targetType: 'web', targetName: new URL(startUrl).host, startUrl, workflows: [recorder.finish()] };
};

describe('one workflow file per application', () => {
  let dir: string;
  let base: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'daemonize-apps-'));
    base = join(dir, 'daemonize.workflows.json');
  });
  afterEach(async () => {
    await removeDir(dir);
  });
  const save = (file: string, url: string) => writeFile(file, serializeWorkflowSet(set(url)));

  it('records the first application into the base file', async () => {
    const apps = new AppFiles(base);
    await apps.selectFor('https://shop.test/login');
    expect(apps.file()).toBe(base);
    expect(apps.otherId()).toBeUndefined();
    expect(await apps.list()).toEqual([]);
  });

  it('keeps the same origin in its file and gives another origin a file of its own', async () => {
    await save(base, 'https://shop.test/login');
    const apps = new AppFiles(base);
    await apps.selectFor('https://shop.test/orders');
    expect(apps.file()).toBe(base);

    await apps.selectFor('https://other.test/');
    expect(apps.otherId()).toBe('other-test');
    expect(apps.file()).toBe(join(dir, APPS_FOLDER, 'other-test.workflows.json'));
    await save(apps.file(), 'https://other.test/');

    // Back and forth: each origin finds its own file again
    await apps.selectFor('https://shop.test/');
    expect(apps.file()).toBe(base);
    await apps.selectFor('https://other.test/deep');
    expect(apps.otherId()).toBe('other-test');
    expect((await apps.list()).map((a) => [a.id, a.origin, a.workflows, a.active])).toEqual([
      [BASE_APP, 'https://shop.test', 1, false],
      ['other-test', 'https://other.test', 1, true],
    ]);
  });

  it('tells two origins apart even when their names would be the same', async () => {
    await save(base, 'https://shop.test/');
    const apps = new AppFiles(base);
    await apps.selectFor('https://other.test/');
    await save(apps.file(), 'https://other.test/');
    await apps.selectFor('http://other.test/');
    expect(apps.otherId()).toBe('other-test-2');
  });

  it('goes back to the base file when a new application saved nothing', async () => {
    await save(base, 'https://shop.test/');
    const apps = new AppFiles(base);
    await apps.selectFor('https://other.test/');
    // Not before the recording had its chance to start
    await apps.settle();
    expect(apps.otherId()).toBe('other-test');
    apps.release();
    await apps.settle();
    expect(apps.file()).toBe(base);
  });

  it('keeps an unreadable base file active, so that its error is shown', async () => {
    await writeFile(base, 'not json');
    const apps = new AppFiles(base);
    await apps.selectFor('https://other.test/');
    expect(apps.file()).toBe(base);
  });

  it('selects only an application that exists, never a path', async () => {
    await save(base, 'https://shop.test/');
    const apps = new AppFiles(base);
    for (const id of ['missing', '../daemonize', 'a/b', '', 'C:\\x']) expect(await apps.select(id)).toBe(false);
    expect(await apps.select(BASE_APP)).toBe(true);
  });
});
