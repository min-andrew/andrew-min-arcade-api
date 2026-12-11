// Live rooms, kept in memory. Browsers only send intentions (bid, challenge).
// This file checks them against the rules, then sends each player their own view.

import { ObjectId, type WithId } from 'mongodb';
import type { WebSocket } from 'ws';
import {
  MIN_PLAYERS,
  challenge,
  checkBid,
  checkChallenge,
  createGame,
  placeBid,
  removePlayer,
  viewFor,
  type Bid,
  type ErrorCode,
  type LiarsGame,
  type PresenceMember,
  type RoomMember,
  type RoomState,
  type RoomStatus,
  type ServerMessage,
} from '@min-andrew/arcade-core';
import { collections } from '../db.ts';
import type { RoomDoc } from '../types.ts';

/** How long a disconnected player has to come back before they leave the game */
const LEAVE_AFTER_MS = 30_000;

/** A refusal to send back to one client; nothing about the room changes */
export class RoomError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface LiveRoom {
  id: string;
  status: RoomStatus;
  hostId: string;
  members: RoomMember[];
  /** Open sockets per user: a player may have the game open in two tabs */
  sockets: Map<string, Set<WebSocket>>;
  game: LiarsGame | null;
  /** Players who dropped mid-game, and when they'll be removed */
  leaving: Map<string, { at: number; timer: NodeJS.Timeout }>;
}

const rooms = new Map<string, LiveRoom>();

export function send(ws: WebSocket, message: ServerMessage): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
}

const nameOf = (room: LiveRoom, userId: string) =>
  room.members.find((member) => member.id === userId)?.name ?? 'A player';

const isConnected = (room: LiveRoom, userId: string) => (room.sockets.get(userId)?.size ?? 0) > 0;

function presence(room: LiveRoom): PresenceMember[] {
  return room.members.map((member) => ({
    ...member,
    connected: isConnected(room, member.id),
    leavesAt: room.leaving.get(member.id)?.at ?? null,
  }));
}

function stateFor(room: LiveRoom, userId: string, notice: string | null): RoomState {
  return {
    room: { id: room.id, status: room.status, hostId: room.hostId, members: presence(room) },
    game: room.game ? viewFor(room.game, userId) : null,
    you: userId,
    notice,
  };
}

/** Sends every connected player their own view of the room */
function sendRoomState(room: LiveRoom, notice: string | null = null): void {
  for (const [userId, sockets] of room.sockets) {
    const message: ServerMessage = { type: 'state', payload: stateFor(room, userId, notice) };
    for (const ws of sockets) send(ws, message);
  }
}

function toMembers(doc: WithId<RoomDoc>): RoomMember[] {
  return doc.members.map((member) => ({ id: String(member.userId), name: member.name }));
}

/** The live room, loading it from the database the first time someone connects */
export async function openRoom(id: string): Promise<LiveRoom> {
  const live = rooms.get(id);
  if (live) return live;

  const { rooms: roomsCollection } = await collections();
  const doc = await roomsCollection.findOne({ _id: new ObjectId(id) });
  if (!doc) throw new RoomError('not_found', 'This room does not exist');

  // A game that was playing when the API restarted lost its dice: say so
  let status = doc.status;
  if (status === 'playing') {
    status = 'abandoned';
    await roomsCollection.updateOne({ _id: doc._id }, { $set: { status } });
  }

  // Another connection may have loaded it while we waited
  const again = rooms.get(id);
  if (again) return again;

  const room: LiveRoom = {
    id,
    status,
    hostId: String(doc.hostId),
    members: toMembers(doc),
    sockets: new Map(),
    game: null,
    leaving: new Map(),
  };
  rooms.set(id, room);
  return room;
}

/** Someone joined over HTTP: show them in the lobby straight away */
export function membersChanged(doc: WithId<RoomDoc>): void {
  const room = rooms.get(String(doc._id));
  if (!room || room.status !== 'waiting') return;
  room.members = toMembers(doc);
  sendRoomState(room);
}

export function connect(room: LiveRoom, userId: string, ws: WebSocket): void {
  if (!room.members.some((member) => member.id === userId)) {
    throw new RoomError('not_member', room.status === 'waiting' ? 'Join this room first' : 'This game has already started');
  }

  const sockets = room.sockets.get(userId) ?? new Set();
  sockets.add(ws);
  room.sockets.set(userId, sockets);

  // Back in time: cancel their removal
  const leaving = room.leaving.get(userId);
  if (leaving) {
    clearTimeout(leaving.timer);
    room.leaving.delete(userId);
    sendRoomState(room, `${nameOf(room, userId)} reconnected`);
  } else {
    sendRoomState(room);
  }
}

export function disconnect(room: LiveRoom, userId: string, ws: WebSocket): void {
  const sockets = room.sockets.get(userId);
  sockets?.delete(ws);
  if (sockets && sockets.size > 0) return; // still open in another tab
  room.sockets.delete(userId);

  const stillPlaying = room.game?.players.some((player) => player.id === userId && player.dice.length > 0);
  if (room.status === 'playing' && stillPlaying) {
    const at = Date.now() + LEAVE_AFTER_MS;
    const timer = setTimeout(() => leaveForGood(room, userId), LEAVE_AFTER_MS);
    room.leaving.set(userId, { at, timer });
    sendRoomState(room, `${nameOf(room, userId)} disconnected`);
  } else {
    sendRoomState(room);
  }

  // Only a game in progress has to stay in memory; the rest is in the database
  if (room.sockets.size === 0 && room.status !== 'playing') rooms.delete(room.id);
}

/** The game can't wait forever: a player gone too long leaves the game */
function leaveForGood(room: LiveRoom, userId: string): void {
  room.leaving.delete(userId);
  if (isConnected(room, userId) || !room.game || room.status !== 'playing') return;
  room.game = removePlayer(room.game, userId);
  afterMove(room, `${nameOf(room, userId)} was away too long and left the game`).catch(console.error);
}

export async function startGame(room: LiveRoom, userId: string): Promise<void> {
  if (room.status !== 'waiting') throw new RoomError('conflict', 'This game has already started');

  const here = room.members.filter((member) => isConnected(room, member.id));
  if (here.length < MIN_PLAYERS) {
    throw new RoomError('rule', `You need at least ${MIN_PLAYERS} connected players to start (${here.length} here)`);
  }

  // Decide in memory first, so a second start message can't start twice
  room.status = 'playing';
  room.members = here;
  room.game = createGame(here);

  const { rooms: roomsCollection } = await collections();
  await roomsCollection.updateOne(
    { _id: new ObjectId(room.id), status: 'waiting' },
    {
      $set: {
        status: 'playing',
        members: here.map((member) => ({ userId: new ObjectId(member.id), name: member.name })),
      },
    }
  );
  sendRoomState(room, `${nameOf(room, userId)} started the game`);
}

function playingGame(room: LiveRoom): LiarsGame {
  if (room.status !== 'playing' || !room.game) throw new RoomError('conflict', 'The game is not in progress');
  return room.game;
}

export async function bid(room: LiveRoom, userId: string, offer: Bid): Promise<void> {
  const game = playingGame(room);
  const problem = checkBid(game, userId, offer);
  if (problem) throw new RoomError('rule', problem);
  room.game = placeBid(game, userId, offer);
  await afterMove(room, null);
}

export async function challengeBid(room: LiveRoom, userId: string): Promise<void> {
  const game = playingGame(room);
  const problem = checkChallenge(game, userId);
  if (problem) throw new RoomError('rule', problem);
  room.game = challenge(game, userId);
  await afterMove(room, null);
}

/** Broadcasts the new state, and saves the result if the game just ended */
async function afterMove(room: LiveRoom, notice: string | null): Promise<void> {
  const winner = room.game?.status === 'finished' ? room.game.winner : null;
  if (winner) {
    room.status = 'finished';
    for (const { timer } of room.leaving.values()) clearTimeout(timer);
    room.leaving.clear();
  }
  sendRoomState(room, notice);

  if (winner) {
    const { rooms: roomsCollection } = await collections();
    await roomsCollection.updateOne(
      { _id: new ObjectId(room.id) },
      { $set: { status: 'finished', winner: new ObjectId(winner) } }
    );
    if (room.sockets.size === 0) rooms.delete(room.id);
  }
}
