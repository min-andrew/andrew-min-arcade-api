import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { ObjectId, type WithId } from 'mongodb';
import { MAX_PLAYERS, type RoomListResponse, type RoomResponse } from '@min-andrew/arcade-core';
import { collections } from '../db.ts';
import { membersChanged } from '../realtime/rooms.ts';
import { currentUser, requireUser } from '../session.ts';
import type { AppEnv, RoomDoc } from '../types.ts';
import { gameIdSchema, validate } from '../validation.ts';
import { toRoomSummary } from '../views.ts';

export const liarsDice = new Hono<AppEnv>();

async function findRoom(id: string): Promise<WithId<RoomDoc>> {
  const { rooms } = await collections();
  const room = await rooms.findOne({ _id: new ObjectId(id) });
  if (!room) throw new HTTPException(404, { message: 'Room not found' });
  return room;
}

liarsDice.get('/', async (c) => {
  const user = c.get('user');
  const { rooms } = await collections();
  const newestFirst = { createdAt: -1 } as const;
  const openFilter = user ? { status: 'waiting' as const, 'members.userId': { $ne: user._id } } : { status: 'waiting' as const };

  const [open, mine] = await Promise.all([
    rooms.find(openFilter).sort(newestFirst).toArray(),
    user
      ? rooms.find({ 'members.userId': user._id, status: { $in: ['waiting', 'playing'] } }).sort(newestFirst).toArray()
      : [],
  ]);

  return c.json<RoomListResponse>({ open: open.map(toRoomSummary), mine: mine.map(toRoomSummary) }, 200);
});

liarsDice.post('/', requireUser, async (c) => {
  const user = currentUser(c);
  const { rooms } = await collections();
  const room: RoomDoc = {
    status: 'waiting',
    hostId: user._id,
    members: [{ userId: user._id, name: user.name }],
    winner: null,
    createdAt: new Date(),
  };
  const { insertedId } = await rooms.insertOne(room);
  return c.json<RoomResponse>({ room: toRoomSummary({ ...room, _id: insertedId }) }, 201);
});

liarsDice.get('/:id', requireUser, validate('param', gameIdSchema), async (c) => {
  return c.json<RoomResponse>({ room: toRoomSummary(await findRoom(c.req.valid('param').id)) }, 200);
});

liarsDice.post('/:id/players', requireUser, validate('param', gameIdSchema), async (c) => {
  const user = currentUser(c);
  const room = await findRoom(c.req.valid('param').id);

  if (room.members.some((member) => String(member.userId) === String(user._id))) {
    throw new HTTPException(409, { message: "You're already in this room" });
  }
  if (room.status !== 'waiting') throw new HTTPException(409, { message: 'This game has already started' });
  if (room.members.length >= MAX_PLAYERS) {
    throw new HTTPException(409, { message: `This room is full (${MAX_PLAYERS} players)` });
  }

  // The filter repeats the checks, so a join can't sneak in as the game starts
  const { rooms } = await collections();
  const joined = await rooms.findOneAndUpdate(
    { _id: room._id, status: 'waiting', 'members.userId': { $ne: user._id }, [`members.${MAX_PLAYERS - 1}`]: { $exists: false } },
    { $push: { members: { userId: user._id, name: user.name } } },
    { returnDocument: 'after' }
  );
  if (!joined) throw new HTTPException(409, { message: 'This game has already started or is full' });

  membersChanged(joined);
  return c.json<RoomResponse>({ room: toRoomSummary(joined) }, 201);
});
