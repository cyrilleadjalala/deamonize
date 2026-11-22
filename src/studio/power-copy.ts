/**
 * Power_Copy: the small, sanitized copy of a Compiled_Folder that Kiro Power mode writes to `installed/<name>/`.
 * Only an allow-list is read (bytes only, nothing is executed or imported); `mcp.json` is rebuilt, never copied.
 */
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PowerError } from './contracts.js';
import type { ServerEntry } from './mcp-snippet.js';
import { POWER_COPY_TOO_LARGE, POWER_NOT_COMPILED } from './messages/power.js';

export interface CopyFile {
  /** Posix path relative to `installed/<name>/`. */
  rel: string;
  bytes: Buffer;
}
export interface PowerCopy {
  files: CopyFile[];
  /** The rebuilt `mcp.json` content (same value as the `mcp.json` file). */
  config: Record<string, unknown>;
}

const FILE_CAP = 1024 * 1024;
const TOTAL_CAP = 8 * 1024 * 1024;
const MAX_FILES = 100;
const MAX_DEPTH = 4;
const SCHEMA_CAP = 200;
const DENY = [/^\.env/i, /^\.daemonize$/i, /storage-state/i, /\.vault/i, /\.key/i];
const isDenied = (name: string): boolean => DENY.some((re) => re.test(name));

/** The bytes of a regular, non-link file; undefined when absent, a link or not a file. */
async function readRegular(path: string): Promise<Buffer | undefined> {
  const info = await lstat(path).catch(() => undefined);
  if (info === undefined || info.isSymbolicLink() || !info.isFile()) return undefined;
  if (info.size > FILE_CAP) throw new PowerError(409, POWER_COPY_TOO_LARGE);
  return readFile(path);
}

/** Regular files under `skills/`: depth at most 4, at most 100 files, each at most 1 MiB. */
async function readSkills(root: string): Promise<CopyFile[]> {
  const out: CopyFile[] = [];
  const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
    let names: string[];
    try {
      names = (await readdir(dir)).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (isDenied(name)) continue;
      const abs = join(dir, name);
      const info = await lstat(abs).catch(() => undefined);
      if (info === undefined || info.isSymbolicLink()) continue;
      const childRel = `${rel}/${name}`;
      if (info.isDirectory()) {
        if (depth < MAX_DEPTH) await walk(abs, childRel, depth + 1);
      } else if (info.isFile()) {
        if (info.size > FILE_CAP || out.length >= MAX_FILES) throw new PowerError(409, POWER_COPY_TOO_LARGE);
        out.push({ rel: childRel, bytes: await readFile(abs) });
      }
    }
  };
  await walk(root, 'skills', 1);
  return out;
}

export async function buildPowerCopy(input: {
  outDir: string;
  slug: string;
  entry: ServerEntry;
  sourceSchema?: string;
}): Promise<PowerCopy> {
  const files: CopyFile[] = [];
  const power = await readRegular(join(input.outDir, 'POWER.md'));
  const plugin = await readRegular(join(input.outDir, 'plugin.json'));
  if (power === undefined && plugin === undefined) throw new PowerError(409, POWER_NOT_COMPILED);
  if (power !== undefined) files.push({ rel: 'POWER.md', bytes: power });
  if (plugin !== undefined) files.push({ rel: 'plugin.json', bytes: plugin });

  const config: Record<string, unknown> = {};
  const schema = input.sourceSchema;
  if (typeof schema === 'string' && schema.length <= SCHEMA_CAP && schema.startsWith('https://')) config.$schema = schema;
  config.mcpServers = { [input.slug]: input.entry };
  files.push({ rel: 'mcp.json', bytes: Buffer.from(JSON.stringify(config, null, 2) + '\n', 'utf-8') });

  files.push(...(await readSkills(join(input.outDir, 'skills'))));

  const total = files.reduce((sum, f) => sum + f.bytes.length, 0);
  if (total > TOTAL_CAP) throw new PowerError(409, POWER_COPY_TOO_LARGE);
  return { files, config };
}

const PLACEHOLDER_KEY = /^(DAEMONIZE_SECRET_.+|DAEMONIZE_MODEL_(PROVIDER|NAME|API_KEY|BASE_URL))$/;
const PLAIN_KEYS = new Set([
  'DAEMONIZE_MODE',
  'DAEMONIZE_DATA_DIR',
  'DAEMONIZE_APP_KEY',
  'DAEMONIZE_ASK_BEFORE_CHANGES',
  'DAEMONIZE_APPROVAL_TIMEOUT_MS',
]);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Names (never values) of `env` settings that hold a plain value or are not an allowed key. Empty means placeholders only. */
export function findPlainEnvSecrets(config: Record<string, unknown>): string[] {
  const envs: Array<Record<string, unknown>> = [];
  if (isObject(config.env)) envs.push(config.env);
  if (isObject(config.mcpServers)) {
    for (const server of Object.values(config.mcpServers)) {
      if (isObject(server) && isObject(server.env)) envs.push(server.env);
    }
  }
  const found = new Set<string>();
  for (const env of envs) {
    for (const [key, value] of Object.entries(env)) {
      if (PLACEHOLDER_KEY.test(key)) {
        if (value !== '${' + key + '}') found.add(key);
      } else if (!PLAIN_KEYS.has(key)) found.add(key);
    }
  }
  return [...found].sort();
}
