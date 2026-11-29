import { countBy, difference, intersection, uniq, uniqBy } from 'es-toolkit';
import {
	applyPhantomInkGameAction,
	canAnswerSpirit,
	createInitialGameState,
	seededNumber,
	type GameEvent,
	type PhantomInkGameAction,
	type PhantomInkGameState,
} from './game';
import {
	DEFAULT_PLAYER_COLOR,
	DEFAULT_PLAYER_ICON,
	PLAYER_COLOR_PRESETS,
	PLAYER_ICON_PRESETS,
	type PlayerColorId,
	type PlayerIconId,
} from './playerProfile';
import type { User } from './db/schema';
import type { Team } from './types';

export type * from './db/schema';
export {
	DEFAULT_PLAYER_COLOR,
	DEFAULT_PLAYER_ICON,
	PLAYER_COLOR_PRESETS,
	PLAYER_ICON_PRESETS,
	type PlayerColorId,
	type PlayerIconId,
} from './playerProfile';

export const ROOM_CODE_LENGTH = 4;
export const MIN_PLAYER_NAME_LENGTH = 2;
export const MAX_PLAYER_NAME_LENGTH = 12;
export const MIN_SEATED_PLAYER_COUNT = 4;
export const MAX_SEATED_PLAYER_COUNT = 12;

export type PlayerId = string;
export type RoomPhase = 'lobby' | 'playing';
export type PlayerRole = 'spirit' | 'medium' | 'spectator';
export type WordMode = 'standard' | 'custom';

export interface RoomVote {
	playerId: PlayerId;
	action: RoomVoteActionName;
}

export type RoomVoteActionName = 'ready' | 'new-game' | `word-mode:${WordMode}`;

export interface RoomVoteSummary {
	ns: RoomVoteNamespace;
	action: RoomVoteActionName;
	label: string;
	currentVotes: number;
	requiredVotes: number;
	voterIds: PlayerId[];
	missingPlayerIds: PlayerId[];
	eligiblePlayerIds: PlayerId[];
	consensus: boolean;
}

export type RoomVoteNamespace = 'ready' | 'new-game' | 'word-mode';

export type RoomVoteAction =
	| { type: 'ready' }
	| { type: 'new-game' }
	| {
			type: 'word-mode';
			mode: WordMode;
	  };

export interface RoomMember {
	id: PlayerId;
	userId: User['id'];
	name: User['name'];
	color: User['color'];
	icon: User['icon'];
	team: Team;
	role: PlayerRole;
}

export interface RoomMemberView extends RoomMember {
	isReady: boolean;
}

export interface OnlineRoomState {
	v: number;
	phase: RoomPhase;
	wordMode: WordMode;
	gameId: string | null;
	endedAt: string | null;
	gameState: PhantomInkGameState | null;
	spiritHistory: Array<User['id']>;
	members: RoomMember[];
	readyPlayerIds: PlayerId[];
	votes: RoomVote[];
}

export interface OnlineRoomEnv {
	createGameId?: () => string;
	now?: () => string;
}

export interface GameHistoryPlayer {
	id: User['id'];
	name: string;
}

export interface GameHistoryTeam {
	spirit: GameHistoryPlayer;
	mediums: GameHistoryPlayer[];
	turns: number;
}

export interface GameHistoryEntry {
	roomCode: string;
	status: 'win' | 'lose';
	winningTeam: Team | null;
	word: string;
	wordMode: WordMode;
	endedAt: string;
	teams: Record<Team, GameHistoryTeam>;
}

export type OnlineRoomAction =
	| {
			type: 'join';
			actorId: PlayerId;
			userId: User['id'];
			name: User['name'];
			color?: User['color'] | null;
			icon?: User['icon'] | null;
	  }
	| { type: 'leave'; actorId: PlayerId }
	| { type: 'set-name'; actorId: PlayerId; name: string }
	| { type: 'set-seat'; actorId: PlayerId; team: Team; role: PlayerRole }
	| { type: 'set-ready'; actorId: PlayerId; ready: boolean }
	| { type: 'vote'; actorId: PlayerId; vote: RoomVoteAction }
	| { type: 'game-action'; actorId: PlayerId; action: PhantomInkGameAction }
	| { type: 'load-state'; actorId: PlayerId; state: PhantomInkGameState };

export interface RoomViewState {
	status: 'idle' | 'connecting' | 'connected';
	selfId: string | null;
	selfPlayerId: PlayerId | null;
	snapshotVersion: number;
	phase: RoomPhase;
	wordMode: WordMode;
	members: RoomMemberView[];
	votes: RoomVoteSummary[];
	gameState: PhantomInkGameState | null;
	canStart: boolean;
	startProblem: string | null;
}

/** What a room's host tells the room directory about it. */
export interface RoomDirectoryInfo {
	playerCount: number;
	players: RoomDirectoryPlayer[];
	phase: RoomPhase;
}

export interface RoomDirectoryListing extends RoomDirectoryInfo {
	code: string;
}

/**
 * What crosses a room besides its state, which every browser mirrors from the one that hosts it. A player sends
 * the host an `action` and is answered with `done`, after the room that action left.
 */
export type RoomMsg = { t: 'action'; id: string; action: OnlineRoomAction } | { t: 'done'; id: string; error?: string };

/** The souls who are about, in a room or not. Whichever browser hosts their meeting place keeps the list. */
export interface SoulsState {
	souls: User[];
}

export type SoulsMsg = { t: 'here'; user: User };

export interface RoomDirectoryPlayer {
	id: PlayerId;
	name: User['name'];
	color: User['color'];
	icon: User['icon'];
}

export function playerIdForUser(userId: User['id']): PlayerId {
	return `player:${userId}`;
}

/** A user's id on the network, which takes no colon. */
export function peerIdForUser(userId: User['id']): string {
	return `u${userId}`;
}

export function userIdFromPeerId(peerId: string): User['id'] | null {
	const match = /^u(\d+)$/.exec(peerId);
	return match ? Number(match[1]) : null;
}

/**
 * The room after `action`, or the same room when the action changes nothing. `state` is never changed. The browser
 * that hosts a room applies every player's actions with this.
 */
export function nextOnlineRoomState(
	state: OnlineRoomState,
	action: OnlineRoomAction,
	env?: OnlineRoomEnv,
): OnlineRoomState {
	const next = structuredClone(state);
	if (!applyOnlineRoomAction(next, action, env)) return state;
	next.v = state.v + 1;
	return next;
}

export function createInitialOnlineRoomState(): OnlineRoomState {
	return {
		v: 0,
		phase: 'lobby',
		wordMode: 'standard',
		gameId: null,
		endedAt: null,
		gameState: null,
		spiritHistory: [],
		members: [],
		readyPlayerIds: [],
		votes: [],
	};
}

export function sanitizePlayerName(value: string): string | null {
	const trimmed = value.trim().replace(/\s+/g, ' ');
	if (trimmed.length < MIN_PLAYER_NAME_LENGTH) return null;
	return trimmed.slice(0, MAX_PLAYER_NAME_LENGTH);
}

export function isValidPlayerName(value: string): boolean {
	const trimmed = value.trim().replace(/\s+/g, ' ');
	return trimmed.length >= MIN_PLAYER_NAME_LENGTH && trimmed.length <= MAX_PLAYER_NAME_LENGTH;
}

export function sanitizePlayerColor(value: string | null | undefined): PlayerColorId {
	const color = PLAYER_COLOR_PRESETS.find(preset => preset.id === value);
	return color?.id ?? DEFAULT_PLAYER_COLOR;
}

export function sanitizePlayerIcon(value: string | null | undefined): PlayerIconId {
	const icon = PLAYER_ICON_PRESETS.find(preset => preset.id === value);
	return icon?.id ?? DEFAULT_PLAYER_ICON;
}

export function sanitizeWordMode(value: string | null | undefined): WordMode {
	return value === 'custom' ? 'custom' : 'standard';
}

export function buildRoomMembers(
	members: readonly RoomMember[],
	readyPlayerIds: readonly PlayerId[] = [],
): RoomMemberView[] {
	const ready = new Set(uniquePlayerIds(readyPlayerIds, members));
	const usedNames = new Set<string>();

	return [...members]
		.sort((a, b) => a.userId - b.userId)
		.map((member, index) => {
			const baseName = sanitizePlayerName(member.name) ?? `Soul ${String(index + 1).padStart(2, '0')}`;
			const name = disambiguatePlayerName(baseName, usedNames);
			usedNames.add(nameKey(name));
			return {
				...member,
				name,
				color: sanitizePlayerColor(member.color),
				icon: sanitizePlayerIcon(member.icon),
				isReady: ready.has(member.id),
			};
		});
}

export function roomDirectoryInfo(state: OnlineRoomState): RoomDirectoryInfo {
	const players = buildRoomMembers(state.members, state.readyPlayerIds)
		.filter(member => member.role !== 'spectator')
		.map(member => ({
			id: member.id,
			name: member.name,
			color: member.color,
			icon: member.icon,
		}));

	return { playerCount: players.length, players, phase: state.phase };
}

export function selectRoomViewState(
	state: OnlineRoomState | null,
	selfUserId: User['id'] | null,
	status: RoomViewState['status'] = state ? 'connected' : 'idle',
): RoomViewState {
	const selfPlayerId = selfUserId === null ? null : playerIdForUser(selfUserId);
	const votes = state ? selectRoomVoteSummaries(state) : [];
	const readyVote = votes.find(vote => vote.action === 'ready');
	const members = state ? buildRoomMembers(state.members, readyVote?.voterIds ?? state.readyPlayerIds) : [];
	const startProblem = state ? getStartProblem(state) : 'Room is not loaded';

	return {
		status,
		selfId: selfUserId === null ? null : String(selfUserId),
		selfPlayerId,
		snapshotVersion: state?.v ?? 0,
		phase: state?.phase ?? 'lobby',
		wordMode: sanitizeWordMode(state?.wordMode),
		members,
		votes,
		gameState: state?.gameState ?? null,
		canStart: startProblem === null,
		startProblem,
	};
}

export function applyOnlineRoomAction(state: OnlineRoomState, action: OnlineRoomAction, env?: OnlineRoomEnv): boolean {
	normalizeOnlineRoomState(state);

	if (action.type === 'join') {
		if (action.actorId !== playerIdForUser(action.userId)) return false;

		const name = sanitizePlayerName(action.name) ?? `Soul ${action.userId}`;
		const color = sanitizePlayerColor(action.color);
		const icon = sanitizePlayerIcon(action.icon);
		const existing = state.members.find(member => member.userId === action.userId);
		if (existing) {
			if (existing.name === name && existing.color === color && existing.icon === icon) return false;
			existing.name = name;
			existing.color = color;
			existing.icon = icon;
			clearReady(state);
			return true;
		}

		state.members.push({
			id: action.actorId,
			userId: action.userId,
			name,
			color,
			icon,
			...(state.phase === 'lobby'
				? defaultSeatFor(state.members)
				: { team: leastPopulatedTeam(state.members), role: 'spectator' as const }),
		});
		clearReady(state);
		finalizeVotes(state, env);
		return true;
	}

	const actor = state.members.find(member => member.id === action.actorId);
	if (!actor) return false;

	switch (action.type) {
		case 'leave':
			// A game under way keeps its players: it cannot go on without one of them, and they sit back down when they
			// return. They leave for good from the lobby or once the game is over.
			if (state.phase === 'playing' && actor.role !== 'spectator' && !isGameOver(state)) return false;
			state.members = state.members.filter(member => member.id !== action.actorId);
			state.readyPlayerIds = state.readyPlayerIds.filter(id => id !== action.actorId);
			state.votes = pruneVotes(state);
			clearReady(state);
			finalizeVotes(state, env);
			return true;
		case 'set-name': {
			const name = sanitizePlayerName(action.name);
			if (!name || actor.name === name) return false;

			actor.name = name;
			clearReady(state);
			return true;
		}
		case 'set-seat':
			if (state.phase !== 'lobby') return false;
			if (!isTeam(action.team) || !isPlayerRole(action.role)) return false;
			if (actor.team === action.team && actor.role === action.role) return false;

			actor.team = action.team;
			actor.role = action.role;
			if (actor.role === 'spectator') {
				state.votes = state.votes.filter(vote => vote.playerId !== actor.id);
			}
			clearReady(state);
			finalizeVotes(state, env);
			return true;
		case 'set-ready': {
			const hasReadyVote = state.votes.some(vote => vote.playerId === action.actorId && vote.action === 'ready');
			if (hasReadyVote === action.ready) return false;
			return applyVote(state, actor, 'ready', env);
		}
		case 'vote': {
			const voteAction = roomVoteActionName(action.vote);
			if (!voteAction) return false;
			return applyVote(state, actor, voteAction, env);
		}
		case 'game-action': {
			if (state.phase !== 'playing' || !state.gameState) return false;
			if (!canApplyGameAction(state.gameState, actor, action.action)) return false;

			const wasOver = isGameOver(state);
			const changed = applyPhantomInkGameAction(state.gameState, action.action);
			if (changed && !wasOver && isGameOver(state)) {
				state.endedAt = env?.now?.() ?? new Date().toISOString();
			}
			return changed;
		}
		case 'load-state':
			state.phase = 'playing';
			state.gameId = null;
			state.endedAt = null;
			state.gameState = structuredClone(action.state);
			state.readyPlayerIds = [];
			state.votes = [];
			return true;
	}
}

function canApplyGameAction(state: PhantomInkGameState, actor: RoomMember, event: GameEvent): boolean {
	if (actor.role === 'spectator') return false;
	if (event.type === 'vote') return event.userId === actor.userId;
	if (event.type === 'answer') return canAnswerSpirit(state.context, actor.userId);
	return false;
}

export function reduceOnlineRoomActions(actions: readonly OnlineRoomAction[], env?: OnlineRoomEnv): OnlineRoomState {
	const state = createInitialOnlineRoomState();
	for (const action of actions) {
		if (applyOnlineRoomAction(state, action, env)) state.v += 1;
	}
	return state;
}

const ROOM_CODE = /^[A-Z]{4}$/;

/** The shared game id and history entry of a finished room, or null while its game is still going. */
export function completedGame(
	roomCode: string,
	state: OnlineRoomState,
): { id: string; entry: GameHistoryEntry } | null {
	const game = state.gameState;
	if (!state.gameId || !state.endedAt || !game || (game.state !== 'win' && game.state !== 'lose')) return null;

	const names = new Map(
		buildRoomMembers(state.members, state.readyPlayerIds).map(member => [member.userId, member.name]),
	);
	const player = (id: User['id']): GameHistoryPlayer => ({ id, name: names.get(id) ?? `Soul ${id}` });
	const teamSummary = (team: Team): GameHistoryTeam => {
		const data = game.context.teams[team];
		return {
			spirit: player(data.spirit),
			mediums: data.players.filter(id => id !== data.spirit).map(player),
			turns: data.board.length,
		};
	};

	return {
		id: state.gameId,
		entry: {
			roomCode,
			status: game.state,
			winningTeam: game.state === 'win' ? game.context.currentTeam : null,
			word: game.context.word,
			wordMode: sanitizeWordMode(state.wordMode),
			endedAt: state.endedAt,
			teams: { sun: teamSummary('sun'), moon: teamSummary('moon') },
		},
	};
}

function isHistoryPlayer(value: unknown): value is GameHistoryPlayer {
	const player = value as Partial<GameHistoryPlayer> | null;
	return (
		typeof player === 'object' && player !== null && typeof player.id === 'number' && typeof player.name === 'string'
	);
}

function isHistoryTeam(value: unknown): value is GameHistoryTeam {
	const team = value as Partial<GameHistoryTeam> | null;
	return (
		typeof team === 'object' &&
		team !== null &&
		isHistoryPlayer(team.spirit) &&
		Array.isArray(team.mediums) &&
		team.mediums.every(isHistoryPlayer) &&
		typeof team.turns === 'number'
	);
}

export function parseGameHistoryEntry(raw: unknown, id: string): GameHistoryEntry {
	const entry = raw as Partial<GameHistoryEntry> | null;
	if (
		typeof entry !== 'object' ||
		entry === null ||
		typeof entry.roomCode !== 'string' ||
		!ROOM_CODE.test(entry.roomCode) ||
		!id.startsWith(`${entry.roomCode}:`) ||
		(entry.status !== 'win' && entry.status !== 'lose') ||
		(entry.winningTeam !== null && !isTeam(entry.winningTeam)) ||
		typeof entry.word !== 'string' ||
		(entry.wordMode !== 'standard' && entry.wordMode !== 'custom') ||
		typeof entry.endedAt !== 'string' ||
		Number.isNaN(Date.parse(entry.endedAt)) ||
		typeof entry.teams !== 'object' ||
		entry.teams === null ||
		!isHistoryTeam(entry.teams.sun) ||
		!isHistoryTeam(entry.teams.moon)
	) {
		throw new Error('Invalid game');
	}
	return entry as GameHistoryEntry;
}

function getStartProblem(state: OnlineRoomState): string | null {
	if (state.phase !== 'lobby') return 'The room has already started';

	const seated = state.members.filter(member => member.role !== 'spectator');
	if (seated.length < MIN_SEATED_PLAYER_COUNT) return 'At least 4 souls needed';
	if (seated.length > MAX_SEATED_PLAYER_COUNT) return 'Too many seated souls';
	if (seated.filter(member => member.team === 'sun').length < 2) return 'Sun needs at least 2 souls';
	if (seated.filter(member => member.team === 'moon').length < 2) return 'Moon needs at least 2 souls';

	return null;
}

export function selectRoomVoteSummaries(state: OnlineRoomState): RoomVoteSummary[] {
	const normalizedState = normalizeOnlineRoomState(structuredClone(state));
	return [
		buildVoteSummary(normalizedState, 'ready', 'Ready'),
		buildVoteSummary(normalizedState, 'new-game', 'New game'),
		buildVoteSummary(normalizedState, 'word-mode:standard', 'Standard words'),
		buildVoteSummary(normalizedState, 'word-mode:custom', 'Custom words'),
	];
}

function normalizeOnlineRoomState(state: OnlineRoomState): OnlineRoomState {
	state.wordMode = sanitizeWordMode(state.wordMode);
	state.readyPlayerIds = uniquePlayerIds(state.readyPlayerIds ?? [], state.members);
	state.votes = pruneVotes(state);
	return state;
}

function applyVote(
	state: OnlineRoomState,
	actor: RoomMember,
	action: RoomVoteActionName,
	env?: OnlineRoomEnv,
): boolean {
	const behavior = getVoteBehavior(state, action);
	if (!behavior || !behavior.voterIds.includes(actor.id)) return false;

	const existingVote = state.votes.find(vote => vote.playerId === actor.id && vote.action === action);
	if (existingVote) {
		state.votes = state.votes.filter(vote => !(vote.playerId === actor.id && vote.action === action));
		return true;
	}

	if (behavior.type === 'choice') {
		state.votes = state.votes.filter(
			vote => !(vote.playerId === actor.id && vote.action.startsWith(`${behavior.ns}:`)),
		);
	}

	state.votes.push({ playerId: actor.id, action });
	finalizeVotes(state, env);
	return true;
}

function finalizeVotes(state: OnlineRoomState, env?: OnlineRoomEnv): void {
	state.votes = pruneVotes(state);
	const newGame = buildVoteSummary(state, 'new-game', 'New game');
	if (newGame.consensus) {
		state.phase = 'lobby';
		state.gameId = null;
		state.endedAt = null;
		state.gameState = null;
		state.readyPlayerIds = [];
		state.votes = [];
		return;
	}

	const wordMode = winningChoice(state, 'word-mode');
	if (wordMode) {
		const nextWordMode = sanitizeWordMode(wordMode.split(':')[1]);
		const changed = state.wordMode !== nextWordMode;
		state.wordMode = nextWordMode;
		state.votes = clearVoteNamespace(state.votes, 'word-mode');
		if (changed) clearReady(state);
	}

	const ready = buildVoteSummary(state, 'ready', 'Ready');
	if (ready.consensus && getStartProblem(state) === null) {
		state.phase = 'playing';
		state.gameId = env?.createGameId?.() ?? crypto.randomUUID();
		state.endedAt = null;
		state.gameState = createRoomGameState(state);
		state.spiritHistory.push(state.gameState.context.teams.sun.spirit, state.gameState.context.teams.moon.spirit);
		state.readyPlayerIds = [];
		state.votes = [];
	}
}

function createRoomGameState(state: OnlineRoomState): PhantomInkGameState {
	const seated = state.members.filter(member => member.role !== 'spectator');
	const playersByTeam = {
		sun: seated.filter(member => member.team === 'sun').map(member => member.userId),
		moon: seated.filter(member => member.team === 'moon').map(member => member.userId),
	};

	const seed = [state.v, state.wordMode, playersByTeam.sun.join(','), playersByTeam.moon.join(',')].join(':');
	return createInitialGameState({
		playersByTeam,
		spiritByTeam: {
			sun: nextSpirit(playersByTeam.sun, state.spiritHistory, `${seed}:sun`),
			moon: nextSpirit(playersByTeam.moon, state.spiritHistory, `${seed}:moon`),
		},
		seed,
	});
}

function nextSpirit(players: Array<User['id']>, history: Array<User['id']>, seed: string): User['id'] {
	const gamesByPlayer = countBy(history, userId => userId);
	const fewestGames = Math.min(...players.map(userId => gamesByPlayer[userId] ?? 0));
	const candidates = players.filter(userId => (gamesByPlayer[userId] ?? 0) === fewestGames);
	return candidates[seededNumber(seed) % candidates.length]!;
}

function clearReady(state: OnlineRoomState): void {
	state.readyPlayerIds = [];
	state.votes = clearVoteNamespace(state.votes ?? [], 'ready');
}

function defaultSeatFor(members: readonly RoomMember[]): Pick<RoomMember, 'team' | 'role'> {
	return { team: leastPopulatedTeam(members), role: 'medium' };
}

function leastPopulatedTeam(members: readonly RoomMember[]): Team {
	const seatedByTeam = countBy(
		members.filter(member => member.role !== 'spectator'),
		member => member.team,
	);
	return (seatedByTeam.sun ?? 0) <= (seatedByTeam.moon ?? 0) ? 'sun' : 'moon';
}

type VoteBehavior =
	| { ns: 'ready'; type: 'single'; voterIds: PlayerId[]; requiredVotes: number }
	| { ns: 'new-game'; type: 'single'; voterIds: PlayerId[]; requiredVotes: number }
	| { ns: 'word-mode'; type: 'choice'; voterIds: PlayerId[]; requiredVotes: number };

function getVoteBehavior(state: OnlineRoomState, action: RoomVoteActionName): VoteBehavior | null {
	const voterIds = state.members.filter(member => member.role !== 'spectator').map(member => member.id);
	if (voterIds.length === 0) return null;
	if (action === 'new-game') {
		return isGameOver(state) ? { ns: 'new-game', type: 'single', voterIds, requiredVotes: voterIds.length } : null;
	}
	if (state.phase !== 'lobby') return null;
	if (action === 'ready') return { ns: 'ready', type: 'single', voterIds, requiredVotes: voterIds.length };
	if (action.startsWith('word-mode:')) {
		return { ns: 'word-mode', type: 'choice', voterIds, requiredVotes: simpleMajority(voterIds.length) };
	}
	return null;
}

function buildVoteSummary(state: OnlineRoomState, action: RoomVoteActionName, label: string): RoomVoteSummary {
	const behavior = getVoteBehavior(state, action);
	const eligiblePlayerIds = behavior?.voterIds ?? [];
	const requiredVotes = behavior?.requiredVotes ?? eligiblePlayerIds.length;
	const voterIds = state.votes
		.filter(vote => vote.action === action && eligiblePlayerIds.includes(vote.playerId))
		.map(vote => vote.playerId);
	const uniqueVoterIds = uniq(voterIds);
	return {
		ns: voteNamespace(action),
		action,
		label,
		currentVotes: uniqueVoterIds.length,
		requiredVotes,
		voterIds: uniqueVoterIds,
		missingPlayerIds: difference(eligiblePlayerIds, uniqueVoterIds),
		eligiblePlayerIds,
		consensus: requiredVotes > 0 && uniqueVoterIds.length >= requiredVotes,
	};
}

function winningChoice(state: OnlineRoomState, ns: Extract<RoomVoteNamespace, 'word-mode'>): RoomVoteActionName | null {
	const behavior = getVoteBehavior(state, 'word-mode:standard');
	const eligiblePlayerIds = behavior?.voterIds ?? [];
	const requiredVotes = behavior?.requiredVotes ?? 0;
	if (!eligiblePlayerIds.length || requiredVotes === 0) return null;

	for (const action of [`${ns}:standard`, `${ns}:custom`] as RoomVoteActionName[]) {
		const votes = state.votes.filter(vote => vote.action === action && eligiblePlayerIds.includes(vote.playerId));
		if (uniq(votes.map(vote => vote.playerId)).length >= requiredVotes) return action;
	}

	return null;
}

function simpleMajority(total: number): number {
	return Math.floor(total / 2) + 1;
}

function pruneVotes(state: OnlineRoomState): RoomVote[] {
	const votes = Array.isArray(state.votes) ? state.votes : [];
	const validPlayers = new Set(state.members.map(member => member.id));
	return uniqBy(
		votes.filter(vote => validPlayers.has(vote.playerId) && isRoomVoteActionName(vote.action)),
		vote => `${vote.playerId}:${vote.action}`,
	);
}

function clearVoteNamespace(votes: readonly RoomVote[], ns: RoomVoteNamespace): RoomVote[] {
	return votes.filter(vote => voteNamespace(vote.action) !== ns);
}

function voteNamespace(action: RoomVoteActionName): RoomVoteNamespace {
	return action === 'ready' || action === 'new-game' ? action : 'word-mode';
}

function roomVoteActionName(vote: RoomVoteAction): RoomVoteActionName | null {
	if (vote.type === 'ready') return 'ready';
	if (vote.type === 'new-game') return 'new-game';
	if (vote.type === 'word-mode') return `word-mode:${sanitizeWordMode(vote.mode)}`;
	return null;
}

function isRoomVoteActionName(value: unknown): value is RoomVoteActionName {
	return value === 'ready' || value === 'new-game' || value === 'word-mode:standard' || value === 'word-mode:custom';
}

function isGameOver(state: OnlineRoomState): boolean {
	return state.phase === 'playing' && (state.gameState?.state === 'win' || state.gameState?.state === 'lose');
}

function isTeam(value: unknown): value is Team {
	return value === 'sun' || value === 'moon';
}

function isPlayerRole(value: unknown): value is PlayerRole {
	return value === 'spirit' || value === 'medium' || value === 'spectator';
}

function uniquePlayerIds(ids: readonly PlayerId[], members: readonly Pick<RoomMember, 'id'>[]): PlayerId[] {
	return intersection(
		uniq(ids),
		members.map(member => member.id),
	);
}

function nameKey(value: string): string {
	return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function disambiguatePlayerName(baseName: string, used: Set<string>): string {
	const key = nameKey(baseName);
	if (!used.has(key)) return baseName;

	for (let suffix = 2; suffix < 100; suffix += 1) {
		const suffixText = ` ${suffix}`;
		const candidate = `${baseName.slice(0, Math.max(1, MAX_PLAYER_NAME_LENGTH - suffixText.length)).trimEnd()}${suffixText}`;
		if (!used.has(nameKey(candidate))) return candidate;
	}

	return `${baseName.slice(0, MAX_PLAYER_NAME_LENGTH - 1).trimEnd()}*`;
}
