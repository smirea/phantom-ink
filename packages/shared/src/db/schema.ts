import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { PlayerColorId, PlayerIconId } from '../playerProfile';

export const usersTable = sqliteTable('users', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	name: text('name').notNull(),
	color: text('color', { mode: 'text', length: 16 }).$type<PlayerColorId>().notNull(),
	icon: text('icon', { mode: 'text', length: 16 }).$type<PlayerIconId>().notNull(),
	createdAt: text('created_at').notNull(),
	updatedAt: text('updated_at').notNull(),
});

export const gamesTable = sqliteTable('games', {
	id: text('id').primaryKey(),
	roomCode: text('room_code').notNull(),
	endedAt: text('ended_at').notNull(),
	entry: text('entry').notNull(),
});

export const publicUserColumns = {
	id: usersTable.id,
	name: usersTable.name,
	color: usersTable.color,
	icon: usersTable.icon,
} as const;

export type UserRow = typeof usersTable.$inferSelect;
export type UserInsert = typeof usersTable.$inferInsert;
export type User = Pick<UserRow, keyof typeof publicUserColumns>;
