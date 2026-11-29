import {
	completedGame,
	createInitialOnlineRoomState,
	nextOnlineRoomState,
	peerIdForUser,
	playerIdForUser,
	roomDirectoryInfo,
	ROOM_CODE_LENGTH,
	selectRoomViewState,
	userIdFromPeerId,
	type GameHistoryEntry,
	type OnlineRoomAction,
	type OnlineRoomState,
	type RoomDirectoryInfo,
	type RoomDirectoryListing,
	type RoomMsg,
	type RoomViewState,
	type SoulsMsg,
	type SoulsState,
	type User,
} from '@repo/shared/onlineGame';
import {
	createGameId,
	createGameReporter,
	createRoomCode,
	createWebRtcTransport,
	joinRoom,
	peerId,
	type GameReporter,
	type RoomSession,
	type Transport,
} from '@stefan.inc/game-networking';
import { parseRoomCode } from './roomCodes';
import { LS } from './storage';

/*
 * A room has no server. Every browser in it holds the whole room, one of them hosts it and applies everyone's
 * actions with the shared reducer, and when that one leaves another carries on from the room it held. `/signal` only
 * introduces the browsers to one another.
 */

// How long a player may be gone from a lobby before the room goes on without them.
const LOBBY_ABSENCE_MS = 30_000;
const ANSWER_TIMEOUT_MS = 10_000;
const ARRIVAL_TIMEOUT_MS = 20_000;
// Where everyone who is about meets, in a room or not, so the lobby can show who is nearby.
const SOULS_ROOM = 'souls';

let transport: Transport | undefined;
let gameReporter: GameReporter<GameHistoryEntry> | undefined;

function network(): Transport {
	transport ??= createWebRtcTransport({ signalUrl: new URL('/signal', location.href).href });
	return transport;
}

function reporter(): GameReporter<GameHistoryEntry> {
	gameReporter ??= createGameReporter<GameHistoryEntry>({
		url: '/api/games',
		storage: LS.storage(),
		storageKey: 'gameReports',
	});
	return gameReporter;
}

// Flush any finished games left over from a previous session as soon as the app opens.
if (typeof window !== 'undefined') reporter();

function joinAction(user: User): OnlineRoomAction {
	return {
		type: 'join',
		actorId: playerIdForUser(user.id),
		userId: user.id,
		name: user.name,
		color: user.color,
		icon: user.icon,
	};
}

interface RoomWatcher {
	onRoom: (room: RoomViewState) => void;
	onError: (error: Error) => void;
}

class RoomLink {
	private readonly session: RoomSession<RoomMsg, null, OnlineRoomState>;
	private readonly watchers = new Set<RoomWatcher>();
	private readonly answers = new Map<string, { resolve: () => void; reject: (error: Error) => void }>();
	// When each lobby member this browser hosts for was first found gone.
	private readonly absentSince = new Map<string, number>();
	private readonly absenceTimer: ReturnType<typeof setInterval>;
	private failure: Error | null = null;

	constructor(
		readonly code: string,
		private readonly userId: User['id'],
		name: string,
		fresh: boolean,
	) {
		const kept = LS.get('room');
		const resume = !fresh && kept?.code === code ? { state: kept.state, version: kept.version } : null;
		this.session = joinRoom<RoomMsg, null, OnlineRoomState>({
			selfId: peerId(peerIdForUser(userId)),
			name,
			transport: network(),
			room: code,
			parseMsg,
			parsePresence: () => null,
			parseState,
			report: reporter().observe(state => completedGame(code, state)),
			...(resume ? { resume } : {}),
		});
		this.session.on('state', () => this.show());
		this.session.on('status', status => {
			// An action that was on its way when the link went will not be answered over it.
			if (status !== 'connected') this.failAnswers(new Error('Reconnecting to the room. Try again.'));
			this.show();
		});
		this.session.on('role', () => {
			// Whoever was asked did not answer before the room changed hands; the action can be sent again.
			this.failAnswers(new Error('The room changed hands. Try again.'));
			this.show();
		});
		this.session.on('peers', () => this.pruneLobby());
		this.session.on('message', (msg, from) => this.receive(msg, from));
		this.session.on('error', error => {
			if (!error.fatal) return;
			this.failure = new Error(
				error.code === 'replaced' ? 'This room is open in another tab of yours.' : error.message,
			);
			this.failAnswers(this.failure);
			for (const watcher of this.watchers) watcher.onError(this.failure);
		});
		this.absenceTimer = setInterval(() => this.pruneLobby(), 5_000);
	}

	get hosting(): boolean {
		return this.session.role === 'host' && this.session.status === 'connected';
	}

	get state(): OnlineRoomState | undefined {
		return this.session.state;
	}

	view(): RoomViewState {
		const live = this.session.status === 'connected' && this.state !== undefined;
		return selectRoomViewState(this.state ?? null, this.userId, live ? 'connected' : 'connecting');
	}

	/** Resolves once this browser hosts the room or holds it from whoever does. */
	async arrive(): Promise<'host' | 'peer'> {
		for (let waited = 0; waited < ARRIVAL_TIMEOUT_MS; waited += 50) {
			if (this.failure) throw this.failure;
			if (this.hosting) return 'host';
			if (this.session.status === 'connected' && this.state) return 'peer';
			await new Promise(resolve => setTimeout(resolve, 50));
		}
		throw new Error('Could not reach the room.');
	}

	/** Asks the room for `action` and answers with the room that follows it. */
	async act(action: OnlineRoomAction): Promise<RoomViewState> {
		if (this.failure) throw this.failure;
		if (this.hosting) {
			this.apply(action, this.userId);
			return this.view();
		}

		const id = crypto.randomUUID();
		const answered = new Promise<void>((resolve, reject) => {
			this.answers.set(id, { resolve, reject });
			setTimeout(() => {
				if (this.answers.delete(id)) reject(new Error('The room did not answer. Try again.'));
			}, ANSWER_TIMEOUT_MS);
		});
		if (!this.session.send({ t: 'action', id, action })) {
			this.answers.delete(id);
			throw new Error('Reconnecting to the room.');
		}
		// The room an action leaves is sent ahead of its answer, so it is the one held by now.
		await answered;
		return this.view();
	}

	watch(watcher: RoomWatcher): () => void {
		this.watchers.add(watcher);
		if (this.failure) watcher.onError(this.failure);
		else if (this.state) watcher.onRoom(this.view());
		return () => void this.watchers.delete(watcher);
	}

	get watched(): boolean {
		return this.watchers.size > 0;
	}

	close() {
		clearInterval(this.absenceTimer);
		this.failAnswers(new Error('You left the room.'));
		this.session.close();
	}

	// Only the browser that hosts the room changes it.
	private apply(action: OnlineRoomAction, sender: User['id']) {
		if (action.actorId !== playerIdForUser(sender)) throw new Error('Wrong actor');
		if (action.type === 'join' && action.userId !== sender) throw new Error('Wrong actor');
		const state = this.state ?? createInitialOnlineRoomState();
		const next = nextOnlineRoomState(state, action, { createGameId: () => createGameId(this.code) });
		if (next === state && this.state) return;
		this.session.setState(next);
		this.show();
	}

	private receive(msg: RoomMsg, from: string) {
		if (msg.t === 'done') {
			const answer = this.answers.get(msg.id);
			this.answers.delete(msg.id);
			if (msg.error) answer?.reject(new Error(msg.error));
			else answer?.resolve();
			return;
		}
		if (!this.hosting) return;

		const sender = userIdFromPeerId(from);
		let error: string | undefined;
		try {
			if (sender === null) throw new Error('Wrong actor');
			this.apply(msg.action, sender);
		} catch (caught) {
			error = caught instanceof Error ? caught.message : 'The action was refused.';
		}
		this.session.send({ t: 'done', id: msg.id, ...(error ? { error } : {}) }, peerId(from));
	}

	private show() {
		// A room this browser was turned away from has nothing more to show, and its last word stays on screen.
		if (this.failure) return;
		const state = this.state;
		if (state) {
			if (state.members.some(member => member.userId === this.userId)) {
				LS.set({ room: { code: this.code, state, version: this.session.version } });
			}
			if (this.hosting) {
				const info: RoomDirectoryInfo = roomDirectoryInfo(state);
				this.session.publish(state.members.length > 0 ? info : null);
			}
		}
		const view = this.view();
		for (const watcher of this.watchers) watcher.onRoom(view);
	}

	/** A lobby does not wait on someone who closed the page: the host takes them out once they have been gone a while. */
	private pruneLobby() {
		const state = this.state;
		if (!this.hosting || !state || state.phase !== 'lobby') return this.absentSince.clear();

		const here = new Set(this.session.peers.filter(peer => peer.connected).map(peer => peer.id as string));
		const now = Date.now();
		for (const member of state.members) {
			if (here.has(peerIdForUser(member.userId))) {
				this.absentSince.delete(member.id);
				continue;
			}
			const since = this.absentSince.get(member.id) ?? now;
			this.absentSince.set(member.id, since);
			if (now - since < LOBBY_ABSENCE_MS) continue;
			this.absentSince.delete(member.id);
			this.apply({ type: 'leave', actorId: member.id }, member.userId);
		}
	}

	private failAnswers(error: Error) {
		for (const [id, answer] of this.answers) {
			this.answers.delete(id);
			answer.reject(error);
		}
	}
}

function parseMsg(raw: unknown): RoomMsg {
	const msg = raw as Partial<RoomMsg & { action: Partial<OnlineRoomAction> }> | null;
	if (typeof msg?.id !== 'string') throw new TypeError('not a room message');
	if (msg.t === 'done')
		return { t: 'done', id: msg.id, ...(typeof msg.error === 'string' ? { error: msg.error } : {}) };
	if (msg.t === 'action' && typeof msg.action?.type === 'string' && typeof msg.action.actorId === 'string') {
		return { t: 'action', id: msg.id, action: msg.action as OnlineRoomAction };
	}
	throw new TypeError('not a room message');
}

function parseState(raw: unknown): OnlineRoomState {
	const state = raw as Partial<OnlineRoomState> | null;
	if (!state || !Array.isArray(state.members) || typeof state.phase !== 'string') throw new TypeError('not a room');
	return state as OnlineRoomState;
}

const links = new Map<string, RoomLink>();

function linkTo(code: string, user: User, fresh = false): RoomLink {
	let link = links.get(code);
	if (!link) {
		link = new RoomLink(code, user.id, user.name, fresh);
		links.set(code, link);
	}
	return link;
}

function drop(link: RoomLink) {
	link.close();
	if (links.get(link.code) === link) links.delete(link.code);
}

export const rooms = {
	/** Opens a room under a code nobody is using and sits `user` down in it. */
	async create(user: User): Promise<{ code: string; room: RoomViewState }> {
		// Nothing reserves a code, so one that turns out to be someone's room is given up for another.
		for (let attempt = 0; attempt < 5; attempt += 1) {
			const link = linkTo(createRoomCode(ROOM_CODE_LENGTH), user, true);
			if ((await link.arrive()) === 'host' && !link.state) {
				return { code: link.code, room: await link.act(joinAction(user)) };
			}
			drop(link);
		}
		throw new Error('Unable to create room code');
	},

	/** Sits `user` down in the room `code`, opening it if nobody is in it. */
	async join(code: string, user: User): Promise<{ room: RoomViewState }> {
		const kept = LS.get('room');
		// A player sits in one room at a time.
		if (kept && kept.code !== code) void rooms.leave(kept.code, user).catch(() => {});
		const link = linkTo(code, user);
		await link.arrive();
		return { room: await link.act(joinAction(user)) };
	},

	async action(code: string, user: User, action: OnlineRoomAction): Promise<{ room: RoomViewState }> {
		return { room: await linkTo(code, user).act(action) };
	},

	/** Follows the room, and leaves it connected for as long as it is watched. */
	watch(code: string, user: User, watcher: RoomWatcher): () => void {
		const link = linkTo(code, user);
		const stop = link.watch(watcher);
		return () => {
			stop();
			if (!link.watched) drop(link);
		};
	},

	/** Takes `user` out of the room, when anyone is still in it to tell, and forgets it. */
	async leave(code: string, user: User): Promise<void> {
		if (LS.get('room')?.code === code) LS.set({ room: null });
		const link = linkTo(code, user);
		try {
			await link.arrive();
			await link.act({ type: 'leave', actorId: playerIdForUser(user.id) });
			// The browser that hosts gives the room without it time to reach the others before it goes.
			if (link.hosting) await new Promise(resolve => setTimeout(resolve, 300));
		} finally {
			if (LS.get('room')?.code === code) LS.set({ room: null });
			drop(link);
		}
	},

	/** Calls `onRooms` with every room that has players, now and whenever that changes. */
	directory(onRooms: (rooms: RoomDirectoryListing[]) => void): () => void {
		return network().watchRooms(listed => {
			onRooms(
				listed
					.flatMap(({ room, info }) => {
						const code = parseRoomCode(room);
						const { playerCount, players, phase } = (info ?? {}) as Partial<RoomDirectoryInfo>;
						if (!code || typeof playerCount !== 'number' || !Array.isArray(players)) return [];
						if (phase !== 'lobby' && phase !== 'playing') return [];
						return [{ code, playerCount, players, phase }];
					})
					.sort((a, b) => a.code.localeCompare(b.code)),
			);
		});
	},
};

/*
 * Who is about. Everyone with a profile meets in one room, whose host keeps the list: a soul is on it from saying it
 * is here until its browser goes away.
 */
let soulsSession: RoomSession<SoulsMsg, null, SoulsState> | null = null;
let soul: User | null = null;
const soulWatchers = new Set<(souls: User[]) => void>();

function showSouls() {
	const everyone = soulsSession?.state?.souls ?? [];
	const others = everyone
		.filter(other => other.id !== soul?.id)
		.sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
	for (const watcher of soulWatchers) watcher(others);
}

function keepSouls(change: (souls: User[]) => User[]) {
	const session = soulsSession;
	if (!session || session.role !== 'host' || session.status !== 'connected') return;
	const here = new Set(session.peers.filter(peer => peer.connected).map(peer => peer.id as string));
	const souls = change(session.state?.souls ?? []).filter(other => here.has(peerIdForUser(other.id)));
	if (JSON.stringify(souls) !== JSON.stringify(session.state?.souls)) session.setState({ souls });
	showSouls();
}

function announceSoul() {
	const session = soulsSession;
	const self = soul;
	if (!session || !self || session.status !== 'connected') return;
	if (session.role === 'host') keepSouls(souls => [...souls.filter(other => other.id !== self.id), self]);
	else session.send({ t: 'here', user: self });
}

export const souls = {
	/** Says `user` is about, under the profile it has now. */
	enter(user: User) {
		const changed = soul?.id !== user.id;
		soul = { id: user.id, name: user.name, color: user.color, icon: user.icon };
		if (soulsSession && !changed) return announceSoul();

		soulsSession?.close();
		const session = joinRoom<SoulsMsg, null, SoulsState>({
			selfId: peerId(peerIdForUser(user.id)),
			name: user.name,
			transport: network(),
			room: SOULS_ROOM,
			parseMsg: raw => {
				const msg = raw as Partial<SoulsMsg> | null;
				if (msg?.t !== 'here' || typeof msg.user?.id !== 'number' || typeof msg.user.name !== 'string') {
					throw new TypeError('not a soul');
				}
				return { t: 'here', user: msg.user };
			},
			parsePresence: () => null,
			parseState: raw => {
				if (!Array.isArray((raw as Partial<SoulsState> | null)?.souls)) throw new TypeError('not the souls');
				return raw as SoulsState;
			},
		});
		soulsSession = session;
		session.on('state', showSouls);
		// Another tab of this soul's holds its place among the souls now, which needs no telling.
		session.on('error', () => {});
		session.on('status', announceSoul);
		session.on('role', announceSoul);
		session.on('peers', () => keepSouls(all => all));
		session.on('message', (msg, from) => {
			// A soul speaks only for itself.
			if (userIdFromPeerId(from) !== msg.user.id) return;
			keepSouls(all => [...all.filter(other => other.id !== msg.user.id), msg.user]);
		});
	},

	leave() {
		soulsSession?.close();
		soulsSession = null;
		soul = null;
		showSouls();
	},

	/** Calls `onSouls` with everyone else who is about, now and whenever that changes. */
	watch(onSouls: (souls: User[]) => void): () => void {
		soulWatchers.add(onSouls);
		showSouls();
		return () => void soulWatchers.delete(onSouls);
	},
};
