/** Group G3: `POST /api/record/start`, `GET /api/record/status`, `POST /api/record/stop`. */
import { BODY_MUST_BE_EMPTY, FIELD_NOT_BOOLEAN } from '../messages/record.js';
import { LOAD_UNREADABLE, SAMPLE_MODE, UNEXPECTED_FIELD } from '../messages/common.js';
import { APP_BUSY } from '../messages/apps.js';
import { RECORD_BUSY } from '../messages/record.js';
import { validateName, validateUrl } from '../validate-action.js';
import type { RouteContext, RouteDef } from './types.js';

const ALLOWED = new Set(['name', 'url', 'reuseSession']);

export function recordRoutes(ctx: RouteContext): RouteDef[] {
  const { recording } = ctx.services;
  return [
    {
      path: '/api/record/start',
      remote: 'blocked',
      // The handler makes the sample-mode refusal itself
      writes: false,
      handlers: {
        POST: async ({ body }) => {
          for (const field of Object.keys(body)) {
            if (!ALLOWED.has(field)) return { status: 400, body: { error: UNEXPECTED_FIELD, field } };
          }
          const name = validateName(body.name);
          if (!name.ok) return { status: 400, body: { error: name.message, field: 'name' } };
          const url = validateUrl(body.url);
          if (!url.ok) return { status: 400, body: { error: url.message, field: 'url' } };
          if (body.reuseSession !== undefined && typeof body.reuseSession !== 'boolean') {
            return { status: 400, body: { error: FIELD_NOT_BOOLEAN, field: 'reuseSession' } };
          }
          if (ctx.sample) return { status: 409, body: { error: SAMPLE_MODE } };
          // A second recording must not move the files under the first one
          if (recording.isActive()) return { status: 409, body: { error: RECORD_BUSY } };
          // The recording goes to the file of its application: another site gets its own
          if ((await ctx.applications.selectFor(url.value)) === 'busy') return { status: 409, body: { error: APP_BUSY } };
          try {
            try {
              await ctx.loadSet();
            } catch {
              return { status: 409, body: { error: LOAD_UNREADABLE, field: 'url' } };
            }
            const outcome = recording.start({ name: name.value, url: url.value, reuseSession: body.reuseSession === true });
            return outcome.status === 202
              ? { status: 202, body: { state: 'recording' } }
              : { status: 409, body: { error: outcome.message } };
          } finally {
            ctx.applications.release();
          }
        },
      },
    },
    {
      path: '/api/record/status',
      remote: 'blocked',
      handlers: { GET: async () => ({ status: 200, body: recording.status() }) },
    },
    {
      path: '/api/record/stop',
      remote: 'blocked',
      handlers: {
        POST: async ({ body }) => {
          if (Object.keys(body).length > 0) return { status: 400, body: { error: BODY_MUST_BE_EMPTY } };
          const outcome = recording.stop();
          return outcome.status === 202 ? { status: 202, body: { state: 'saving' } } : { status: 409, body: { error: outcome.message } };
        },
      },
    },
  ];
}
