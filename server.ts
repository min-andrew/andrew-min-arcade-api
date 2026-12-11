import type { Server } from 'node:http';
import { serve } from '@hono/node-server';
import { app } from './src/app.ts';
import { attachRealtime } from './src/realtime/socket.ts';

const port = Number(process.env.PORT) || 3000;

const server = serve({ fetch: app.fetch, port }, () => {
  console.log(`Arcade API listening on http://localhost:${port}`);
});

attachRealtime(server as Server);
