import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
export const boards = sqliteTable('boards', {
  id:text('id').primaryKey(), tokenHash:text('token_hash').notNull().unique(),
  config:text('config').notNull(), weather:text('weather'), quota:text('quota'),
  collectorHash:text('collector_hash').unique(), deviceHash:text('device_hash').unique(), createdAt:text('created_at').notNull(),
});
export const todos = sqliteTable('todos', {
  id:integer('id').primaryKey({autoIncrement:true}), boardId:text('board_id').notNull().references(()=>boards.id),
  title:text('title').notNull(), dueAt:text('due_at'), priority:text('priority').notNull().default('normal'),
  completed:integer('completed').notNull().default(0), createdAt:text('created_at').notNull(), updatedAt:text('updated_at').notNull(),
});

export const weatherCache = sqliteTable('weather_cache', {
 key:text('key').primaryKey(), value:text('value').notNull(),
});

export const deviceBrowserSessions = sqliteTable('device_browser_sessions', {
  hash:text('hash').primaryKey(), boardId:text('board_id').notNull().references(()=>boards.id),
  generation:text('generation').notNull(), kind:text('kind').notNull(), expiresAt:text('expires_at').notNull(),
});
