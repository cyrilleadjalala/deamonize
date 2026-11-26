import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** The folder that holds the home folders of one test run (see clean-env.ts). */
export const TEST_HOMES_VARIABLE = 'VITEST_DAEMONIZE_HOMES';

/** Vitest global setup: one folder for the whole run, removed when the run ends. */
export default function setup(): () => Promise<void> {
  const root = join(tmpdir(), `daemonize-test-homes-${process.pid}`);
  process.env[TEST_HOMES_VARIABLE] = root;
  // A process that a test left running may still hold a file: a folder that stays is not a test failure
  return () => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => undefined);
}
