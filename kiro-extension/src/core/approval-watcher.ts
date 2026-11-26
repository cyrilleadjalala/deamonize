import type { ActivityApi } from './ports';
import type { ActivityRow, ApprovalRow } from './types';

export interface ApprovalWatcherDeps {
  api: () => ActivityApi | undefined;
  notify(row: ApprovalRow): void;
  clear(id: string): void;
  /** The recent calls are not the ones of the last poll: a call ended. They are read only when this is set. */
  activityChanged?(): void;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  /** Default 2000. */
  everyMs?: number;
}
export interface ApprovalWatcher {
  start(): void;
  stop(): void;
  readonly pending: ApprovalRow[];
}

const DEFAULT_EVERY_MS = 2000;
/** After failed polls the wait doubles, up to this many times the normal interval. */
const MAX_BACKOFF_FACTOR = 5;
/** As many calls as the Activity section shows. */
const RECENT = 5;

const signatureOf = (rows: ActivityRow[]): string => JSON.stringify(rows.map((r) => [r.at, r.tool, r.decision, r.success]));

/**
 * Polls the questions every 2 s. A new id is announced once; an id that left the list is cleared. The recent calls are
 * read after them: an answered question leaves the list before its call ends. One poll in flight at a time.
 */
export function createApprovalWatcher(deps: ApprovalWatcherDeps): ApprovalWatcher {
  const every = deps.everyMs ?? DEFAULT_EVERY_MS;
  let running = false;
  let generation = 0;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: ApprovalRow[] = [];
  const known = new Set<string>();
  /** The recent calls of the last read; undefined until the first one. */
  let calls: string | undefined;

  const readCalls = async (api: ActivityApi, gen: number): Promise<void> => {
    if (deps.activityChanged === undefined) return;
    try {
      const result = await api.activity(RECENT);
      if (gen !== generation || !result.ok) return;
      const seen = signatureOf(result.data);
      const changed = calls !== undefined && seen !== calls;
      calls = seen;
      if (changed) deps.activityChanged();
    } catch {
      // The next poll reads them again; a failure here never slows the questions down
    }
  };

  const schedule = (gen: number): void => {
    const wait = Math.min(every * 2 ** failures, every * MAX_BACKOFF_FACTOR);
    timer = deps.setTimeout(() => {
      timer = undefined;
      void tick(gen);
    }, wait);
  };

  const apply = (rows: ApprovalRow[]): void => {
    const ids = new Set(rows.map((r) => r.id));
    for (const id of [...known]) {
      if (!ids.has(id)) {
        known.delete(id);
        deps.clear(id);
      }
    }
    for (const row of rows) {
      if (!known.has(row.id)) {
        known.add(row.id);
        deps.notify(row);
      }
    }
    pending = rows;
  };

  const tick = async (gen: number): Promise<void> => {
    if (!running || gen !== generation) return;
    let ok = false;
    try {
      const api = deps.api();
      if (api === undefined) {
        apply([]);
        ok = true;
      } else {
        const result = await api.approvals();
        if (gen !== generation) return;
        if (result.ok) {
          apply(result.data);
          ok = true;
          await readCalls(api, gen);
        }
      }
    } catch {
      ok = false;
    }
    if (!running || gen !== generation) return;
    failures = ok ? 0 : failures + 1;
    schedule(gen);
  };

  return {
    start() {
      if (running) return;
      running = true;
      failures = 0;
      generation += 1;
      void tick(generation);
    },
    stop() {
      running = false;
      generation += 1;
      if (timer !== undefined) deps.clearTimeout(timer);
      timer = undefined;
      for (const id of [...known]) deps.clear(id);
      known.clear();
      pending = [];
      calls = undefined;
    },
    get pending() {
      return pending;
    },
  };
}
