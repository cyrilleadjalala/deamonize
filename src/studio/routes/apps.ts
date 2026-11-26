/** `GET /api/apps` and `POST /api/apps/select`: the applications of this folder and the one the Studio shows. */
import { APP_BUSY, APP_UNKNOWN } from '../messages/apps.js';
import { UNEXPECTED_FIELD } from '../messages/common.js';
import type { RouteContext, RouteDef } from './types.js';

export function appRoutes(ctx: RouteContext): RouteDef[] {
  return [
    {
      path: '/api/apps',
      remote: 'blocked',
      handlers: { GET: async () => ({ status: 200, body: { apps: ctx.sample ? [] : await ctx.applications.list() } }) },
    },
    {
      path: '/api/apps/select',
      remote: 'blocked',
      handlers: {
        POST: async ({ body }) => {
          for (const field of Object.keys(body)) {
            if (field !== 'id') return { status: 400, body: { error: UNEXPECTED_FIELD, field } };
          }
          if (typeof body.id !== 'string') return { status: 400, body: { error: APP_UNKNOWN, field: 'id' } };
          const outcome = await ctx.applications.select(body.id);
          if (outcome === 'busy') return { status: 409, body: { error: APP_BUSY } };
          if (outcome === 'unknown') return { status: 404, body: { error: APP_UNKNOWN, field: 'id' } };
          return { status: 200, body: { apps: await ctx.applications.list() } };
        },
      },
    },
  ];
}
