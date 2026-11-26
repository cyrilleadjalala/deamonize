import { describe, expect, it } from 'vitest';
import { InertRecordingManager } from '../../src/studio/inert-services.js';
import type { StartInput, StudioServices } from '../../src/studio/contracts.js';
import { recordRoutes } from '../../src/studio/routes/record.js';
import type { RouteContext } from '../../src/studio/routes/types.js';
import { LOAD_UNREADABLE, SAMPLE_MODE } from '../../src/studio/messages/common.js';
import { APP_BUSY } from '../../src/studio/messages/apps.js';
import { RECORD_BUSY } from '../../src/studio/messages/record.js';

class Spy extends InertRecordingManager {
  starts: StartInput[] = [];
  active = false;
  override start(input: StartInput) {
    this.starts.push(input);
    return { status: 202 as const };
  }
  override isActive() {
    return this.active;
  }
}

const start = async (over: { sample?: boolean; fail?: boolean; active?: boolean; busy?: boolean }, url: string) => {
  const recording = new Spy();
  recording.active = over.active === true;
  const selected: string[] = [];
  const ctx = {
    services: { recording } as unknown as StudioServices,
    sample: over.sample === true,
    applications: {
      selectFor: async (wanted: string) => {
        if (over.busy === true) return 'busy' as const;
        selected.push(wanted);
        return 'ok' as const;
      },
      release: () => selected.push('released'),
    },
    loadSet: async () => {
      if (over.fail === true) throw new Error('unreadable');
      return { set: undefined, outputs: {} };
    },
  } as unknown as RouteContext;
  const route = recordRoutes(ctx).find((r) => r.path === '/api/record/start')!;
  const res = await route.handlers.POST!({ method: 'POST', query: new URLSearchParams(), body: { name: 'Find', url }, signal: new AbortController().signal });
  return { res, recording, selected };
};

describe('record route: each application records into its own file', () => {
  it('shows the application of the address, then starts the recording', async () => {
    const { res, recording, selected } = await start({}, 'https://other.test/');
    expect(res.status).toBe(202);
    expect(selected).toEqual(['https://other.test/', 'released']);
    expect(recording.starts).toHaveLength(1);
  });

  it('keeps the application while a recording runs', async () => {
    const { res, recording, selected } = await start({ active: true }, 'https://other.test/');
    expect(res).toEqual({ status: 409, body: { error: RECORD_BUSY } });
    expect(selected).toEqual([]);
    expect(recording.starts).toEqual([]);
  });

  it('keeps the application while a build runs', async () => {
    const { res, recording } = await start({ busy: true }, 'https://other.test/');
    expect(res).toEqual({ status: 409, body: { error: APP_BUSY } });
    expect(recording.starts).toEqual([]);
  });

  it('answers the standard unreadable message when the file cannot be read', async () => {
    const { res, recording } = await start({ fail: true }, 'https://shop.test/');
    expect(res).toEqual({ status: 409, body: { error: LOAD_UNREADABLE, field: 'url' } });
    expect(recording.starts).toEqual([]);
  });

  it('answers the sample-mode message in sample mode, and selects nothing', async () => {
    const { res, recording, selected } = await start({ sample: true }, 'https://other.test/');
    expect(res).toEqual({ status: 409, body: { error: SAMPLE_MODE } });
    expect(selected).toEqual([]);
    expect(recording.starts).toEqual([]);
  });
});
