# Andrew's Arcade API

The backend for Andrew's Arcade: accounts, sessions, Battleship games, and live
Liar's Dice rooms over WebSockets. Built with Node, Hono, `ws`, and MongoDB, in
strict TypeScript. The game rules and the shared response and message types
come from [@min-andrew/arcade-core](https://www.npmjs.com/package/@min-andrew/arcade-core).

Only the arcade's SvelteKit server calls the HTTP routes. The browser connects
directly to just one thing: the socket at `/ws`.

## Environment

Copy `.env.example` to `.env` and set `MONGODB_URI` to your MongoDB
connection string. Never commit `.env`.

## Run it

```sh
npm install
npm run dev         # http://localhost:3000, sockets at ws://localhost:3000/ws
npm run typecheck   # tsc --noEmit
```

Node 22.18 or newer runs the TypeScript directly, so there is no build step.

## Authentication

Sign up or log in to get a `token`, then send it on every request:

```
Authorization: Bearer <token>
```

Logging out deletes the session, so the token stops working.

## Errors

Every error is JSON with one message: `{ "error": "It's not your turn" }`.

| Status | Meaning |
| --- | --- |
| 400 | The body or game id is invalid |
| 401 | Not logged in, or wrong email or password |
| 403 | Logged in, but not a player in this game |
| 404 | No such game or route |
| 409 | Clashes with the current state (email taken, game or room full, already started, not your turn, square already fired at) |
| 500 | Something broke on the server |

## Objects

**User:** `{ id, email, name }`. The password hash is never returned.

**Board:** `{ cells, ships }`. `cells` has 100 cells, row by row, so the cell
at column `x` and row `y` is `cells[y * 10 + x]`. Each cell is
`{ ship, shot }`: `ship` is a ship's name or `null`, and `shot` is `null`,
`"hit"`, or `"miss"`. `ships` is `[{ name, length, sunk }]`.

**Game:** `{ id, status, players, turn, winner }`. `status` is `"waiting"`,
`"active"`, or `"finished"`. `turn` and `winner` are user ids or `null`. Each
player is `{ id, name, board }`.

**Room:** `{ id, status, hostId, members, winner, createdAt }`. `status` is
`"waiting"`, `"playing"`, `"finished"`, or `"abandoned"`. Each member is
`{ id, name }`.

## Endpoints

### Auth

| Method and path | Body | Success | Errors |
| --- | --- | --- | --- |
| `POST /api/auth/signup` | `{ email, password }` (password at least 8 characters) | 201 `{ user, token }` | 400, 409 email taken |
| `POST /api/auth/login` | `{ email, password }` | 200 `{ user, token }` | 400, 401 |
| `POST /api/auth/logout` | none | 200 `{ ok: true }` | 401 |
| `GET /api/auth/me` | none | 200 `{ user }` | 401 |

### Battleship

| Method and path | Body | Success | Errors |
| --- | --- | --- | --- |
| `GET /api/games` | none | 200 `{ open, mine }` | none |
| `POST /api/games` | none | 201 `{ game }` | 401 |
| `GET /api/games/:id` | none | 200 `{ game }` | 400, 401, 404 |
| `POST /api/games/:id/players` | none | 201 `{ game }` | 400, 401, 404, 409 |
| `POST /api/games/:id/shots` | `{ x, y }` (0 to 9) | 201 `{ shot, game }` | 400, 401, 403, 404, 409 |

- **`GET /api/games`:** `open` is the games waiting for a second player (not
  your own), and `mine` is the games you're in. Logged out, `mine` is empty.
  Neither list includes boards.
- **`POST /api/games`:** creates a game with both fleets placed at random.
  You're the first player, and the game waits for a second.
- **`GET /api/games/:id`:**
  - Players come back as `[you, opponent]`.
  - You see your own board in full. On your opponent's board you see only your
    shots and the ships you've sunk.
  - Logged out, a game that isn't finished returns 401.
  - Anyone else who isn't a player gets no boards until the game is finished.
  - Once it's finished, everyone sees both boards.
- **`POST /api/games/:id/players`:** joins a waiting game as the second
  player. The game becomes `active`, and the creator fires first. Returns 409
  if it's your own game or it already has two players.
- **`POST /api/games/:id/shots`:** fires at `(x, y)` on your opponent's board.
  - `shot` is `{ x, y, result }`, where `result` is `"hit"` or `"miss"`.
  - Returns 403 if you aren't a player. Returns 409 if the game isn't active,
    it isn't your turn, or you already fired at that square.
  - When the last ship sinks, the game is `finished` and you're the `winner`.

### Liar's Dice

| Method and path | Body | Success | Errors |
| --- | --- | --- | --- |
| `GET /api/liars-dice` | none | 200 `{ open, mine }` | none |
| `POST /api/liars-dice` | none | 201 `{ room }` | 401 |
| `GET /api/liars-dice/:id` | none | 200 `{ room }` | 400, 401, 404 |
| `POST /api/liars-dice/:id/players` | none | 201 `{ room }` | 400, 401, 404, 409 |
| `POST /api/realtime/tickets` | none | 201 `{ ticket, expiresAt }` | 401 |

- **`GET /api/liars-dice`:** `open` is the rooms waiting for players that you
  aren't in, and `mine` is your unfinished rooms. Logged out, `mine` is empty.
- **`POST /api/liars-dice/:id/players`:** joins a room before its game starts.
  Returns 409 if you're already in it, it has 6 players, or the game has
  started.
- **`POST /api/realtime/tickets`:** a signed pass that works once and expires
  in 30 seconds. The SvelteKit server asks for one on the browser's behalf.

`GET /` returns `{ ok: true }`. The app calls it to wake the server.

## Sockets

Connect to `/ws`. Every message, in both directions, is JSON shaped like
`{ "type": "...", "payload": { ... } }`. The types are `ClientMessage` and
`ServerMessage` in arcade-core.

### Messages the browser sends

| Type | Payload | What it does |
| --- | --- | --- |
| `join` | `{ ticket, roomId }` | Must come first, within 5 seconds. You must already have joined the room over HTTP. |
| `start` | `{}` | Starts the game. Any member can send it once 3 are connected. Members who aren't connected are left out. |
| `bid` | `{ quantity, face }` | Raises the bid, on your turn. |
| `challenge` | `{}` | Challenges the last bid, on your turn. |

### Messages the server sends

| Type | Payload | When |
| --- | --- | --- |
| `state` | `{ room, game, you, notice }` | To everyone in the room after every change. |
| `error` | `{ code, message }` | Only to the player whose message was refused. Nothing changes. |

- **`room`** is `{ id, status, hostId, members }`. Each member also has
  `connected`, and `leavesAt`: when a player who dropped will be removed, or
  `null`.
- **`game`** is the game as that player may see it: their own dice, and only a
  count for everyone else. It's `null` before the game starts.
- **`you`** is the player's own user id, and **`notice`** is something to
  announce, such as "Ben disconnected", or `null`.
- **`code`** is `bad_message`, `unauthorized`, `not_member`, `not_found`,
  `conflict`, or `rule`.

| Close code | Meaning |
| --- | --- |
| 4001 | Bad, used, or expired ticket. Get a new one and try again. |
| 4003 | Not a member of this room, or no such room. Don't retry. |
| 4008 | No `join` message in time. |

Before closing with 4001 or 4003, the server sends an `error` with the reason.
Clients should act on that message, because Render's proxy doesn't pass the
close code on to the browser.

### What the server decides

A client can only ask. The server checks the shape of every message and then
the game rules. It rolls the dice, keeps track of turns, settles challenges,
and decides who won, so a message claiming "I won" is refused.

### Dropped connections

- **Noticing:** a closed tab is noticed right away. The server also pings every
  10 seconds and ends any socket that missed the last ping, which catches lost
  Wi-Fi or a sleeping laptop.
- **Coming back:** the browser gets a new ticket and joins again. It's sent the
  current state, including the player's own dice.
- **Not waiting forever:** a player who drops mid-game has 30 seconds to come
  back. After that their dice are removed and a new round starts. If only one
  player has dice left, they win.
- **Two tabs:** a player only counts as disconnected once every tab is closed.
- **Restarts:** finished games are saved in MongoDB. A game in progress lives
  in memory, so if the API restarts, its room is marked `abandoned`.
