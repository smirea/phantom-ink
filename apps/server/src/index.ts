import { implement } from '@orpc/server';
import { RPCHandler } from '@orpc/server/fetch';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { handleSignal, SignalHub, type SignalEnv } from '@stefan.inc/game-networking/worker';
import { sanitizePlayerColor, sanitizePlayerIcon, sanitizePlayerName, type User } from '@repo/shared/onlineGame';
import { appContract } from '@repo/shared/rpc';
import { publicUserColumns, usersTable } from '@repo/shared/db/schema';

export { SignalHub };

type Env = SignalEnv & { DB: D1Database; ASSETS?: Fetcher };
type Db = ReturnType<typeof drizzle>;

const os = implement(appContract).$context<{ db: Db }>();

const router = os.router({
	status: os.status.handler(() => ({ ok: true, now: new Date().toISOString() })),
	users: {
		save: os.users.save.handler(async ({ input, context }) => ({
			user: await saveUser(context.db, numberParam(input.userId), input.name, input.color, input.icon),
		})),
		get: os.users.get.handler(async ({ input, context }) => ({
			user: await getUser(context.db, numberParam(input.userId)),
		})),
	},
});

const rpcHandler = new RPCHandler(router);

/**
 * The whole deployed app. A room lives in its players' browsers, which `/signal` only introduces to one another: it
 * runs open, since knowing a room's code is what lets a player in. `/api/rpc` keeps who the players are, and
 * everything else is the built UI.
 */
export default {
	async fetch(request, env): Promise<Response> {
		const { pathname } = new URL(request.url);
		if (pathname === '/signal') return handleSignal(request, env, { open: true });

		const rpc = await rpcHandler.handle(request, { prefix: '/api/rpc', context: { db: drizzle(env.DB) } });
		if (rpc.matched) return rpc.response;
		if (pathname === '/api' || pathname.startsWith('/api/')) {
			return Response.json({ ok: false, error: 'Not found' }, { status: 404 });
		}
		return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
	},
} satisfies ExportedHandler<Env>;

function numberParam(value: unknown): User['id'] | null {
	const number = typeof value === 'number' ? value : Number(value);
	return Number.isInteger(number) && number > 0 ? number : null;
}

async function getUser(db: Db, userId: User['id'] | null): Promise<User | null> {
	if (!userId) return null;
	return (await db.select(publicUserColumns).from(usersTable).where(eq(usersTable.id, userId)).get()) ?? null;
}

async function saveUser(
	db: Db,
	userId: User['id'] | null,
	rawName: string | null | undefined,
	rawColor?: string | null,
	rawIcon?: string | null,
): Promise<User> {
	const name = sanitizePlayerName(rawName ?? '') ?? 'Soul';
	const color = sanitizePlayerColor(rawColor);
	const icon = sanitizePlayerIcon(rawIcon);
	const existing = await getUser(db, userId);
	const timestamp = new Date().toISOString();

	if (existing) {
		if (existing.name !== name || existing.color !== color || existing.icon !== icon) {
			await db
				.update(usersTable)
				.set({ name, color, icon, updatedAt: timestamp })
				.where(eq(usersTable.id, existing.id));
		}
		return { id: existing.id, name, color, icon };
	}

	return db
		.insert(usersTable)
		.values({ name, color, icon, createdAt: timestamp, updatedAt: timestamp })
		.returning(publicUserColumns)
		.get();
}
