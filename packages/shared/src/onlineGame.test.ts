import type { VoteOption, VoteType } from './game';
import { describe, expect, test } from 'bun:test';
import {
	applyOnlineRoomAction,
	completedGame,
	createInitialOnlineRoomState,
	parseGameHistoryEntry,
	playerIdForUser,
	type OnlineRoomState,
} from './onlineGame';

function vote(state: OnlineRoomState, userId: number, action: VoteType, option: VoteOption) {
	return applyOnlineRoomAction(state, {
		type: 'game-action',
		actorId: playerIdForUser(userId),
		action: { type: 'vote', userId, action, option },
	});
}

describe('online room', () => {
	test('a fresh game has its own deal even when the same players join in the same order', () => {
		const deal = (gameId: string) => {
			const state = createPlayingRoom(gameId);
			const { sun, moon } = state.gameState!.context.teams;
			for (const team of [sun, moon]) vote(state, team.spirit, 'pickWord', 0);
			return state.gameState!.context.teams.sun.questions;
		};
		expect(deal('KQXM:first')).toEqual(deal('KQXM:first'));
		expect(deal('KQXM:first')).not.toEqual(deal('KQXM:second'));
	});

	test('a spirit must answer an offered question with a nonempty clue', () => {
		const state = createPlayingRoom();
		const { sun, moon } = state.gameState!.context.teams;
		for (const team of [sun, moon]) vote(state, team.spirit, 'pickWord', 0);
		const medium = sun.players.find(id => id !== sun.spirit)!;
		vote(state, medium, 'mediumAction', 'ask');
		vote(state, medium, 'pickQuestions', 0);
		vote(state, medium, 'pickQuestions', 1);
		const { questions, spiritQuestionPicks } = state.gameState!.context.teams.sun;
		const answer = (questionId: (typeof questions)[number], clue: string) =>
			applyOnlineRoomAction(state, {
				type: 'game-action',
				actorId: playerIdForUser(sun.spirit),
				action: { type: 'answer', questionId, clue },
			});
		expect(answer(questions[0], 'brown')).toBe(false);
		expect(answer(spiritQuestionPicks[0], '123!')).toBe(false);
		expect(answer(spiritQuestionPicks[1], 'brown')).toBe(true);
		expect(state.gameState!.context.teams.sun.board[0]).toMatchObject({
			questionId: spiritQuestionPicks[1],
			discardedQuestionId: spiritQuestionPicks[0],
			fullValue: 'BROWN',
			value: '',
		});
	});

	test('only custom games accept a word proposed and agreed on by both spirits', () => {
		const standard = createPlayingRoom();
		expect(vote(standard, currentSpiritUserId(standard), 'pickWord', 'BLUE MOON')).toBe(false);
		const state = createPlayingRoom('KQXM:custom', true);
		const { sun, moon } = state.gameState!.context.teams;
		expect(vote(state, sun.spirit, 'pickWord', 0)).toBe(false);
		expect(vote(state, sun.spirit, 'pickWord', 'BLUE MOON')).toBe(true);
		expect(vote(state, moon.spirit, 'pickWord', 'STAR')).toBe(true);
		expect(state.gameState!.state).toBe('setupWord');
		expect(vote(state, moon.spirit, 'pickWord', 'BLUE MOON')).toBe(true);
		expect(state.gameState!.context.word).toBe('BLUE MOON');
		expect(state.gameState!.state).toBe('mediumsTurn');
	});

	test('spectators cannot vote in the lobby and are left out of the game it starts', () => {
		const state = createInitialOnlineRoomState();

		for (const userId of [1, 2, 3, 4, 5]) {
			applyOnlineRoomAction(state, {
				type: 'join',
				actorId: playerIdForUser(userId),
				userId,
				name: `Soul ${userId}`,
			});
		}

		const spectator = memberForUser(state, 5);
		expect(
			applyOnlineRoomAction(state, {
				type: 'set-seat',
				actorId: spectator.id,
				team: spectator.team,
				role: 'spectator',
			}),
		).toBe(true);
		expect(
			applyOnlineRoomAction(state, {
				type: 'vote',
				actorId: spectator.id,
				vote: { type: 'ready' },
			}),
		).toBe(false);

		for (const member of state.members.filter(member => member.role !== 'spectator')) {
			applyOnlineRoomAction(state, {
				type: 'vote',
				actorId: member.id,
				vote: { type: 'ready' },
			});
		}

		expect(state.phase).toBe('playing');
		expect(state.gameState?.context.teams.sun.players).not.toContain(spectator.userId);
		expect(state.gameState?.context.teams.moon.players).not.toContain(spectator.userId);
	});

	test('spectators cannot vote on game moves', () => {
		const state = createPlayingRoom();
		const spiritUserId = currentSpiritUserId(state);
		const spirit = memberForUser(state, spiritUserId);
		spirit.role = 'spectator';

		const changed = applyOnlineRoomAction(state, {
			type: 'game-action',
			actorId: spirit.id,
			action: { type: 'vote', action: 'pickWord', option: 0, userId: spirit.userId },
		});

		expect(changed).toBe(false);
		expect(state.gameState?.context.voting.pickWord).toBeUndefined();
	});

	test('a player can cast a game vote only as themselves', () => {
		const state = createPlayingRoom();
		const spirit = memberForUser(state, currentSpiritUserId(state));
		const { currentTeam, teams } = state.gameState!.context;
		const otherSpirit = teams[currentTeam === 'sun' ? 'moon' : 'sun'].spirit;

		expect(
			applyOnlineRoomAction(state, {
				type: 'game-action',
				actorId: spirit.id,
				action: { type: 'vote', action: 'pickWord', option: 0, userId: otherSpirit },
			}),
		).toBe(false);
		expect(state.gameState?.context.voting.pickWord).toBeUndefined();

		expect(
			applyOnlineRoomAction(state, {
				type: 'game-action',
				actorId: spirit.id,
				action: { type: 'vote', action: 'pickWord', option: 0, userId: spirit.userId },
			}),
		).toBe(true);
		expect(state.gameState?.context.voting.pickWord?.[spirit.userId]).toEqual([0]);
	});

	test('a player cannot make a game move directly, only through a consensus vote', () => {
		const state = createPlayingRoom();
		const spiritUserId = currentSpiritUserId(state);
		const spirit = memberForUser(state, spiritUserId);

		const changed = applyOnlineRoomAction(state, {
			type: 'game-action',
			actorId: spirit.id,
			action: { type: 'pickWord', word: 'SHADOW' },
		});

		expect(changed).toBe(false);
		expect(state.gameState?.state).toBe('setupWord');
	});

	test('a player who leaves a game under way keeps their seat, while a spectator leaves at once', () => {
		const state = createPlayingRoom();
		const spirit = memberForUser(state, currentSpiritUserId(state));
		const seated = state.members.length;

		expect(applyOnlineRoomAction(state, { type: 'leave', actorId: spirit.id })).toBe(false);
		expect(state.members).toHaveLength(seated);

		applyOnlineRoomAction(state, { type: 'join', actorId: playerIdForUser(9), userId: 9, name: 'Late soul' });
		expect(memberForUser(state, 9).role).toBe('spectator');
		expect(applyOnlineRoomAction(state, { type: 'leave', actorId: playerIdForUser(9) })).toBe(true);
		expect(state.members).toHaveLength(seated);
	});

	test('a finished game returns to the lobby by consensus and the next game picks spirits who have not been one yet', () => {
		const state = createPlayingRoom();
		const firstSpirits = {
			sun: state.gameState!.context.teams.sun.spirit,
			moon: state.gameState!.context.teams.moon.spirit,
		};
		expect(state.spiritHistory).toEqual([firstSpirits.sun, firstSpirits.moon]);
		state.gameState!.state = 'win';

		for (const member of state.members) {
			applyOnlineRoomAction(state, {
				type: 'vote',
				actorId: member.id,
				vote: { type: 'new-game' },
			});
		}

		expect(state.phase).toBe('lobby');
		expect(state.gameId).toBeNull();
		expect(state.endedAt).toBeNull();
		expect(state.gameState).toBeNull();

		for (const member of state.members) {
			applyOnlineRoomAction(
				state,
				{
					type: 'vote',
					actorId: member.id,
					vote: { type: 'ready' },
				},
				{ createGameId: () => 'KQXM:game-2' },
			);
		}

		expect(state.gameId).toBe('KQXM:game-2');
		expect(state.gameState!.context.teams.sun.spirit).not.toBe(firstSpirits.sun);
		expect(state.gameState!.context.teams.moon.spirit).not.toBe(firstSpirits.moon);
		expect(new Set(state.spiritHistory)).toHaveLength(4);
	});

	test('finishing a game records endedAt once and produces a valid report under the shared game id', () => {
		const state = createPlayingRoom();
		expect(state.gameId).toBe('KQXM:game-1');
		expect(completedGame('KQXM', state)).toBeNull();

		const game = state.gameState!;
		for (const spiritId of [game.context.teams.sun.spirit, game.context.teams.moon.spirit]) {
			applyOnlineRoomAction(state, {
				type: 'game-action',
				actorId: memberForUser(state, spiritId).id,
				action: { type: 'vote', action: 'pickWord', option: 0, userId: spiritId },
			});
		}
		expect(state.gameState?.state).toBe('mediumsTurn');

		const team = state.gameState!.context.teams[state.gameState!.context.currentTeam];
		const medium = memberForUser(
			state,
			team.players.find(id => id !== team.spirit)!,
		);
		applyOnlineRoomAction(state, {
			type: 'game-action',
			actorId: medium.id,
			action: { type: 'vote', action: 'mediumAction', option: 'guess', userId: medium.userId },
		});
		expect(state.gameState?.state).toBe('guessing');

		const word = state.gameState!.context.word;
		for (const letter of word) {
			applyOnlineRoomAction(
				state,
				{
					type: 'game-action',
					actorId: medium.id,
					action: { type: 'vote', action: 'guessLetter', option: letter, userId: medium.userId },
				},
				{ now: () => '2026-11-29T12:00:00.000Z' },
			);
		}

		expect(state.gameState?.state).toBe('win');
		expect(state.endedAt).toBe('2026-11-29T12:00:00.000Z');
		const report = completedGame('KQXM', state);
		expect(report?.id).toBe('KQXM:game-1');
		expect(report?.entry.status).toBe('win');
		expect(report?.entry.winningTeam).toBe(state.gameState!.context.currentTeam);
		expect(report?.entry.word).toBe(word);
		expect(parseGameHistoryEntry(report!.entry, report!.id)).toEqual(report!.entry);
	});
});

function createPlayingRoom(gameId = 'KQXM:game-1', custom = false): OnlineRoomState {
	const state = createInitialOnlineRoomState();

	for (const userId of [1, 2, 3, 4]) {
		applyOnlineRoomAction(state, {
			type: 'join',
			actorId: playerIdForUser(userId),
			userId,
			name: `Soul ${userId}`,
		});
	}

	if (custom) {
		for (const { id } of state.members.slice(0, 3)) {
			applyOnlineRoomAction(state, { type: 'vote', actorId: id, vote: { type: 'word-mode', mode: 'custom' } });
		}
	}

	for (const member of state.members) {
		applyOnlineRoomAction(
			state,
			{
				type: 'vote',
				actorId: member.id,
				vote: { type: 'ready' },
			},
			{ createGameId: () => gameId },
		);
	}

	expect(state.phase).toBe('playing');
	expect(state.gameState).not.toBeNull();
	return state;
}

function currentSpiritUserId(state: OnlineRoomState): number {
	const game = state.gameState!;
	return game.context.teams[game.context.currentTeam].spirit;
}

function memberForUser(state: OnlineRoomState, userId: number) {
	return state.members.find(member => member.userId === userId)!;
}
