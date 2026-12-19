import { createRng, createStackEngine, emitFrames, pickOne, StandardDeck } from '@stefan.inc/boardgame-engine';
import { range, uniq } from 'es-toolkit';
import { board, questions, words, type QuestionCard, type WordCard } from './data';
import type { User } from './db/schema';
import { TEAMS, type Team } from './types';

export const gameStates = [
	'start',
	'setupWord',
	'mediumsTurn',
	'eyeHint',
	'mediumsAsk',
	'spiritAnswers',
	'mediumsGetClues',
	'guessing',
	'nextTurn',
	'win',
	'lose',
] as const;

export type GameState = (typeof gameStates)[number];

export type BoardEntry = {
	type: 'guess' | 'clue';
	value: string;
	fullValue?: string;
	hint?: string;
	hintIndexes?: number[];
	questionId?: QuestionCard['id'];
	discardedQuestionId?: QuestionCard['id'];
};

export type KnownQuestion = { kind: 'used' | 'discarded'; question: QuestionCard };
export type VoteState = { voted: User['id'][]; eligible: User[]; required: number };
export type VoteOption = number | string;

export interface TeamState {
	spirit: User['id'];
	players: Array<User['id']>;
	questions: Array<QuestionCard['id']>;
	spiritQuestionPicks: Array<QuestionCard['id']>;
	board: BoardEntry[];
}

export interface GameContext {
	seed: string | null;
	currentTeam: Team;
	wordCardId: WordCard['id'] | null;
	word: string;
	discardedQuestionsDeck: Array<QuestionCard['id']>;
	teams: Record<Team, TeamState>;
	voting: Partial<Record<VoteType, Partial<Record<User['id'], VoteOption[]>>>>;
}

type GameMove =
	| { type: 'pickWord'; word: string }
	| { type: 'eyeHint' }
	| { type: 'pickHint'; clueId: string }
	| { type: 'guess' }
	| { type: 'guessLetter'; letter: string }
	| { type: 'ask' }
	| { type: 'pickQuestions'; questionIds: [QuestionCard['id'], QuestionCard['id']] }
	| { type: 'silencio' }
	| { type: 'getClue' };

export type GameEvent =
	| GameMove
	| { type: 'start' }
	| { type: 'answer'; questionId: QuestionCard['id']; clue: string }
	| { type: 'vote'; action: VoteType; option: VoteOption; userId: User['id'] }
	| { type: 'debugSetState'; state: GameState; team: Team }
	| { type: 'debugSetTeam'; state: GameState; team: Team };

export type VoteType = 'pickWord' | 'mediumAction' | 'pickQuestions' | 'clue' | 'guessLetter' | 'pickHint';

export type VoteConfig = {
	activeState: GameState;
	mode: 'anySpirit' | 'activeMedium';
	count: number;
	choices: (ctx: GameContext) => VoteOption[];
	event: (ctx: GameContext, options: VoteOption[]) => GameMove | null;
};

export const teams = TEAMS;

export const gameConfig = {
	questionsInHand: 7,
	questionsGivenToSpirit: 2,
	keyboardRows: ['QWERTYUIOP'.split(''), 'ASDFGHJKL'.split(''), 'ZXCVBNM'.split(''), [' ']],
	runes: 'ᚡᚢᚣᚤᚥᚦᚧᚩᚫᚭᚮᚯᚱᚲᚳᚴᚵᚶᚷᚸᚹᚺᚻᚼᚽᚾᚿᛀᛁᛂᛃᛄᛅᛆᛇᛈᛉᛊᛋᛏᛐᛑᛒᛓᛔᛗᛘᛙᛚᛛᛜᛝᛞᛟᛠᛡᛢᛣᛤᛥᛦᛨᛩᛪ'.split(''),
} as const;

export const votingConfig = {
	pickWord: {
		activeState: 'setupWord',
		mode: 'anySpirit',
		count: 1,
		choices: (ctx: GameContext) => (ctx.wordCardId === null ? proposedWords(ctx) : range(wordCard(ctx).words.length)),
		event: (ctx: GameContext, [option]: VoteOption[]) => ({
			type: 'pickWord',
			word: typeof option === 'number' ? wordCard(ctx).words[option] : option,
		}),
	},
	mediumAction: {
		activeState: 'mediumsTurn',
		mode: 'activeMedium',
		count: 1,
		choices: (ctx: GameContext) => (hasEyeHint(ctx) ? ['ask', 'eyeHint', 'guess'] : ['ask', 'guess']),
		event: (_ctx: GameContext, [option]: VoteOption[]) =>
			option === 'ask' || option === 'guess' || option === 'eyeHint' ? { type: option } : null,
	},
	pickQuestions: {
		activeState: 'mediumsAsk',
		mode: 'activeMedium',
		count: gameConfig.questionsGivenToSpirit,
		choices: (ctx: GameContext) => range(ctx.teams[ctx.currentTeam].questions.length),
		event: (ctx: GameContext, options: VoteOption[]) => {
			const team = ctx.teams[ctx.currentTeam];
			const questionIds = options
				.filter((value): value is number => typeof value === 'number')
				.map(index => team.questions[index])
				.filter((id): id is QuestionCard['id'] => Boolean(id));
			const [first, second] = questionIds;
			return first !== undefined && second !== undefined
				? { type: 'pickQuestions', questionIds: [first, second] }
				: null;
		},
	},
	clue: {
		activeState: 'mediumsGetClues',
		mode: 'activeMedium',
		count: 1,
		choices: (_ctx: GameContext) => ['getClue', 'silencio'],
		event: (_ctx: GameContext, [option]: VoteOption[]) =>
			option === 'getClue' || option === 'silencio' ? { type: option } : null,
	},
	guessLetter: {
		activeState: 'guessing',
		mode: 'activeMedium',
		count: 1,
		choices: (_ctx: GameContext) => gameConfig.keyboardRows.flat(),
		event: (_ctx: GameContext, [option]: VoteOption[]) =>
			typeof option === 'string' ? { type: 'guessLetter', letter: option } : null,
	},
	pickHint: {
		activeState: 'eyeHint',
		mode: 'activeMedium',
		count: 1,
		choices: revealableClueIds,
		event: (_ctx: GameContext, [option]: VoteOption[]) =>
			typeof option === 'string' ? { type: 'pickHint', clueId: option } : null,
	},
} satisfies Record<VoteType, VoteConfig>;

function proposedWords(context: GameContext): string[] {
	return uniq(
		Object.values(context.voting.pickWord ?? {})
			.flat()
			.filter((word): word is string => typeof word === 'string'),
	);
}

export interface PhantomInkGameState {
	state: GameState;
	context: GameContext;
}

export type PhantomInkGameAction = GameEvent;

export function createInitialGameState(input: Parameters<typeof createInitialContext>[0] = {}): PhantomInkGameState {
	return { state: 'setupWord', context: createInitialContext(input) };
}

// Only settled phases cross the wire. Consensus and turn changes resolve within the same step.
type Frame = { t: 'move'; move: GameMove } | { t: 'nextTurn' } | { t: 'beginTurn' };
type EngineState = { game: PhantomInkGameState; stack: Frame[] };

function checkCommand({ game: { state, context } }: EngineState, event: GameEvent): string | null {
	const team = context.teams[context.currentTeam];
	switch (event.type) {
		case 'vote': {
			const { action, userId, option } = event;
			if (!Object.hasOwn(votingConfig, action) || !canVote(state, context, action, userId)) return 'Cannot vote now';
			if (action === 'pickWord' && context.wordCardId === null) {
				return typeof option === 'string' && option && sanitizePhrase(option) === option ? null : 'Invalid word';
			}
			const choices: VoteOption[] = votingConfig[action].choices(context);
			return choices.includes(option) ? null : 'Invalid choice';
		}
		case 'answer':
			if (state !== 'spiritAnswers' || !team.spiritQuestionPicks.includes(event.questionId)) return 'Invalid question';
			return sanitizePhrase(event.clue) ? null : 'Empty clue';
		case 'debugSetState':
		case 'debugSetTeam':
			return null;
		default:
			return 'A move requires consensus';
	}
}

export const gameEngine = createStackEngine<EngineState, Frame, GameEvent>({
	getStack: state => state.stack,
	isWait: () => false,
	check: checkCommand,
	apply({ game, stack }, event) {
		const ctx = game.context;
		const team = ctx.teams[ctx.currentTeam];
		switch (event.type) {
			case 'vote': {
				toggleVote(ctx, event.action, event.userId, event.option);
				const move = consensusEvent(game.state, ctx, event.action);
				if (move) {
					delete ctx.voting[event.action];
					emitFrames(stack, { t: 'move', move });
				}
				break;
			}
			case 'answer':
				team.board.push({
					type: 'clue',
					value: '',
					fullValue: sanitizePhrase(event.clue),
					questionId: event.questionId,
					discardedQuestionId: team.spiritQuestionPicks.find(id => id !== event.questionId),
				});
				ctx.discardedQuestionsDeck.push(...team.spiritQuestionPicks);
				team.spiritQuestionPicks = [];
				game.state = 'mediumsGetClues';
				break;
			case 'debugSetState':
			case 'debugSetTeam':
				ctx.voting = {};
				ctx.currentTeam = event.team;
				game.state = event.state;
				if (
					event.state === 'mediumsGetClues' &&
					(!getCurrentClue(ctx) || isBoardEntryDone(ctx, ctx.teams[event.team].board.at(-1)))
				)
					emitFrames(stack, { t: 'nextTurn' });
				if (event.state === 'nextTurn') emitFrames(stack, { t: 'nextTurn' });
				if (event.state === 'mediumsTurn' || event.state === 'mediumsAsk') drawQuestionHand(ctx);
				if (event.state === 'guessing' && ctx.teams[event.team].board.at(-1)?.type !== 'guess') {
					emitFrames(stack, { t: 'move', move: { type: 'guess' } });
				}
				break;
		}
	},
	runAuto({ game, stack }, frame) {
		const ctx = game.context;
		const team = ctx.teams[ctx.currentTeam];
		if (frame.t === 'nextTurn') {
			ctx.currentTeam = ctx.currentTeam === 'sun' ? 'moon' : 'sun';
			if (teams.every(key => ctx.teams[key].board.length >= board.turns)) game.state = 'lose';
			else emitFrames(stack, { t: 'beginTurn' });
			return;
		}
		if (frame.t === 'beginTurn') {
			drawQuestionHand(ctx);
			game.state = 'mediumsTurn';
			return;
		}
		const move = frame.move;
		switch (move.type) {
			case 'pickWord':
				ctx.currentTeam = 'sun';
				ctx.word = move.word;
				emitFrames(stack, { t: 'beginTurn' });
				break;
			case 'ask':
				game.state = 'mediumsAsk';
				break;
			case 'pickQuestions':
				team.spiritQuestionPicks = move.questionIds;
				team.questions = team.questions.filter(id => !move.questionIds.includes(id));
				game.state = 'spiritAnswers';
				break;
			case 'eyeHint':
				game.state = 'eyeHint';
				break;
			case 'pickHint': {
				const clue = parseBoardEntryId(move.clueId)!;
				revealClue(ctx.teams[clue.team].board[clue.index], boardEntryId(ctx.currentTeam, team.board.length));
				game.state = 'mediumsTurn';
				break;
			}
			case 'getClue': {
				const clue = team.board.at(-1)!;
				revealClue(clue);
				if (isBoardEntryDone(ctx, clue)) emitFrames(stack, { t: 'nextTurn' });
				break;
			}
			case 'silencio':
				emitFrames(stack, { t: 'nextTurn' });
				break;
			case 'guess':
				team.board.push({ type: 'guess', value: '' });
				game.state = 'guessing';
				break;
			case 'guessLetter': {
				const guess = team.board.at(-1)!;
				guess.value += move.letter;
				if (guess.value === ctx.word) game.state = 'win';
				else if (!ctx.word.startsWith(guess.value)) emitFrames(stack, { t: 'nextTurn' });
				break;
			}
		}
	},
});

export function nextGameState(game: PhantomInkGameState, event: GameEvent): PhantomInkGameState {
	const result = gameEngine.step({ game, stack: [] }, event);
	return result.ok ? result.state.game : game;
}

export function createInitialContext({
	playersByTeam = { sun: [0, 1, 2], moon: [3, 4, 5] },
	spiritByTeam = {},
	wordCardId,
	seed = crypto.randomUUID(),
}: {
	playersByTeam?: Record<Team, Array<User['id']>>;
	spiritByTeam?: Partial<Record<Team, User['id']>>;
	wordCardId?: WordCard['id'] | null;
	seed?: string;
} = {}): GameContext {
	return {
		seed,
		currentTeam: 'sun',
		wordCardId: wordCardId === undefined ? pickOne(createRng(`${seed}:word`), words).id : wordCardId,
		word: '',
		discardedQuestionsDeck: [],
		teams: {
			sun: createTeamState(playersByTeam.sun, spiritByTeam.sun, `${seed}:sun`),
			moon: createTeamState(playersByTeam.moon, spiritByTeam.moon, `${seed}:moon`),
		},
		voting: {},
	};
}

function createTeamState(players: Array<User['id']>, spirit: User['id'] | undefined, seed: string): TeamState {
	return {
		spirit: spirit ?? pickOne(createRng(seed), players),
		players,
		questions: [],
		spiritQuestionPicks: [],
		board: [],
	};
}

export function wordCard(context: GameContext): WordCard {
	return words.find(card => card.id === context.wordCardId)!;
}

function drawQuestionHand(context: GameContext) {
	const team = context.teams[context.currentTeam];
	const needed = gameConfig.questionsInHand - team.questions.length;
	if (needed <= 0) return;

	// Reconstruct the same shuffled deck after a reload, including games saved before the engine migration.
	const dealt = new Set([
		...context.discardedQuestionsDeck,
		...teams.flatMap(key => {
			const { questions, spiritQuestionPicks } = context.teams[key];
			return [...questions, ...spiritQuestionPicks];
		}),
	]);
	const deck = StandardDeck.create(
		createRng(`${context.seed}:questions`),
		questions.map(q => q.id),
		{ emptyPolicy: 'throw' },
	);
	deck.state.cards = deck.state.cards.filter(id => !dealt.has(id));
	team.questions.push(...deck.drawMany(needed));
}

export function canSeeVote(state: GameState, voteId: VoteType): boolean {
	return votingConfig[voteId].activeState === state;
}

export function canVote(state: GameState, ctx: GameContext, voteId: VoteType, id: User['id']): boolean {
	if (!canSeeVote(state, voteId)) return false;

	if (votingConfig[voteId].mode === 'anySpirit') {
		const team = ctx.teams.sun.players.includes(id) ? ctx.teams.sun : ctx.teams.moon;
		return team.spirit === id;
	}

	const team = ctx.teams[ctx.currentTeam];
	return team.players.includes(id) && team.spirit !== id;
}

function toggleVote(context: GameContext, action: VoteType, userId: User['id'], option: VoteOption) {
	const votes = (context.voting[action] ??= {});
	const current = votes[userId] ?? [];
	const voted = current.includes(option)
		? current.filter(item => item !== option)
		: [...current, option].slice(-votingConfig[action].count);
	if (voted.length) votes[userId] = voted;
	else delete votes[userId];
	if (!Object.keys(votes).length) delete context.voting[action];
}

function revealClue(entry: BoardEntry, hint?: string) {
	const index = entry.value.length;
	entry.value = clueDoneValue(entry).slice(0, index + 1);
	if (hint) {
		entry.hint = hint;
		(entry.hintIndexes ??= []).push(index);
	}
}

export function getCurrentClue(context: GameContext): BoardEntry | null {
	const entry = context.teams[context.currentTeam].board.at(-1);
	return entry?.type === 'clue' ? entry : null;
}

export function isBoardEntryDone(context: GameContext, entry: BoardEntry | undefined): boolean {
	if (!entry) return false;
	return entry.type === 'guess'
		? entry.value === context.word
		: entry.fullValue !== undefined && entry.value === clueDoneValue(entry);
}

function clueDoneValue(entry: BoardEntry): string {
	return `${entry.fullValue ?? ''}.`;
}

export function revealableClueIds(context: GameContext): string[] {
	return teams.flatMap(team =>
		context.teams[team].board.flatMap((entry, index) =>
			entry.type === 'clue' && !isBoardEntryDone(context, entry) ? [boardEntryId(team, index)] : [],
		),
	);
}

export function hasEyeHint(context: GameContext): boolean {
	const team = context.currentTeam;
	const row = context.teams[team].board.length;
	const hint = boardEntryId(team, row);
	return (
		board[team].hints.includes(row) &&
		!teams.some(team => context.teams[team].board.some(entry => entry.hint === hint)) &&
		revealableClueIds(context).length > 0
	);
}

export function consensusEvent(state: GameState, context: GameContext, action: VoteType): GameMove | null {
	const options = consensusOptions(state, context, action);
	return options.length === votingConfig[action].count ? votingConfig[action].event(context, options) : null;
}

export function optionVoteState(
	s: GameState,
	context: GameContext,
	action: VoteType,
	option: VoteOption,
	playerData: User[],
): VoteState {
	const selected = context.voting[action] ?? {};
	const eligible = playerData.filter(user => canVote(s, context, action, user.id));
	const voted = eligible.filter(user => selected[user.id]?.includes(option)).map(user => user.id);
	return { voted, eligible, required: eligible.length };
}

export function consensusOptions(s: GameState, context: GameContext, action: VoteType): VoteOption[] {
	const voteConfig = votingConfig[action];
	const eligible = eligiblePlayerIds(s, context, action);
	if (!eligible.length) return [];

	const selected = context.voting[action] ?? {};
	if (eligible.some(userId => (selected[userId]?.length ?? 0) < voteConfig.count)) return [];

	return voteConfig.choices(context).filter(option => eligible.every(id => selected[id]!.includes(option)));
}

function eligiblePlayerIds(s: GameState, context: GameContext, action: VoteType): Array<User['id']> {
	return teams.flatMap(team => context.teams[team].players).filter(userId => canVote(s, context, action, userId));
}

export function voteLabel(option: VoteOption): string {
	if (option === ' ') return 'Space';
	return String(option).replace(/^\w/, match => match.toUpperCase());
}

export function canAnswerSpirit(context: GameContext, id: User['id']): boolean {
	return context.teams[context.currentTeam].spirit === id;
}

export function playerTeam(context: GameContext, id: User['id']): Team {
	return context.teams.sun.players.includes(id) ? 'sun' : 'moon';
}

export function boardEntryId(team: Team, index: number): string {
	return `${team}:${index}`;
}

export function parseBoardEntryId(id: string): { team: Team; index: number } | null {
	const [team, index] = id.split(':');
	if ((team !== 'sun' && team !== 'moon') || index === undefined) return null;

	const parsed = Number(index);
	return Number.isInteger(parsed) ? { team, index: parsed } : null;
}

export function sanitizePhrase(value: string): string {
	return value
		.toUpperCase()
		.replace(/[^A-Z ]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}
