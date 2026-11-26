/**
 * One Workflow_File per application, so that one folder can hold the actions of several sites. The base file (the one
 * the Studio was started with) belongs to the first application; each other application gets
 * `<folder of the base file>/daemonize.apps/<slug>.workflows.json`. The Studio works on one file at a time, the active
 * one. Nothing else changes: each file is an ordinary Workflow_File with its own thumbnails, output folder and name.
 */
import { mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { WorkflowSet } from '../types.js';
import { checkSameOrigin } from '../workflow/origin-guard.js';
import { originOf } from '../workflow/workflow-scope.js';
import { deserializeWorkflowSet } from '../workflow/workflow-set.js';
import { deriveSlug, withSuffix } from './app-names.js';

export const APPS_FOLDER = 'daemonize.apps';
/** The id of the base file. Every other id is the name of its file without the ending. */
export const BASE_APP = 'main';
const ENDING = '.workflows.json';
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_APPS = 100;

/** What the Studio shows of one application. No file path in it. */
export interface AppEntry {
  id: string;
  /** The origin of a web application. */
  origin?: string;
  name: string;
  workflows: number;
  active: boolean;
}

interface Found {
  id: string;
  file: string;
  /** Undefined when the file is missing or cannot be read. */
  set?: WorkflowSet;
  exists: boolean;
}

async function read(id: string, file: string): Promise<Found> {
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > MAX_FILE_BYTES) return { id, file, exists: true };
    return { id, file, exists: true, set: deserializeWorkflowSet(await readFile(file, 'utf-8')) };
  } catch (err) {
    return { id, file, exists: (err as NodeJS.ErrnoException).code !== 'ENOENT' };
  }
}

const webOrigin = (set: WorkflowSet | undefined): string | undefined => (set?.targetType === 'web' ? originOf(set.startUrl) : undefined);

export class AppFiles {
  private readonly base: string;
  private current: Found['file'];
  private currentId = BASE_APP;
  /** True between the selection for a recording and its start: the file of a new application does not exist yet. */
  private held = false;

  constructor(baseFile: string) {
    this.base = resolve(baseFile);
    this.current = this.base;
  }

  /** Absolute path of the Workflow_File the Studio works on. */
  file(): string {
    return this.current;
  }

  /** The name of the active application when it is not the one of the base file. */
  otherId(): string | undefined {
    return this.currentId === BASE_APP ? undefined : this.currentId;
  }

  private folder(): string {
    return join(dirname(this.base), APPS_FOLDER);
  }

  private fileOf(id: string): string {
    return id === BASE_APP ? this.base : join(this.folder(), `${id}${ENDING}`);
  }

  private async scan(): Promise<Found[]> {
    let names: string[] = [];
    try {
      names = await readdir(this.folder());
    } catch {
      // No other application yet
    }
    const ids = names
      .filter((name) => name.endsWith(ENDING))
      .map((name) => name.slice(0, -ENDING.length))
      .filter((id) => id !== BASE_APP && ID_PATTERN.test(id))
      .sort()
      .slice(0, MAX_APPS);
    return Promise.all([BASE_APP, ...ids].map((id) => read(id, this.fileOf(id))));
  }

  /** The applications that exist on disk: the base file first. */
  async list(): Promise<AppEntry[]> {
    return (await this.scan())
      .filter((found) => found.exists)
      .map((found) => {
        const origin = webOrigin(found.set);
        return {
          id: found.id,
          ...(origin === undefined ? {} : { origin }),
          name: origin ?? found.set?.targetName ?? found.id,
          workflows: found.set?.workflows?.length ?? 0,
          active: found.id === this.currentId,
        };
      });
  }

  private use(id: string): void {
    this.currentId = id;
    this.current = this.fileOf(id);
  }

  /** Make an application that exists on disk the active one. False for an unknown id. */
  async select(id: string): Promise<boolean> {
    if (id !== BASE_APP && !ID_PATTERN.test(id)) return false;
    if (id !== BASE_APP && !(await read(id, this.fileOf(id))).exists) return false;
    this.use(id);
    return true;
  }

  /**
   * Make the file of the application at `url` the active one, for a recording that is about to start: the file that
   * already holds this origin, else the base file while it is free, else a new file (written by the recording).
   * A base file that cannot be read stays active, so that its error is the one shown. The selection is held until
   * `release`, so that `settle` does not undo it before the recording runs.
   */
  async selectFor(url: string): Promise<void> {
    this.held = true;
    const found = await this.scan();
    const wanted = originOf(url);
    const same = wanted === undefined ? undefined : found.find((app) => webOrigin(app.set) === wanted);
    if (same !== undefined) return this.use(same.id);
    const base = found[0]!;
    const free =
      base.set === undefined ||
      (base.set.targetType === 'web' ? checkSameOrigin(base.set, url).ok : (base.set.workflows ?? []).length === 0);
    if (wanted === undefined || free) return this.use(BASE_APP);
    const slug = deriveSlug({ origin: wanted });
    const taken = new Set(found.filter((app) => app.exists).map((app) => app.id));
    let id = slug === BASE_APP ? withSuffix(slug, 2) : slug;
    for (let n = 2; taken.has(id); n++) id = withSuffix(slug, n);
    await mkdir(this.folder(), { recursive: true });
    this.use(id);
  }

  /** The recording started, or was refused: the selection may settle again. */
  release(): void {
    this.held = false;
  }

  /** Back to the base file when the active one was never written (a recording that saved nothing). */
  async settle(): Promise<void> {
    if (this.held || this.currentId === BASE_APP) return;
    const id = this.currentId;
    const written = (await read(id, this.current)).exists;
    // The selection may have changed while the file was looked at
    if (!written && !this.held && this.currentId === id) this.use(BASE_APP);
  }
}
