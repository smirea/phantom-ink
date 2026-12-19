# Stack

- Runtime: Cloudflare Worker (API and signaling), Bun for tooling
- Language: TypeScript, Svelte
- UI: SvelteKit SPA
- Styling: Svelte CSS with Tailwind CSS v4 available
- Data Fetching: TanStack Query
- Linting: Oxlint + oxfmt
- Git Hooks: Lefthook
- Utility helpers: prefer `es-toolkit` for common collection, object, and math helpers.

# Architecture

- A room has no server. Every browser in it holds the whole room, one of them hosts it and applies everyone's actions with `nextOnlineRoomState` (`packages/shared/src/onlineGame.ts`), and when that one leaves another carries on from the room it held. This is `joinRoom` from `@stefan.inc/game-networking` (`~/code/game-networking`); a networking fix that is not about this game is made there and released, never patched in here.
- `apps/ui/src/lib/rooms.ts` is all of the networking: `rooms` (create, join, act, watch, leave, and the lobby's directory, which is what each room's host publishes about it) and `souls` (who is about: everyone with a profile meets in one room whose host keeps the list). The hosting browser takes a player out of a lobby once their browser has been gone thirty seconds.
- Players are trusted. Every browser holds the whole room, the secret word included; `GameScreen.svelte` shows each role what it may see.
- A browser keeps the room it last sat in in localStorage (`room`), with its version, and offers it back when it returns, so a room everyone left at once comes back at the newest state anyone held.
- `apps/server` is a Cloudflare Worker: `/signal` introduces the browsers of a room, `/api/rpc` (oRPC, `packages/shared/src/rpc.ts`) keeps who the players are in D1, `/api/games` (`PUT /api/games/:id` via `handleGameReport`, `GET /api/games`) keeps finished games reported idempotently by every browser through `createGameReporter` and its `localStorage` outbox under each game's shared `gameId`, and everything else is the built UI. Its tables are `apps/server/migrations`; Drizzle's definitions are `packages/shared/src/db/schema.ts`.
- Vite serves the UI in dev and passes same-origin `/api/*` and `/signal` to the Worker under `wrangler dev`.
- Production is https://phantom-ink.stf.lol. CI's `deploy` job deploys it on every push to master, after the checks pass; `bun run deploy` does the same from a Mac with env-manager prod's Cloudflare credentials in the environment (`env-manager run --env prod -- bun run deploy`). `bun run secrets:github` sets the repository secrets CI uses.
- Shared environment parsing lives in `packages/shared/src/env.ts`.

# Environment

- Environment files are managed by `env-manager`.
- Keep `.env` tracked with harmless/default values and `.env.local` ignored for local values.

# Checks and tests

- `bun run lint`, `bun run typecheck`, and `bun run test` each finish in about a second. The pre-commit hook (`lefthook.yml`) runs them in parallel: lint and format fixes on the staged files, then the type check and the whole test suite. CI runs `lint:ci`, `typecheck`, `test`, and `build` again, one parallel job each. `.github/CI.md` has the details.
- Read the `tests` skill before adding, changing, or fixing a test. Tests are `*.test.ts` files beside the code they cover and run in-process under `bun test`, with no browser, server, or network. Game rules live in `packages/shared`, which imports no framework, so a test can call them directly.
- A new check is a package script first. Add it to the hook only if it finishes in seconds, and to CI as its own entry in the `task` matrix.

# Code Style

- Treat required data as required. Do not add fallback branches, placeholder states, or defensive existence checks for fields that are guaranteed by types, route invariants, or the surrounding flow. Fix the broken invariant at its source instead of adding UI or code paths for impossible states.

# Frontend

- Tailwind CSS v4 is wired through `@tailwindcss/vite`.
- Global styles are imported from `apps/ui/src/routes/layout.css`.
- Theme values live in `apps/ui/src/routes/theme.css` and are selected with `html[data-theme]`.
- TanStack Query is configured in `apps/ui/src/routes/+layout.svelte`.
- Prefer Svelte component CSS for styling. Use Tailwind only for small inline layout and spacing utilities when that is simpler than adding a class.
- Nest css class definitions in logical blocks where appropriate (one level is fine, don't over do it). Example for a custom `.table {} .table-row {} .table-cell {}` prefer defining them as `.table { .table-row {} .table-cell {} }`
- never add pure accessibility clutter, no aria attributes

# Local Dev Hosts

- UI: phantom-ink.localhost -> 6080

# Game QA

- `/debug/game` runs a local session of the same `@stefan.inc/boardgame-engine` stack that resolves online moves in `packages/shared/src/game.ts`. Use it for quick single-browser runs, switching the active player from the debug header and driving votes through every phase.
- Before changing game UI, trace every affected state for the active spirit, active mediums, opposing team, and spectators/TV. Preserve the intended information boundaries for each viewer instead of assuming one role's visible data applies to the others.
