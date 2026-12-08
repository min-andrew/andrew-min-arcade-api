import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { MongoServerError } from 'mongodb';
import type { AuthResponse, MeResponse, OkResponse } from '@min-andrew/arcade-core';
import { collections } from '../db.ts';
import { reallyReallySecureCheckPassword, reallyReallySecureHashPassword } from '../security.ts';
import { currentUser, requireUser, startSession } from '../session.ts';
import type { AppEnv, UserDoc } from '../types.ts';
import { credentialsSchema, validate } from '../validation.ts';
import { toUserView } from '../views.ts';

export const auth = new Hono<AppEnv>();

auth.post('/signup', validate('json', credentialsSchema), async (c) => {
  const { email, password } = c.req.valid('json');
  const { users } = await collections();

  const doc: UserDoc = {
    email,
    name: email.split('@')[0] ?? email,
    passwordHash: await reallyReallySecureHashPassword(password),
  };

  try {
    const { insertedId } = await users.insertOne(doc);
    const token = await startSession(insertedId);
    return c.json<AuthResponse>({ user: toUserView({ ...doc, _id: insertedId }), token }, 201);
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000) {
      throw new HTTPException(409, { message: 'An account with that email already exists' });
    }
    throw error;
  }
});

auth.post('/login', validate('json', credentialsSchema), async (c) => {
  const { email, password } = c.req.valid('json');
  const { users } = await collections();

  const user = await users.findOne({ email });
  const ok = user && (await reallyReallySecureCheckPassword(password, user.passwordHash));
  if (!user || !ok) {
    throw new HTTPException(401, { message: 'Email or password is incorrect' });
  }

  const token = await startSession(user._id);
  return c.json<AuthResponse>({ user: toUserView(user), token }, 200);
});

auth.post('/logout', requireUser, async (c) => {
  const { sessions } = await collections();
  await sessions.deleteOne({ token: c.get('token') ?? '' });
  return c.json<OkResponse>({ ok: true }, 200);
});

auth.get('/me', requireUser, (c) => c.json<MeResponse>({ user: toUserView(currentUser(c)) }, 200));
