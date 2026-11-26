import { mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { isScrubbedName } from '../helpers/env-scrub';
import { TEST_HOMES_VARIABLE } from './test-homes';

// Runs before every test file: ambient DAEMONIZE_* secrets, model and data-dir variables must not leak in.
for (const name of Object.keys(process.env)) if (isScrubbedName(name)) delete process.env[name];

// A Studio started by a test installs into Kiro and keeps secrets in the account's folders: every test gets a home of
// its own, so a run can never write into the ~/.kiro or the Daemonize data of the person who runs it.
const realHome = homedir();
const localData = process.env.LOCALAPPDATA ?? join(realHome, 'AppData', 'Local');
const testHome = join(process.env[TEST_HOMES_VARIABLE] ?? join(tmpdir(), 'daemonize-test-homes'), String(process.pid));
// The tools the tests drive keep their own files: browsers, the npm cache and the Docker settings stay where they are
process.env.PLAYWRIGHT_BROWSERS_PATH ??= process.platform === 'win32'
  ? join(localData, 'ms-playwright')
  : process.platform === 'darwin' ? join(realHome, 'Library', 'Caches', 'ms-playwright') : join(realHome, '.cache', 'ms-playwright');
process.env.npm_config_cache ??= process.platform === 'win32' ? join(localData, 'npm-cache') : join(realHome, '.npm');
process.env.DOCKER_CONFIG ??= join(realHome, '.docker');
for (const [name, folder] of [
  ['HOME', testHome],
  ['USERPROFILE', testHome],
  ['APPDATA', join(testHome, 'AppData', 'Roaming')],
  ['XDG_DATA_HOME', join(testHome, '.local', 'share')],
] as const) {
  mkdirSync(folder, { recursive: true });
  process.env[name] = folder;
}
// LOCALAPPDATA stays (a browser started with another one replays in another language): the data of Daemonize is moved
// by its own variable instead
process.env.DAEMONIZE_DATA_DIR = join(testHome, 'daemonize-data');
