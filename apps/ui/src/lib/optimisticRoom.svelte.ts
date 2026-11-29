import {
	applyOnlineRoomAction,
	createInitialOnlineRoomState,
	playerIdForUser,
	selectRoomViewState,
	type RoomViewState,
	type User,
} from '@repo/shared/onlineGame';

/** The room a player is about to open, shown while it is being made. */
export function optimisticNewRoom(user: User): RoomViewState {
	const state = createInitialOnlineRoomState();
	applyOnlineRoomAction(state, {
		type: 'join',
		actorId: playerIdForUser(user.id),
		userId: user.id,
		name: user.name,
		color: user.color,
		icon: user.icon,
	});
	return selectRoomViewState(state, user.id, 'connecting');
}
