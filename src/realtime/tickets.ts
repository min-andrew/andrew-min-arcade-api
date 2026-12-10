import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// A ticket is a signed, single-use pass that says who is opening a socket:
// base64url(JSON payload) + "." + base64url(HMAC-SHA256 of that part).
// The API both signs and checks tickets, so a secret made at startup is enough.

const TICKET_SECONDS = 30;
const secret = randomBytes(32);

export interface TicketHolder {
  userId: string;
  name: string;
}

interface TicketPayload extends TicketHolder {
  expiresAt: number;
  nonce: string;
}

// Nonces already redeemed, kept until they expire, so each ticket works once
const used = new Map<string, number>();

const sign = (data: string) => createHmac('sha256', secret).update(data).digest('base64url');

export function createTicket(holder: TicketHolder): { ticket: string; expiresAt: Date } {
  const payload: TicketPayload = {
    ...holder,
    expiresAt: Date.now() + TICKET_SECONDS * 1000,
    nonce: randomBytes(12).toString('base64url'),
  };
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return { ticket: `${data}.${sign(data)}`, expiresAt: new Date(payload.expiresAt) };
}

/** The holder of a valid, unexpired, unused ticket, or null */
export function redeemTicket(ticket: string): TicketHolder | null {
  const [data, signature] = ticket.split('.');
  if (!data || !signature) return null;

  const expected = Buffer.from(sign(data));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;

  // The signature matches, so this is a payload the API made itself
  const payload: TicketPayload = JSON.parse(Buffer.from(data, 'base64url').toString());

  const now = Date.now();
  for (const [nonce, expiry] of used) if (expiry < now) used.delete(nonce);
  if (payload.expiresAt < now || used.has(payload.nonce)) return null;
  used.set(payload.nonce, payload.expiresAt);

  return { userId: payload.userId, name: payload.name };
}
