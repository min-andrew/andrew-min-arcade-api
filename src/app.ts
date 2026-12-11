import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ApiError, OkResponse } from '@min-andrew/arcade-core';
import { loadUser } from './session.ts';
import { auth } from './routes/auth.ts';
import { games } from './routes/games.ts';
import { liarsDice } from './routes/liarsDice.ts';
import { realtime } from './routes/realtime.ts';
import type { AppEnv } from './types.ts';

export const app = new Hono<AppEnv>();

// The app calls this to wake the server on Render's free plan
app.get('/', (c) => c.json<OkResponse>({ ok: true }, 200));

app.use('/api/*', loadUser);
app.route('/api/auth', auth);
app.route('/api/games', games);
app.route('/api/liars-dice', liarsDice);
app.route('/api/realtime', realtime);

app.notFound((c) => c.json<ApiError>({ error: `No route for ${c.req.method} ${c.req.path}` }, 404));

app.onError((error, c) => {
  if (error instanceof HTTPException) {
    return c.json<ApiError>({ error: error.message }, error.status);
  }
  console.error(error);
  return c.json<ApiError>({ error: 'Something went wrong on the server' }, 500);
});
