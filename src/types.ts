import type { ObjectId, WithId } from 'mongodb';
import type { BattleshipBoard, BattleshipStatus, RoomStatus } from '@min-andrew/arcade-core';

// What each collection stores. Response shapes live in @min-andrew/arcade-core.

export interface UserDoc {
  email: string;
  name: string;
  passwordHash: string;
}
export type UserRecord = WithId<UserDoc>;

export interface SessionDoc {
  token: string;
  userId: ObjectId;
}

export interface BattleshipPlayerDoc {
  userId: ObjectId | null;
  name: string | null;
  board: BattleshipBoard;
}

export interface BattleshipDoc {
  status: BattleshipStatus;
  players: BattleshipPlayerDoc[];
  turn: ObjectId | null;
  winner: ObjectId | null;
}

export interface RoomMemberDoc {
  userId: ObjectId;
  name: string;
}

export interface RoomDoc {
  status: RoomStatus;
  hostId: ObjectId;
  members: RoomMemberDoc[];
  winner: ObjectId | null;
  createdAt: Date;
}

export interface AppEnv {
  Variables: {
    user: UserRecord | null;
    token: string | null;
  };
}
