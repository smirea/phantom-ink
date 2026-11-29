import type { OnlineRoomState } from '@repo/shared/onlineGame';
import { createSvelteLocalStorage } from '@stefan.inc/local-storage/svelte';

export const {
	LS,
	state: storage,
	ref: storageRef,
} = createSvelteLocalStorage<{
	dark_mode: boolean;
	userId: number | null;
	// The room this browser last sat in, as it held it, to carry on from after a reload.
	room: { code: string; state: OnlineRoomState; version: number } | null;
}>({
	namespace: 'phantom-ink',
	getDefaults: () => ({
		dark_mode: true,
		userId: null,
		room: null,
	}),
});
