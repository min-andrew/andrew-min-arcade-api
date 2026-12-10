import { Hono } from 'hono';
import type { TicketResponse } from '@min-andrew/arcade-core';
import { createTicket } from '../realtime/tickets.ts';
import { currentUser, requireUser } from '../session.ts';
import type { AppEnv } from '../types.ts';

export const realtime = new Hono<AppEnv>();

realtime.post('/tickets', requireUser, (c) => {
  const user = currentUser(c);
  const { ticket, expiresAt } = createTicket({ userId: String(user._id), name: user.name });
  return c.json<TicketResponse>({ ticket, expiresAt: expiresAt.toISOString() }, 201);
});
