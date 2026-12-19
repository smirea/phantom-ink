# Phantom Ink

Play Phantom Ink in a browser with two teams of spirits and mediums. Four to twelve players can sit down, and spectators can follow the board in TV mode.

## Rules

Rules notes and board references live in [rules.md](./rules.md). The source page is https://resonym.com/how-to-play/phantom-ink.

## Design

Design language notes live in [design.md](./design.md).

## Architecture

- A room has no server. Every browser in it holds the whole room, one of them hosts it and applies everyone's actions with the shared reducer, and when that one leaves another carries on from the room it held. This is [`@stefan.inc/game-networking`](https://github.com/smirea/game-networking), peer to peer over WebRTC.
- `apps/server`: a Cloudflare Worker. It introduces the browsers of a room to one another (`/signal`), keeps who the players are in D1 through Drizzle (`/api/rpc`), and serves the built UI. It is https://phantom-ink.stf.lol.
- `apps/ui`: SvelteKit SPA. Vite passes same-origin `/api/*` and `/signal` to the Worker in development. `src/lib/rooms.ts` is all of the networking.
- The shared rules in `packages/shared/src/game.ts` use [@stefan.inc/boardgame-engine](https://github.com/smirea/boardgame-engine). The host, optimistic client and local debug session resolve votes and automatic turn changes in the same engine. The game ID seeds spirit selection, the word card and the question deck.
- In standard games both spirits vote for a word from the same card. With “Use your own words” enabled, either spirit can propose a word or phrase. Selecting the same proposal starts the first turn. Only spirits see proposals during setup.

Rooms use four-letter codes. Client identity is stored in localStorage, namespaced by `?DEBUG_ID=` so multiple browser tabs can act as separate users.

## Development

```sh
bun install
bun run dev
```

`bun run dev` runs the Worker under `wrangler dev` with a local database, whose tables come from `apps/server/migrations`.

Local UI host: https://phantom-ink.localhost (via `mpm`)

Checks:

```sh
bun run lint
bun run typecheck
bun run test
bun run build
```

The pre-commit hook runs lint and format fixes on the staged files, the type check, and the tests. CI runs each check as its own parallel job; `.github/CI.md` describes them.

## Debugging

Open `/debug/game` to play locally. Click player names to switch viewers and vote as each role. Reset deals a fresh game.

In a room, the browser exposes:

```js
window.DEBUG.getState();
window.DEBUG.setState(state);
window.DEBUG.loadState(state);
window.DEBUG.getRoom();
```

`setState` and `loadState` accept a state object, `{ state }`, or JSON. They send a room `load-state` action when connected.
