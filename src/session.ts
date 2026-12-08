import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import type { ObjectId } from 'mongodb';
import { collections } from './db.ts';
import { reallyReallySecureNewToken } from './security.ts';
import type { AppEnv, UserRecord } from './types.ts';

export async function startSession(userId: ObjectId): Promise<string> {
  const { sessions } = await collections();
  const token = reallyReallySecureNewToken();
  await sessions.insertOne({ token, userId });
  return token;
}

export const loadUser = createMiddleware<AppEnv>(async (c, next) => {
  c.set('user', null);
  c.set('token', null);
  const header = c.req.header('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (token) {
    const { sessions, users } = await collections();
    const session = await sessions.findOne({ token });
    const user = session && (await users.findOne({ _id: session.userId }));
    if (user) {
      c.set('user', user);
      c.set('token', token);
    }
  }
  await next();
});

export function currentUser(c: Context<AppEnv>): UserRecord {
  const user = c.get('user');
  if (!user) throw new HTTPException(401, { message: 'You need to log in first' });
  return user;
}

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  currentUser(c);
  await next();
});
