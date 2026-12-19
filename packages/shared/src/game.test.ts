import { describe, expect, test } from 'bun:test';
import { createInitialGameState, hasEyeHint, isBoardEntryDone, nextGameState, type PhantomInkGameState } from './game';

function gameWithClue(value: string) {
	const game = createInitialGameState({
		seed: 'clues',
		playersByTeam: { sun: [1, 2], moon: [3, 4] },
		spiritByTeam: { sun: 1, moon: 3 },
	});
	game.context.teams.sun.board.push({ type: 'clue', value, fullValue: 'RUST' });
	return game;
}

describe('clues', () => {
	test('a clue is done only after a final period is revealed after its last letter', () => {
		let game = gameWithClue('');
		game.state = 'mediumsGetClues';
		const reveal = (state: PhantomInkGameState) =>
			nextGameState(state, { type: 'vote', userId: 2, action: 'clue', option: 'getClue' });
		for (const value of ['R', 'RU', 'RUS', 'RUST']) {
			game = reveal(game);
			const clue = game.context.teams.sun.board[0];
			expect(clue.value).toBe(value);
			expect(isBoardEntryDone(game.context, clue)).toBe(false);
			expect(game.state).toBe('mediumsGetClues');
		}
		game = reveal(game);
		const clue = game.context.teams.sun.board[0];
		expect(clue.value).toBe('RUST.');
		expect(isBoardEntryDone(game.context, clue)).toBe(true);
		expect(game.context.currentTeam).toBe('moon');
		expect(game.state).toBe('mediumsTurn');
	});

	test('an eye hint reveals the next letter and records which eye was spent and which letter it revealed', () => {
		let game = gameWithClue('RU');
		game.state = 'mediumsTurn';
		game.context.currentTeam = 'moon';
		game.context.teams.moon.board.push({ type: 'guess', value: 'X' }, { type: 'guess', value: 'Y' });
		game = nextGameState(game, { type: 'vote', userId: 4, action: 'mediumAction', option: 'eyeHint' });
		game = nextGameState(game, { type: 'vote', userId: 4, action: 'pickHint', option: 'sun:0' });
		const { context } = game;
		expect(context.teams.sun.board[0]?.value).toBe('RUS');
		expect(context.teams.sun.board[0]?.hint).toBe('moon:2');
		expect(context.teams.sun.board[0]?.hintIndexes).toEqual([2]);
		expect(hasEyeHint(context)).toBe(false);
		expect(game.state).toBe('mediumsTurn');
		expect(context.currentTeam).toBe('moon');
	});
});
