import type { Server } from 'node:http';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { z } from 'zod';
import { CLOSE_CODES, type ClientMessage } from '@min-andrew/arcade-core';
import { bid, challengeBid, connect, disconnect, openRoom, RoomError, send, startGame, type LiveRoom } from './rooms.ts';
import { redeemTicket } from './tickets.ts';

const JOIN_WITHIN_MS = 5_000;
const HEARTBEAT_MS = 10_000;

const emptyPayload = z.strictObject({});
const clientMessageSchema: z.ZodType<ClientMessage> = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('join'),
    payload: z.strictObject({ ticket: z.string().max(2000), roomId: z.string().regex(/^[0-9a-f]{24}$/i) }),
  }),
  z.strictObject({ type: z.literal('start'), payload: emptyPayload }),
  z.strictObject({ type: z.literal('bid'), payload: z.strictObject({ quantity: z.int(), face: z.int() }) }),
  z.strictObject({ type: z.literal('challenge'), payload: emptyPayload }),
]);

interface Client {
  ws: WebSocket;
  alive: boolean;
  seat: { room: LiveRoom; userId: string } | null;
}

function parse(data: RawData): ClientMessage {
  try {
    return clientMessageSchema.parse(JSON.parse(data.toString()));
  } catch {
    throw new RoomError('bad_message', "That message isn't one the server understands");
  }
}

function sendError(ws: WebSocket, error: unknown): void {
  if (!(error instanceof RoomError)) console.error(error);
  const payload =
    error instanceof RoomError
      ? { code: error.code, message: error.message }
      : { code: 'conflict' as const, message: 'Something went wrong on the server' };
  send(ws, { type: 'error', payload });
}

async function join(client: Client, ticket: string, roomId: string): Promise<void> {
  const { ws } = client;
  if (client.seat) throw new RoomError('conflict', 'This socket has already joined a room');

  const holder = redeemTicket(ticket);
  if (!holder) {
    sendError(ws, new RoomError('unauthorized', 'Your ticket is invalid or expired'));
    return ws.close(CLOSE_CODES.unauthorized);
  }

  try {
    const room = await openRoom(roomId);
    // The socket may have closed or joined while the room was loading
    if (client.seat || ws.readyState !== ws.OPEN) return;
    connect(room, holder.userId, ws);
    client.seat = { room, userId: holder.userId };
  } catch (error) {
    if (!(error instanceof RoomError)) throw error;
    sendError(ws, error);
    ws.close(CLOSE_CODES.forbidden);
  }
}

async function handle(client: Client, data: RawData): Promise<void> {
  const message = parse(data);
  if (message.type === 'join') return join(client, message.payload.ticket, message.payload.roomId);
  if (!client.seat) throw new RoomError('unauthorized', 'Send a join message first');

  const { room, userId } = client.seat;
  switch (message.type) {
    case 'start':
      return startGame(room, userId);
    case 'bid':
      return bid(room, userId, message.payload);
    case 'challenge':
      return challengeBid(room, userId);
    default:
      // A new ClientMessage that isn't handled above fails to compile here
      message satisfies never;
  }
}

/** Accepts sockets at /ws. A browser's first message must be a join with a ticket. */
export function attachRealtime(server: Server): void {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
  const clients = new Set<Client>();

  wss.on('connection', (ws) => {
    const client: Client = { ws, alive: true, seat: null };
    clients.add(client);

    const joinTimer = setTimeout(() => {
      if (!client.seat) ws.close(CLOSE_CODES.timeout);
    }, JOIN_WITHIN_MS);

    ws.on('pong', () => {
      client.alive = true;
    });
    ws.on('message', (data) => {
      handle(client, data).catch((error: unknown) => sendError(ws, error));
    });
    ws.on('close', () => {
      clearTimeout(joinTimer);
      clients.delete(client);
      if (client.seat) disconnect(client.seat.room, client.seat.userId, ws);
    });
    ws.on('error', () => ws.terminate());
  });

  // A dropped connection can go quiet without closing, so end any that miss a ping
  setInterval(() => {
    for (const client of clients) {
      if (!client.alive) {
        client.ws.terminate();
        continue;
      }
      client.alive = false;
      client.ws.ping();
    }
  }, HEARTBEAT_MS);
}
