import { MongoClient, type Db } from 'mongodb';
import type { BattleshipDoc, RoomDoc, SessionDoc, UserDoc } from './types.ts';

let dbPromise: Promise<Db> | undefined;

export function getDb(): Promise<Db> {
  dbPromise ??= connect();
  return dbPromise;
}

async function connect(): Promise<Db> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set. Copy .env.example to .env and fill it in.');
  const client = await MongoClient.connect(uri);
  const db = client.db();
  await db.collection('users').createIndex({ email: 1 }, { unique: true });
  return db;
}

export async function collections() {
  const db = await getDb();
  return {
    users: db.collection<UserDoc>('users'),
    sessions: db.collection<SessionDoc>('sessions'),
    games: db.collection<BattleshipDoc>('games'),
    rooms: db.collection<RoomDoc>('liarsDiceRooms'),
  };
}
