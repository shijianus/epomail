import { sqliteTable, integer, text, index, uniqueIndex, primaryKey } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

// Keep the mail API and ordinary inserts on the original projection. Storage
// locators are read separately and cannot be copied from a mail request.
const attachmentColumns = () => ({
	attId: integer('att_id').primaryKey({ autoIncrement: true }),
	userId: integer('user_id').notNull(),
	emailId: integer('email_id').notNull(),
	accountId: integer('account_id').notNull(),
	key: text('key').notNull(),
	filename: text('filename'),
	mimeType: text('mime_type'),
	size: integer('size'),
	status: text('status').default(0).notNull(),
	type: integer('type').default(0).notNull(),
	disposition: text('disposition'),
	related: text('related'),
	contentId: text('content_id'),
	encoding: text('encoding'),
	createTime: text('create_time').default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const att = sqliteTable('attachments', attachmentColumns());

export const attachmentStorage = sqliteTable('attachments', {
	...attachmentColumns(),
	storageFormat: text('storage_format').notNull().default('legacy'),
	objectRef: text('object_ref')
}, table => [index('idx_attachments_object_ref').on(table.objectRef)]);

export const attachmentObject = sqliteTable('attachment_object', {
	objectRef: text('object_ref').notNull(),
	generation: integer('generation').notNull(),
	userId: integer('user_id').notNull(),
	accountId: integer('account_id').notNull(),
	backend: text('backend').notNull(),
	physicalKey: text('physical_key').notNull().unique(),
	format: text('format').notNull(),
	kid: text('kid').notNull(),
	wrappedDek: text('wrapped_dek').notNull(),
	iv: text('iv').notNull(),
	plainBytes: integer('plain_bytes').notNull(),
	storedBytes: integer('stored_bytes').notNull(),
	state: text('state').notNull(),
	createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`).notNull(),
	cleanupAt: text('cleanup_at')
}, table => [
	primaryKey({ columns: [table.objectRef, table.generation] }),
	uniqueIndex('idx_attachment_object_active').on(table.objectRef).where(sql`${table.state} = 'active'`),
	index('idx_attachment_object_cleanup').on(table.state, table.cleanupAt),
	index('idx_attachment_object_kid').on(table.kid, table.state)
]);

export default att;

