import {
  hideShips,
  type BattleshipGameView,
  type BattleshipSummary,
  type PlayerSummary,
  type RoomSummary,
  type User,
} from '@min-andrew/arcade-core';
import type { ObjectId, WithId } from 'mongodb';
import type { BattleshipDoc, BattleshipPlayerDoc, RoomDoc, UserRecord } from './types.ts';

// Lists are fetched without boards
export type GameListDoc = WithId<Omit<BattleshipDoc, 'players'> & { players: Omit<BattleshipPlayerDoc, 'board'>[] }>;

const idOf = (value: ObjectId | null): string | null => (value ? String(value) : null);

export function toUserView(user: UserRecord): User {
  return { id: String(user._id), email: user.email, name: user.name };
}

function playerSummary(player: Omit<BattleshipPlayerDoc, 'board'>): PlayerSummary {
  return { id: idOf(player.userId), name: player.name };
}

export function toGameSummary(game: GameListDoc): BattleshipSummary {
  return {
    id: String(game._id),
    status: game.status,
    players: game.players.map(playerSummary),
    turn: idOf(game.turn),
    winner: idOf(game.winner),
  };
}

export function toGameView(game: WithId<BattleshipDoc>, viewer: UserRecord | null): BattleshipGameView {
  const myIndex = game.players.findIndex((player) => viewer && idOf(player.userId) === String(viewer._id));
  const isPlayer = myIndex !== -1;
  const finished = game.status === 'finished';
  const ordered = isPlayer ? [game.players[myIndex], game.players[1 - myIndex]] : game.players;

  const boardFor = (player: BattleshipPlayerDoc, index: number) =>
    finished || (isPlayer && index === 0) ? player.board : isPlayer && player.userId ? hideShips(player.board) : null;

  return {
    ...toGameSummary(game),
    players: ordered
      .filter((player) => player !== undefined)
      .map((player, index) => ({ ...playerSummary(player), board: boardFor(player, index) })),
  };
}

export function toRoomSummary(room: WithId<RoomDoc>): RoomSummary {
  return {
    id: String(room._id),
    status: room.status,
    hostId: String(room.hostId),
    members: room.members.map((member) => ({ id: String(member.userId), name: member.name })),
    winner: idOf(room.winner),
    createdAt: room.createdAt.toISOString(),
  };
}
