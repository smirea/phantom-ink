import { oc, type as orpcType } from '@orpc/contract';
import type { ContractRouterClient } from '@orpc/contract';
import type { User } from './onlineGame';

export interface UserLookupInput {
	userId?: User['id'] | null;
}

export interface SaveUserInput extends UserLookupInput {
	name?: User['name'] | null;
	color?: User['color'] | null;
	icon?: User['icon'] | null;
}

/** What the server keeps: who the players are. A room lives in its players' browsers and never passes through here. */
export const appContract = {
	status: oc.output(orpcType<{ ok: true; now: string }>()),
	users: {
		save: oc.input(orpcType<SaveUserInput>()).output(orpcType<{ user: User }>()),
		get: oc.input(orpcType<UserLookupInput>()).output(orpcType<{ user: User | null }>()),
	},
};

export type AppContract = typeof appContract;
export type AppRouterClient = ContractRouterClient<AppContract>;
