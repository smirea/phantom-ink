# Phantom Ink

Web groundwork for Phantom Ink. The current goal is room/state infrastructure, not full game enforcement.

## Rules

Rules notes and board references live in [rules.md](./rules.md). The source page is https://resonym.com/how-to-play/phantom-ink.

## Design

Design language notes live in [design.md](./design.md).

## Architecture

- A room has no server. Every browser in it holds the whole room, one of them hosts it and applies everyone's actions with the shared reducer, and when that one leaves another carries on from the room it held. This is [`@stefan.inc/game-networking`](https://github.com/smirea/game-networking), peer to peer over WebRTC.
- `apps/server`: a Cloudflare Worker. It introduces the browsers of a room to one another (`/signal`), keeps who the players are in D1 through Drizzle (`/api/rpc`), and serves the built UI. It is https://phantom-ink.stf.lol.
- `apps/ui`: SvelteKit SPA. Vite passes same-origin `/api/*` and `/signal` to the Worker in development. `src/lib/rooms.ts` is all of the networking.
- `packages/shared`: shared TypeScript state, room types, and the reducer the hosting browser applies.

Rooms use four-letter codes. Client identity is stored in localStorage, namespaced by `?DEBUG_ID=` so multiple browser tabs can act as separate users.

## Development

```sh
bun install
bun run dev
```

`bun run dev` runs the Worker under `wrangler dev` with a local database, whose tables come from `apps/server/migrations`.

Local UI host: http://phantom-ink.localhost (via localias)

Checks:

```sh
bun run lint
bun run typecheck
bun run test
bun run build
```

The pre-commit hook runs lint and format fixes on the staged files, the type check, and the tests. CI runs each check as its own parallel job; `.github/CI.md` describes them.

## Debugging

In a room, the browser exposes:

```js
window.DEBUG.getState();
window.DEBUG.setState(state);
window.DEBUG.loadState(state);
window.DEBUG.getRoom();
```

`setState` and `loadState` accept a state object, `{ state }`, or JSON. They send a room `load-state` action when connected.
