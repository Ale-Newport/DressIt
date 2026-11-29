import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.ts';
import { withUser } from '../../db/index.ts';
import { isoDate, parse, uuid } from '../../lib/validation.ts';
import { calendarLooks, deleteWear, startCalendarWork } from './looks.ts';

/** Visual outfit calendar: the looks of a range on the user's avatar, and undoing a logged wear. */
export async function calendarLookRoutes(app: FastifyInstance, ctx: AppContext, requireAuth: preHandlerAsyncHookHandler) {
  app.get('/v1/calendar/looks', { preHandler: requireAuth }, async (req) => {
    const q = parse(z.object({ from: isoDate, to: isoDate, render: z.enum(['0', '1']).optional() }), req.query);
    const { body, work } = await withUser(ctx.db, req.userId, (trx) => calendarLooks(ctx, trx, req.userId, q.from, q.to));
    // After the read: missing cut-outs and the next render run in the background (`render=0`: prefetch, none).
    if (q.render !== '0') startCalendarWork(ctx, req.userId, work, (err) => req.log.warn({ err }, 'Calendario: no se ha podido preparar un look'));
    return body;
  });

  app.delete('/v1/history/:id', { preHandler: requireAuth }, async (req, reply) => {
    await withUser(ctx.db, req.userId, (trx) => deleteWear(trx, parse(uuid, (req.params as { id: string }).id)));
    return reply.status(204).send();
  });
}
