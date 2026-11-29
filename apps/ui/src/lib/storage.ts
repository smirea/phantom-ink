import type { OnlineRoomState } from '@repo/shared/onlineGame';
import { LocalStorage } from './createLocalStorage';
import { debugIdFromSearch } from './debugId';

const DEBUG_ID = typeof location === 'undefined' ? null : debugIdFromSearch(location.search);
const storageNamespace = `phantom-ink${DEBUG_ID ? `-DEBUG_ID=${DEBUG_ID}` : ''}`;

export const LS = new LocalStorage<{
	dark_mode: boolean;
	userId: number | null;
	// The room this browser last sat in, as it held it, to carry on from after a reload.
	room: { code: string; state: OnlineRoomState; version: number } | null;
}>({
	namespace: storageNamespace,
	getDefaults: () => ({
		dark_mode: true,
		userId: null,
		room: null,
	}),
});
