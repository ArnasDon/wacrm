import { pgTable, index, uniqueIndex, foreignKey, unique, pgPolicy, check, uuid, text, timestamp, boolean, jsonb, integer, numeric, date, vector, pgEnum } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"
import { authUsers as users } from "drizzle-orm/supabase"
export { users as usersInAuth }
import { tsvector } from "../lib/db/custom-types"

export const account_role_enum = pgEnum("account_role_enum", ['owner', 'admin', 'agent', 'viewer'])


export const whatsapp_config = pgTable("whatsapp_config", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	user_id: uuid().notNull(),
	phone_number_id: text().notNull(),
	waba_id: text(),
	access_token: text().notNull(),
	verify_token: text(),
	status: text().default('disconnected').notNull(),
	connected_at: timestamp({ withTimezone: true, mode: 'string' }),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	updated_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	registered_at: timestamp({ withTimezone: true, mode: 'string' }),
	subscribed_apps_at: timestamp({ withTimezone: true, mode: 'string' }),
	last_registration_error: text(),
	account_id: uuid().notNull(),
	mirror_inbound_media: boolean().default(true).notNull(),
	display_phone_number: text(),
	verified_name: text(),
	is_on_biz_app: boolean().default(false).notNull(),
	is_default: boolean().default(false).notNull(),
	source: text().default('manual').notNull(),
}, (table) => [
	index("idx_whatsapp_config_account").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	index("idx_whatsapp_config_registered_at").using("btree", table.registered_at.asc().nullsLast().op("timestamptz_ops")).where(sql`(registered_at IS NULL)`),
	uniqueIndex("whatsapp_config_one_default").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")).where(sql`is_default`),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "whatsapp_config_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "whatsapp_config_user_id_fkey"
		}).onDelete("cascade"),
	unique("whatsapp_config_phone_number_id_key").on(table.phone_number_id),
	pgPolicy("whatsapp_config_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	pgPolicy("whatsapp_config_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("whatsapp_config_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("whatsapp_config_delete", { as: "permissive", for: "delete", to: ["public"] }),
	check("whatsapp_config_source_check", sql`source = ANY (ARRAY['manual'::text, 'embedded_signup'::text])`),
	check("whatsapp_config_status_check", sql`status = ANY (ARRAY['connected'::text, 'disconnected'::text])`),
]);

export const profiles = pgTable("profiles", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	user_id: uuid().notNull(),
	full_name: text().notNull(),
	email: text().notNull(),
	avatar_url: text(),
	role: text().default('user'),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	updated_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	beta_features: text().array().default(["RAY"]).notNull(),
	account_id: uuid().notNull(),
	account_role: account_role_enum().notNull(),
}, (table) => [
	index("idx_profiles_account_role").using("btree", table.account_id.asc().nullsLast().op("uuid_ops"), table.account_role.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "profiles_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "profiles_user_id_fkey"
		}).onDelete("cascade"),
	unique("profiles_user_id_key").on(table.user_id),
	pgPolicy("profiles_select", { as: "permissive", for: "select", to: ["public"], using: sql`((auth.uid() = user_id) OR is_account_member(account_id))` }),
	pgPolicy("profiles_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("profiles_insert", { as: "permissive", for: "insert", to: ["public"] }),
]);

export const tags = pgTable("tags", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	user_id: uuid().notNull(),
	name: text().notNull(),
	color: text().default('#3b82f6').notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	account_id: uuid().notNull(),
}, (table) => [
	index("idx_tags_account").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "tags_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "tags_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("tags_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	pgPolicy("tags_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("tags_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("tags_delete", { as: "permissive", for: "delete", to: ["public"] }),
]);

export const contacts = pgTable("contacts", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	user_id: uuid().notNull(),
	phone: text().notNull(),
	name: text(),
	email: text(),
	company: text(),
	avatar_url: text(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	updated_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	account_id: uuid().notNull(),
	phone_normalized: text().generatedAlwaysAs(sql`regexp_replace(phone, '\D'::text, ''::text, 'g'::text)`),
	whatsapp_config_id: uuid(),
}, (table) => [
	index("idx_contacts_account").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("idx_contacts_account_line_phone").using("btree", table.account_id.asc().nullsLast().op("text_ops"), table.whatsapp_config_id.asc().nullsLast().op("uuid_ops"), table.phone_normalized.asc().nullsLast().op("text_ops")).where(sql`((phone_normalized <> ''::text) AND (whatsapp_config_id IS NOT NULL))`),
	uniqueIndex("idx_contacts_account_phone_unassigned").using("btree", table.account_id.asc().nullsLast().op("text_ops"), table.phone_normalized.asc().nullsLast().op("text_ops")).where(sql`((phone_normalized <> ''::text) AND (whatsapp_config_id IS NULL))`),
	index("idx_contacts_phone").using("btree", table.phone.asc().nullsLast().op("text_ops")),
	index("idx_contacts_user_id").using("btree", table.user_id.asc().nullsLast().op("uuid_ops")),
	index("idx_contacts_whatsapp_config").using("btree", table.whatsapp_config_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "contacts_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "contacts_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.whatsapp_config_id],
			foreignColumns: [whatsapp_config.id],
			name: "contacts_whatsapp_config_id_fkey"
		}).onDelete("restrict"),
	pgPolicy("contacts_update", { as: "permissive", for: "update", to: ["public"], using: sql`is_account_member(account_id, 'agent'::account_role_enum)` }),
	pgPolicy("contacts_select", { as: "permissive", for: "select", to: ["public"] }),
	pgPolicy("contacts_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("contacts_delete", { as: "permissive", for: "delete", to: ["public"] }),
]);

export const contact_tags = pgTable("contact_tags", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	contact_id: uuid().notNull(),
	tag_id: uuid().notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
}, (table) => [
	index("idx_contact_tags_contact").using("btree", table.contact_id.asc().nullsLast().op("uuid_ops")),
	index("idx_contact_tags_tag").using("btree", table.tag_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.contact_id],
			foreignColumns: [contacts.id],
			name: "contact_tags_contact_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.tag_id],
			foreignColumns: [tags.id],
			name: "contact_tags_tag_id_fkey"
		}).onDelete("cascade"),
	unique("contact_tags_contact_id_tag_id_key").on(table.contact_id, table.tag_id),
	pgPolicy("contact_tags_select", { as: "permissive", for: "select", to: ["public"], using: sql`(EXISTS ( SELECT 1
   FROM contacts c
  WHERE ((c.id = contact_tags.contact_id) AND is_account_member(c.account_id))))` }),
	pgPolicy("contact_tags_modify", { as: "permissive", for: "all", to: ["public"] }),
]);

export const custom_fields = pgTable("custom_fields", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	user_id: uuid().notNull(),
	field_name: text().notNull(),
	field_type: text().default('text').notNull(),
	field_options: jsonb(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	account_id: uuid().notNull(),
}, (table) => [
	index("idx_custom_fields_account").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "custom_fields_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "custom_fields_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("custom_fields_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	pgPolicy("custom_fields_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("custom_fields_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("custom_fields_delete", { as: "permissive", for: "delete", to: ["public"] }),
]);

export const contact_notes = pgTable("contact_notes", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	contact_id: uuid().notNull(),
	user_id: uuid().notNull(),
	note_text: text().notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	account_id: uuid().notNull(),
}, (table) => [
	index("idx_contact_notes_account").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "contact_notes_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.contact_id],
			foreignColumns: [contacts.id],
			name: "contact_notes_contact_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "contact_notes_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("contact_notes_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	pgPolicy("contact_notes_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("contact_notes_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("contact_notes_delete", { as: "permissive", for: "delete", to: ["public"] }),
]);

export const conversations = pgTable("conversations", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	user_id: uuid().notNull(),
	contact_id: uuid().notNull(),
	status: text().default('open').notNull(),
	assigned_agent_id: uuid(),
	last_message_text: text(),
	last_message_at: timestamp({ withTimezone: true, mode: 'string' }),
	unread_count: integer().default(0),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	updated_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	account_id: uuid().notNull(),
	ai_autoreply_disabled: boolean().default(false).notNull(),
	ai_reply_count: integer().default(0).notNull(),
	ai_handoff_summary: text(),
	whatsapp_config_id: uuid(),
}, (table) => [
	index("idx_conversations_account").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("idx_conversations_account_contact_unassigned").using("btree", table.account_id.asc().nullsLast().op("uuid_ops"), table.contact_id.asc().nullsLast().op("uuid_ops")).where(sql`(whatsapp_config_id IS NULL)`),
	uniqueIndex("idx_conversations_account_line_contact").using("btree", table.account_id.asc().nullsLast().op("uuid_ops"), table.whatsapp_config_id.asc().nullsLast().op("uuid_ops"), table.contact_id.asc().nullsLast().op("uuid_ops")).where(sql`(whatsapp_config_id IS NOT NULL)`),
	index("idx_conversations_account_recency").using("btree", table.account_id.asc().nullsLast().op("uuid_ops"), table.last_message_at.desc().nullsLast().op("timestamptz_ops"), table.id.desc().nullsFirst().op("timestamptz_ops")),
	index("idx_conversations_contact_id").using("btree", table.contact_id.asc().nullsLast().op("uuid_ops")),
	index("idx_conversations_user_id").using("btree", table.user_id.asc().nullsLast().op("uuid_ops")),
	index("idx_conversations_whatsapp_config").using("btree", table.whatsapp_config_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "conversations_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.contact_id],
			foreignColumns: [contacts.id],
			name: "conversations_contact_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "conversations_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.whatsapp_config_id],
			foreignColumns: [whatsapp_config.id],
			name: "conversations_whatsapp_config_id_fkey"
		}).onDelete("restrict"),
	pgPolicy("conversations_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	pgPolicy("conversations_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("conversations_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("conversations_delete", { as: "permissive", for: "delete", to: ["public"] }),
	check("conversations_status_check", sql`status = ANY (ARRAY['open'::text, 'pending'::text, 'closed'::text])`),
]);

export const contact_custom_values = pgTable("contact_custom_values", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	contact_id: uuid().notNull(),
	custom_field_id: uuid().notNull(),
	value: text(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
}, (table) => [
	foreignKey({
			columns: [table.contact_id],
			foreignColumns: [contacts.id],
			name: "contact_custom_values_contact_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.custom_field_id],
			foreignColumns: [custom_fields.id],
			name: "contact_custom_values_custom_field_id_fkey"
		}).onDelete("cascade"),
	unique("contact_custom_values_contact_id_custom_field_id_key").on(table.contact_id, table.custom_field_id),
	pgPolicy("contact_custom_values_select", { as: "permissive", for: "select", to: ["public"], using: sql`(EXISTS ( SELECT 1
   FROM contacts c
  WHERE ((c.id = contact_custom_values.contact_id) AND is_account_member(c.account_id))))` }),
	pgPolicy("contact_custom_values_modify", { as: "permissive", for: "all", to: ["public"] }),
]);

export const pipelines = pgTable("pipelines", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	user_id: uuid().notNull(),
	name: text().notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	account_id: uuid().notNull(),
}, (table) => [
	index("idx_pipelines_account").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "pipelines_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "pipelines_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("pipelines_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	pgPolicy("pipelines_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("pipelines_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("pipelines_delete", { as: "permissive", for: "delete", to: ["public"] }),
]);

export const deals = pgTable("deals", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	user_id: uuid().notNull(),
	pipeline_id: uuid().notNull(),
	stage_id: uuid().notNull(),
	contact_id: uuid(),
	conversation_id: uuid(),
	title: text().notNull(),
	value: numeric({ precision: 12, scale:  2 }).default('0').notNull(),
	currency: text().default('USD'),
	notes: text(),
	expected_close_date: date(),
	status: text().default('open'),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	updated_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	assigned_to: uuid(),
	account_id: uuid().notNull(),
}, (table) => [
	index("idx_deals_account").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	index("idx_deals_assigned_to").using("btree", table.assigned_to.asc().nullsLast().op("uuid_ops")),
	index("idx_deals_pipeline").using("btree", table.pipeline_id.asc().nullsLast().op("uuid_ops")),
	index("idx_deals_stage").using("btree", table.stage_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "deals_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.assigned_to],
			foreignColumns: [profiles.id],
			name: "deals_assigned_to_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.contact_id],
			foreignColumns: [contacts.id],
			name: "deals_contact_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.conversation_id],
			foreignColumns: [conversations.id],
			name: "deals_conversation_id_fkey"
		}),
	foreignKey({
			columns: [table.pipeline_id],
			foreignColumns: [pipelines.id],
			name: "deals_pipeline_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.stage_id],
			foreignColumns: [pipeline_stages.id],
			name: "deals_stage_id_fkey"
		}),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "deals_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("deals_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	pgPolicy("deals_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("deals_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("deals_delete", { as: "permissive", for: "delete", to: ["public"] }),
	check("deals_status_check", sql`status = ANY (ARRAY['open'::text, 'won'::text, 'lost'::text])`),
]);

export const pipeline_stages = pgTable("pipeline_stages", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	pipeline_id: uuid().notNull(),
	name: text().notNull(),
	position: integer().default(0).notNull(),
	color: text().default('#3b82f6').notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
}, (table) => [
	index("idx_pipeline_stages_pipeline").using("btree", table.pipeline_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.pipeline_id],
			foreignColumns: [pipelines.id],
			name: "pipeline_stages_pipeline_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("pipeline_stages_select", { as: "permissive", for: "select", to: ["public"], using: sql`(EXISTS ( SELECT 1
   FROM pipelines p
  WHERE ((p.id = pipeline_stages.pipeline_id) AND is_account_member(p.account_id))))` }),
	pgPolicy("pipeline_stages_modify", { as: "permissive", for: "all", to: ["public"] }),
]);

export const message_templates = pgTable("message_templates", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	user_id: uuid().notNull(),
	name: text().notNull(),
	category: text().default('Marketing').notNull(),
	language: text().default('en_US'),
	header_type: text(),
	header_content: text(),
	body_text: text().notNull(),
	footer_text: text(),
	buttons: jsonb(),
	status: text().default('DRAFT'),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	updated_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	sample_values: jsonb(),
	meta_template_id: text(),
	rejection_reason: text(),
	quality_score: text(),
	header_handle: text(),
	header_media_url: text(),
	submission_error: text(),
	last_submitted_at: timestamp({ withTimezone: true, mode: 'string' }),
	account_id: uuid().notNull(),
	waba_id: text(),
	meta_components: jsonb(),
	whatsapp_config_id: uuid(),
}, (table) => [
	index("idx_message_templates_account").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	index("idx_message_templates_meta_template_id").using("btree", table.meta_template_id.asc().nullsLast().op("text_ops")).where(sql`(meta_template_id IS NOT NULL)`),
	uniqueIndex("message_templates_account_waba_name_language_key").using("btree", table.account_id.asc().nullsLast().op("text_ops"), table.waba_id.asc().nullsLast().op("uuid_ops"), table.name.asc().nullsLast().op("text_ops"), table.language.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "message_templates_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "message_templates_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.whatsapp_config_id],
			foreignColumns: [whatsapp_config.id],
			name: "message_templates_whatsapp_config_id_fkey"
		}).onDelete("restrict"),
	pgPolicy("message_templates_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	pgPolicy("message_templates_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("message_templates_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("message_templates_delete", { as: "permissive", for: "delete", to: ["public"] }),
	check("message_templates_buttons_shape_check", sql`(buttons IS NULL) OR ((jsonb_typeof(buttons) = 'array'::text) AND (jsonb_array_length(buttons) <= 10))`),
	check("message_templates_category_check", sql`category = ANY (ARRAY['Marketing'::text, 'Utility'::text, 'Authentication'::text])`),
	check("message_templates_header_type_check", sql`header_type = ANY (ARRAY['text'::text, 'image'::text, 'video'::text, 'document'::text])`),
	check("message_templates_quality_score_check", sql`(quality_score IS NULL) OR (quality_score = ANY (ARRAY['GREEN'::text, 'YELLOW'::text, 'RED'::text]))`),
	check("message_templates_status_meta_check", sql`status = ANY (ARRAY['DRAFT'::text, 'PENDING'::text, 'APPROVED'::text, 'REJECTED'::text, 'PAUSED'::text, 'DISABLED'::text, 'IN_APPEAL'::text, 'PENDING_DELETION'::text])`),
]);

export const automation_steps = pgTable("automation_steps", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	automation_id: uuid().notNull(),
	parent_step_id: uuid(),
	branch: text(),
	step_type: text().notNull(),
	step_config: jsonb().default({}).notNull(),
	position: integer().notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("idx_automation_steps_automation_id").using("btree", table.automation_id.asc().nullsLast().op("int4_ops"), table.position.asc().nullsLast().op("int4_ops")),
	index("idx_automation_steps_parent").using("btree", table.parent_step_id.asc().nullsLast().op("uuid_ops")).where(sql`(parent_step_id IS NOT NULL)`),
	foreignKey({
			columns: [table.automation_id],
			foreignColumns: [automations.id],
			name: "automation_steps_automation_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.parent_step_id],
			foreignColumns: [table.id],
			name: "automation_steps_parent_step_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("automation_steps_select", { as: "permissive", for: "select", to: ["public"], using: sql`(EXISTS ( SELECT 1
   FROM automations a
  WHERE ((a.id = automation_steps.automation_id) AND is_account_member(a.account_id))))` }),
	pgPolicy("automation_steps_modify", { as: "permissive", for: "all", to: ["public"] }),
	check("automation_steps_branch_check", sql`branch = ANY (ARRAY['yes'::text, 'no'::text])`),
]);

export const automations = pgTable("automations", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	user_id: uuid().notNull(),
	name: text().notNull(),
	description: text(),
	trigger_type: text().notNull(),
	trigger_config: jsonb().default({}).notNull(),
	is_active: boolean().default(false).notNull(),
	execution_count: integer().default(0).notNull(),
	last_executed_at: timestamp({ withTimezone: true, mode: 'string' }),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updated_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	account_id: uuid().notNull(),
}, (table) => [
	index("idx_automations_account").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	index("idx_automations_account_active_trigger").using("btree", table.account_id.asc().nullsLast().op("text_ops"), table.trigger_type.asc().nullsLast().op("uuid_ops")).where(sql`(is_active = true)`),
	index("idx_automations_active_trigger").using("btree", table.trigger_type.asc().nullsLast().op("text_ops")).where(sql`(is_active = true)`),
	index("idx_automations_user_id").using("btree", table.user_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "automations_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "automations_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("automations_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	pgPolicy("automations_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("automations_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("automations_delete", { as: "permissive", for: "delete", to: ["public"] }),
]);

export const broadcast_recipients = pgTable("broadcast_recipients", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	broadcast_id: uuid().notNull(),
	contact_id: uuid(),
	status: text().default('pending').notNull(),
	sent_at: timestamp({ withTimezone: true, mode: 'string' }),
	delivered_at: timestamp({ withTimezone: true, mode: 'string' }),
	read_at: timestamp({ withTimezone: true, mode: 'string' }),
	replied_at: timestamp({ withTimezone: true, mode: 'string' }),
	error_message: text(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	whatsapp_message_id: text(),
	template_params: jsonb(),
	error_code: integer(),
	send_started_at: timestamp({ withTimezone: true, mode: 'string' }),
	delivery_outcome: text(),
	phone_e164: text(),
}, (table) => [
	uniqueIndex("idx_broadcast_recipient_phone_e164").using("btree", table.broadcast_id.asc().nullsLast().op("text_ops"), table.phone_e164.asc().nullsLast().op("uuid_ops")).where(sql`(phone_e164 IS NOT NULL)`),
	index("idx_broadcast_recipients_broadcast").using("btree", table.broadcast_id.asc().nullsLast().op("uuid_ops")),
	index("idx_broadcast_recipients_broadcast_status").using("btree", table.broadcast_id.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("text_ops")),
	uniqueIndex("idx_broadcast_recipients_wamid").using("btree", table.whatsapp_message_id.asc().nullsLast().op("text_ops")).where(sql`(whatsapp_message_id IS NOT NULL)`),
	foreignKey({
			columns: [table.broadcast_id],
			foreignColumns: [broadcasts.id],
			name: "broadcast_recipients_broadcast_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.contact_id],
			foreignColumns: [contacts.id],
			name: "broadcast_recipients_contact_id_fkey"
		}).onDelete("set null"),
	pgPolicy("broadcast_recipients_select", { as: "permissive", for: "select", to: ["public"], using: sql`(EXISTS ( SELECT 1
   FROM broadcasts b
  WHERE ((b.id = broadcast_recipients.broadcast_id) AND is_account_member(b.account_id))))` }),
	pgPolicy("broadcast_recipients_modify", { as: "permissive", for: "all", to: ["public"] }),
	check("broadcast_recipients_status_check", sql`status = ANY (ARRAY['pending'::text, 'sent'::text, 'delivered'::text, 'read'::text, 'replied'::text, 'failed'::text])`),
]);

export const flow_nodes = pgTable("flow_nodes", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	flow_id: uuid().notNull(),
	node_key: text().notNull(),
	node_type: text().notNull(),
	config: jsonb().default({}).notNull(),
	position_x: integer().default(0).notNull(),
	position_y: integer().default(0).notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("idx_flow_nodes_flow").using("btree", table.flow_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.flow_id],
			foreignColumns: [flows.id],
			name: "flow_nodes_flow_id_fkey"
		}).onDelete("cascade"),
	unique("flow_nodes_flow_id_node_key_key").on(table.flow_id, table.node_key),
	pgPolicy("flow_nodes_select", { as: "permissive", for: "select", to: ["public"], using: sql`(EXISTS ( SELECT 1
   FROM flows f
  WHERE ((f.id = flow_nodes.flow_id) AND is_account_member(f.account_id))))` }),
	pgPolicy("flow_nodes_modify", { as: "permissive", for: "all", to: ["public"] }),
	check("flow_nodes_node_type_check", sql`node_type = ANY (ARRAY['start'::text, 'send_buttons'::text, 'send_list'::text, 'send_message'::text, 'send_media'::text, 'collect_input'::text, 'condition'::text, 'set_tag'::text, 'handoff'::text, 'http_fetch'::text, 'end'::text])`),
]);

export const message_reactions = pgTable("message_reactions", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	message_id: uuid().notNull(),
	conversation_id: uuid().notNull(),
	actor_type: text().notNull(),
	actor_id: uuid(),
	emoji: text().notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("idx_message_reactions_conversation").using("btree", table.conversation_id.asc().nullsLast().op("uuid_ops")),
	index("idx_message_reactions_message").using("btree", table.message_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.conversation_id],
			foreignColumns: [conversations.id],
			name: "message_reactions_conversation_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.message_id],
			foreignColumns: [messages.id],
			name: "message_reactions_message_id_fkey"
		}).onDelete("cascade"),
	unique("message_reactions_message_id_actor_type_actor_id_key").on(table.message_id, table.actor_type, table.actor_id),
	pgPolicy("message_reactions_select", { as: "permissive", for: "select", to: ["public"], using: sql`(EXISTS ( SELECT 1
   FROM (messages m
     JOIN conversations c ON ((c.id = m.conversation_id)))
  WHERE ((m.id = message_reactions.message_id) AND is_account_member(c.account_id))))` }),
	pgPolicy("message_reactions_modify", { as: "permissive", for: "all", to: ["public"] }),
	check("message_reactions_actor_type_check", sql`actor_type = ANY (ARRAY['customer'::text, 'agent'::text])`),
]);

export const automation_logs = pgTable("automation_logs", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	automation_id: uuid().notNull(),
	user_id: uuid().notNull(),
	contact_id: uuid(),
	trigger_event: text().notNull(),
	steps_executed: jsonb().default([]).notNull(),
	status: text().notNull(),
	error_message: text(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	account_id: uuid().notNull(),
}, (table) => [
	index("idx_automation_logs_account").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	index("idx_automation_logs_automation").using("btree", table.automation_id.asc().nullsLast().op("timestamptz_ops"), table.created_at.desc().nullsFirst().op("timestamptz_ops")),
	index("idx_automation_logs_user").using("btree", table.user_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "automation_logs_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.automation_id],
			foreignColumns: [automations.id],
			name: "automation_logs_automation_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.contact_id],
			foreignColumns: [contacts.id],
			name: "automation_logs_contact_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "automation_logs_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("automation_logs_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	check("automation_logs_status_check", sql`status = ANY (ARRAY['success'::text, 'partial'::text, 'failed'::text])`),
]);

export const automation_pending_executions = pgTable("automation_pending_executions", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	automation_id: uuid().notNull(),
	user_id: uuid().notNull(),
	contact_id: uuid(),
	log_id: uuid(),
	parent_step_id: uuid(),
	branch: text(),
	next_step_position: integer().notNull(),
	context: jsonb().default({}).notNull(),
	status: text().default('pending').notNull(),
	run_at: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	account_id: uuid().notNull(),
}, (table) => [
	index("idx_automation_pending_account").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	index("idx_automation_pending_due").using("btree", table.run_at.asc().nullsLast().op("timestamptz_ops")).where(sql`(status = 'pending'::text)`),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "automation_pending_executions_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.automation_id],
			foreignColumns: [automations.id],
			name: "automation_pending_executions_automation_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.contact_id],
			foreignColumns: [contacts.id],
			name: "automation_pending_executions_contact_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.log_id],
			foreignColumns: [automation_logs.id],
			name: "automation_pending_executions_log_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.parent_step_id],
			foreignColumns: [automation_steps.id],
			name: "automation_pending_executions_parent_step_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "automation_pending_executions_user_id_fkey"
		}).onDelete("cascade"),
	check("automation_pending_executions_branch_check", sql`branch = ANY (ARRAY['yes'::text, 'no'::text])`),
	check("automation_pending_executions_status_check", sql`status = ANY (ARRAY['pending'::text, 'running'::text, 'done'::text, 'failed'::text])`),
]);

export const flows = pgTable("flows", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	user_id: uuid().notNull(),
	name: text().notNull(),
	description: text(),
	status: text().default('draft').notNull(),
	trigger_type: text().notNull(),
	trigger_config: jsonb().default({}).notNull(),
	entry_node_id: text(),
	fallback_policy: jsonb().default({"on_exhaust":"handoff","max_reprompts":2,"on_timeout_hours":24,"on_unknown_reply":"reprompt"}).notNull(),
	execution_count: integer().default(0).notNull(),
	last_executed_at: timestamp({ withTimezone: true, mode: 'string' }),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updated_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	account_id: uuid().notNull(),
}, (table) => [
	index("idx_flows_account").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	index("idx_flows_account_active").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'active'::text)`),
	index("idx_flows_active_trigger").using("btree", table.user_id.asc().nullsLast().op("uuid_ops"), table.trigger_type.asc().nullsLast().op("text_ops")).where(sql`(status = 'active'::text)`),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "flows_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "flows_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("flows_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	pgPolicy("flows_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("flows_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("flows_delete", { as: "permissive", for: "delete", to: ["public"] }),
	check("flows_status_check", sql`status = ANY (ARRAY['draft'::text, 'active'::text, 'archived'::text])`),
	check("flows_trigger_type_check", sql`trigger_type = ANY (ARRAY['keyword'::text, 'first_inbound_message'::text, 'manual'::text])`),
]);

export const accounts = pgTable("accounts", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	name: text().notNull(),
	owner_user_id: uuid().notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updated_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	default_currency: text().default('USD').notNull(),
}, (table) => [
	uniqueIndex("idx_accounts_one_per_owner").using("btree", table.owner_user_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.owner_user_id],
			foreignColumns: [users.id],
			name: "accounts_owner_user_id_fkey"
		}).onDelete("restrict"),
	pgPolicy("accounts_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(id)` }),
	pgPolicy("accounts_update", { as: "permissive", for: "update", to: ["public"] }),
	check("accounts_default_currency_format", sql`default_currency ~ '^[A-Z]{3}$'::text`),
]);

export const flow_run_events = pgTable("flow_run_events", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	flow_run_id: uuid().notNull(),
	event_type: text().notNull(),
	node_key: text(),
	payload: jsonb().default({}).notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("idx_flow_run_events_run_time").using("btree", table.flow_run_id.asc().nullsLast().op("timestamptz_ops"), table.created_at.desc().nullsFirst().op("uuid_ops")),
	index("idx_flow_run_events_run_type").using("btree", table.flow_run_id.asc().nullsLast().op("uuid_ops"), table.event_type.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.flow_run_id],
			foreignColumns: [flow_runs.id],
			name: "flow_run_events_flow_run_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("flow_run_events_select", { as: "permissive", for: "select", to: ["public"], using: sql`(EXISTS ( SELECT 1
   FROM flow_runs r
  WHERE ((r.id = flow_run_events.flow_run_id) AND is_account_member(r.account_id))))` }),
	check("flow_run_events_event_type_check", sql`event_type = ANY (ARRAY['started'::text, 'node_entered'::text, 'message_sent'::text, 'reply_received'::text, 'fallback_fired'::text, 'handoff'::text, 'timeout'::text, 'error'::text, 'completed'::text])`),
]);

export const account_invitations = pgTable("account_invitations", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	account_id: uuid().notNull(),
	token_hash: text().notNull(),
	role: account_role_enum().notNull(),
	created_by_user_id: uuid(),
	label: text(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	expires_at: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
	accepted_at: timestamp({ withTimezone: true, mode: 'string' }),
	accepted_by_user_id: uuid(),
}, (table) => [
	index("idx_account_invitations_account_pending").using("btree", table.account_id.asc().nullsLast().op("timestamptz_ops"), table.expires_at.asc().nullsLast().op("timestamptz_ops")).where(sql`(accepted_at IS NULL)`),
	foreignKey({
			columns: [table.accepted_by_user_id],
			foreignColumns: [users.id],
			name: "account_invitations_accepted_by_user_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "account_invitations_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.created_by_user_id],
			foreignColumns: [users.id],
			name: "account_invitations_created_by_user_id_fkey"
		}).onDelete("set null"),
	unique("account_invitations_token_hash_key").on(table.token_hash),
	pgPolicy("account_invitations_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id, 'admin'::account_role_enum)` }),
	pgPolicy("account_invitations_modify", { as: "permissive", for: "all", to: ["public"] }),
	check("account_invitations_role_check", sql`role <> 'owner'::account_role_enum`),
]);

export const flow_runs = pgTable("flow_runs", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	flow_id: uuid().notNull(),
	user_id: uuid().notNull(),
	contact_id: uuid(),
	conversation_id: uuid(),
	status: text().default('active').notNull(),
	current_node_key: text(),
	last_prompt_message_id: uuid(),
	vars: jsonb().default({}).notNull(),
	reprompt_count: integer().default(0).notNull(),
	started_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	last_advanced_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	ended_at: timestamp({ withTimezone: true, mode: 'string' }),
	end_reason: text(),
	account_id: uuid().notNull(),
}, (table) => [
	index("idx_flow_runs_account").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	index("idx_flow_runs_active_advanced").using("btree", table.last_advanced_at.asc().nullsLast().op("timestamptz_ops")).where(sql`(status = 'active'::text)`),
	index("idx_flow_runs_flow_started").using("btree", table.flow_id.asc().nullsLast().op("timestamptz_ops"), table.started_at.desc().nullsFirst().op("timestamptz_ops")),
	uniqueIndex("idx_one_active_run_per_contact").using("btree", table.account_id.asc().nullsLast().op("uuid_ops"), table.contact_id.asc().nullsLast().op("uuid_ops")).where(sql`(status = 'active'::text)`),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "flow_runs_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.contact_id],
			foreignColumns: [contacts.id],
			name: "flow_runs_contact_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.conversation_id],
			foreignColumns: [conversations.id],
			name: "flow_runs_conversation_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.flow_id],
			foreignColumns: [flows.id],
			name: "flow_runs_flow_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.last_prompt_message_id],
			foreignColumns: [messages.id],
			name: "flow_runs_last_prompt_message_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "flow_runs_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("flow_runs_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	check("flow_runs_status_check", sql`status = ANY (ARRAY['active'::text, 'completed'::text, 'handed_off'::text, 'timed_out'::text, 'paused_by_agent'::text, 'failed'::text])`),
]);

export const member_presence = pgTable("member_presence", {
	user_id: uuid().primaryKey().notNull(),
	account_id: uuid().notNull(),
	status: text().default('online').notNull(),
	last_seen_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("member_presence_account_idx").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "member_presence_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "member_presence_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("member_presence_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	check("member_presence_status_check", sql`status = ANY (ARRAY['online'::text, 'away'::text])`),
]);

export const api_keys = pgTable("api_keys", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	account_id: uuid().notNull(),
	created_by: uuid(),
	name: text().notNull(),
	key_prefix: text().notNull(),
	key_hash: text().notNull(),
	scopes: text().array().default([""]).notNull(),
	last_used_at: timestamp({ withTimezone: true, mode: 'string' }),
	expires_at: timestamp({ withTimezone: true, mode: 'string' }),
	revoked_at: timestamp({ withTimezone: true, mode: 'string' }),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("api_keys_account_id_idx").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	index("api_keys_key_hash_idx").using("btree", table.key_hash.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "api_keys_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.created_by],
			foreignColumns: [users.id],
			name: "api_keys_created_by_fkey"
		}).onDelete("set null"),
	unique("api_keys_key_hash_key").on(table.key_hash),
	pgPolicy("api_keys_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	pgPolicy("api_keys_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("api_keys_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("api_keys_delete", { as: "permissive", for: "delete", to: ["public"] }),
]);

export const notifications = pgTable("notifications", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	account_id: uuid().notNull(),
	user_id: uuid().notNull(),
	type: text().default('conversation_assigned').notNull(),
	conversation_id: uuid(),
	contact_id: uuid(),
	actor_user_id: uuid(),
	title: text().notNull(),
	body: text(),
	read_at: timestamp({ withTimezone: true, mode: 'string' }),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("idx_notifications_user_created").using("btree", table.user_id.asc().nullsLast().op("timestamptz_ops"), table.created_at.desc().nullsFirst().op("timestamptz_ops")),
	index("idx_notifications_user_unread").using("btree", table.user_id.asc().nullsLast().op("uuid_ops")).where(sql`(read_at IS NULL)`),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "notifications_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.actor_user_id],
			foreignColumns: [users.id],
			name: "notifications_actor_user_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.contact_id],
			foreignColumns: [contacts.id],
			name: "notifications_contact_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.conversation_id],
			foreignColumns: [conversations.id],
			name: "notifications_conversation_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "notifications_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("notifications_select", { as: "permissive", for: "select", to: ["public"], using: sql`(auth.uid() = user_id)` }),
	pgPolicy("notifications_update", { as: "permissive", for: "update", to: ["public"] }),
	check("notifications_type_check", sql`type = 'conversation_assigned'::text`),
]);

export const webhook_endpoints = pgTable("webhook_endpoints", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	account_id: uuid().notNull(),
	created_by: uuid(),
	url: text().notNull(),
	secret: text().notNull(),
	events: text().array().default([""]).notNull(),
	is_active: boolean().default(true).notNull(),
	last_delivery_at: timestamp({ withTimezone: true, mode: 'string' }),
	failure_count: integer().default(0).notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("webhook_endpoints_account_id_idx").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "webhook_endpoints_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.created_by],
			foreignColumns: [users.id],
			name: "webhook_endpoints_created_by_fkey"
		}).onDelete("set null"),
	pgPolicy("webhook_endpoints_insert", { as: "permissive", for: "insert", to: ["public"], withCheck: sql`is_account_member(account_id, 'admin'::account_role_enum)`  }),
	pgPolicy("webhook_endpoints_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("webhook_endpoints_delete", { as: "permissive", for: "delete", to: ["public"] }),
	pgPolicy("webhook_endpoints_select", { as: "permissive", for: "select", to: ["public"] }),
]);

export const ai_knowledge_chunks = pgTable("ai_knowledge_chunks", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	document_id: uuid().notNull(),
	account_id: uuid().notNull(),
	chunk_index: integer().default(0).notNull(),
	content: text().notNull(),
	fts: tsvector("fts").generatedAlwaysAs(sql`to_tsvector('simple'::regconfig, content)`),
	embedding: vector({ dimensions: 1536 }),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("ai_knowledge_chunks_account_id_idx").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	index("ai_knowledge_chunks_document_id_idx").using("btree", table.document_id.asc().nullsLast().op("uuid_ops")),
	index("ai_knowledge_chunks_embedding_idx").using("hnsw", table.embedding.asc().nullsLast().op("vector_cosine_ops")),
	index("ai_knowledge_chunks_fts_idx").using("gin", table.fts.asc().nullsLast().op("tsvector_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "ai_knowledge_chunks_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.document_id],
			foreignColumns: [ai_knowledge_documents.id],
			name: "ai_knowledge_chunks_document_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("ai_knowledge_chunks_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	pgPolicy("ai_knowledge_chunks_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("ai_knowledge_chunks_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("ai_knowledge_chunks_delete", { as: "permissive", for: "delete", to: ["public"] }),
]);

export const ai_knowledge_documents = pgTable("ai_knowledge_documents", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	account_id: uuid().notNull(),
	created_by: uuid(),
	title: text().notNull(),
	content: text().notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updated_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("ai_knowledge_documents_account_id_idx").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "ai_knowledge_documents_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.created_by],
			foreignColumns: [users.id],
			name: "ai_knowledge_documents_created_by_fkey"
		}).onDelete("set null"),
	pgPolicy("ai_knowledge_documents_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	pgPolicy("ai_knowledge_documents_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("ai_knowledge_documents_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("ai_knowledge_documents_delete", { as: "permissive", for: "delete", to: ["public"] }),
]);

export const ai_configs = pgTable("ai_configs", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	account_id: uuid().notNull(),
	created_by: uuid(),
	provider: text().notNull(),
	model: text().notNull(),
	api_key: text().notNull(),
	system_prompt: text(),
	is_active: boolean().default(false).notNull(),
	auto_reply_enabled: boolean().default(false).notNull(),
	auto_reply_max_per_conversation: integer().default(3).notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updated_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	embeddings_api_key: text(),
	handoff_agent_id: uuid(),
}, (table) => [
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "ai_configs_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.created_by],
			foreignColumns: [users.id],
			name: "ai_configs_created_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.handoff_agent_id],
			foreignColumns: [users.id],
			name: "ai_configs_handoff_agent_id_fkey"
		}).onDelete("set null"),
	unique("ai_configs_account_id_key").on(table.account_id),
	pgPolicy("ai_configs_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	pgPolicy("ai_configs_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("ai_configs_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("ai_configs_delete", { as: "permissive", for: "delete", to: ["public"] }),
	check("ai_configs_auto_reply_max_per_conversation_check", sql`(auto_reply_max_per_conversation >= 1) AND (auto_reply_max_per_conversation <= 20)`),
	check("ai_configs_provider_check", sql`provider = ANY (ARRAY['openai'::text, 'anthropic'::text])`),
]);

export const ai_usage_log = pgTable("ai_usage_log", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	account_id: uuid().notNull(),
	conversation_id: uuid(),
	mode: text().notNull(),
	provider: text().notNull(),
	model: text().notNull(),
	prompt_tokens: integer().default(0).notNull(),
	completion_tokens: integer().default(0).notNull(),
	total_tokens: integer().default(0).notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("idx_ai_usage_log_account_created").using("btree", table.account_id.asc().nullsLast().op("timestamptz_ops"), table.created_at.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "ai_usage_log_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.conversation_id],
			foreignColumns: [conversations.id],
			name: "ai_usage_log_conversation_id_fkey"
		}).onDelete("set null"),
	pgPolicy("ai_usage_log_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id, 'admin'::account_role_enum)` }),
	check("ai_usage_log_mode_check", sql`mode = ANY (ARRAY['auto_reply'::text, 'draft'::text])`),
	check("ai_usage_log_provider_check", sql`provider = ANY (ARRAY['openai'::text, 'anthropic'::text])`),
]);

export const quick_replies = pgTable("quick_replies", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	account_id: uuid().notNull(),
	user_id: uuid().notNull(),
	title: text().notNull(),
	kind: text().default('text').notNull(),
	content_text: text(),
	interactive_payload: jsonb(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updated_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("idx_quick_replies_account").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "quick_replies_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "quick_replies_user_id_fkey"
		}).onDelete("cascade"),
	pgPolicy("quick_replies_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	pgPolicy("quick_replies_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("quick_replies_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("quick_replies_delete", { as: "permissive", for: "delete", to: ["public"] }),
	check("quick_replies_kind_check", sql`kind = ANY (ARRAY['text'::text, 'interactive'::text])`),
]);

export const messages = pgTable("messages", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	conversation_id: uuid().notNull(),
	sender_type: text().notNull(),
	sender_id: uuid(),
	content_type: text().default('text').notNull(),
	content_text: text(),
	media_url: text(),
	template_name: text(),
	message_id: text(),
	status: text().default('sent').notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	reply_to_message_id: uuid(),
	interactive_reply_id: text(),
	ai_generated: boolean().default(false).notNull(),
	interactive_payload: jsonb(),
	media_type: text(),
	client_request_id: uuid(),
	failure_code: integer(),
	failure_reason: text(),
	admin_document_account_id: uuid(),
	admin_document_key: text(),
	admin_document_fingerprint: text(),
	admin_document_metadata: jsonb(),
	admin_document_state: text(),
	admin_document_media_id: text(),
	admin_document_claim_id: uuid(),
	broadcast_id: uuid(),
}, (table) => [
	uniqueIndex("idx_messages_admin_document_key").using("btree", table.admin_document_account_id.asc().nullsLast().op("text_ops"), table.admin_document_key.asc().nullsLast().op("uuid_ops")).where(sql`(admin_document_key IS NOT NULL)`),
	index("idx_messages_broadcast_id").using("btree", table.broadcast_id.asc().nullsLast().op("uuid_ops")).where(sql`(broadcast_id IS NOT NULL)`),
	index("idx_messages_conversation").using("btree", table.conversation_id.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("idx_messages_conversation_client_request").using("btree", table.conversation_id.asc().nullsLast().op("uuid_ops"), table.client_request_id.asc().nullsLast().op("uuid_ops")).where(sql`(client_request_id IS NOT NULL)`),
	index("idx_messages_conversation_created_id").using("btree", table.conversation_id.asc().nullsLast().op("timestamptz_ops"), table.created_at.desc().nullsFirst().op("uuid_ops"), table.id.desc().nullsFirst().op("timestamptz_ops")),
	uniqueIndex("idx_messages_conversation_message_id").using("btree", table.conversation_id.asc().nullsLast().op("text_ops"), table.message_id.asc().nullsLast().op("uuid_ops")),
	index("idx_messages_conversation_recency").using("btree", table.conversation_id.asc().nullsLast().op("uuid_ops"), table.created_at.desc().nullsLast().op("timestamptz_ops"), table.id.desc().nullsFirst().op("timestamptz_ops")),
	index("idx_messages_message_id").using("btree", table.message_id.asc().nullsLast().op("text_ops")),
	index("idx_messages_reply_to").using("btree", table.reply_to_message_id.asc().nullsLast().op("uuid_ops")).where(sql`(reply_to_message_id IS NOT NULL)`),
	foreignKey({
			columns: [table.admin_document_account_id],
			foreignColumns: [accounts.id],
			name: "messages_admin_document_account_id_fkey"
		}),
	foreignKey({
			columns: [table.broadcast_id],
			foreignColumns: [broadcasts.id],
			name: "messages_broadcast_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.conversation_id],
			foreignColumns: [conversations.id],
			name: "messages_conversation_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.reply_to_message_id],
			foreignColumns: [table.id],
			name: "messages_reply_to_message_id_fkey"
		}).onDelete("set null"),
	pgPolicy("messages_select", { as: "permissive", for: "select", to: ["public"], using: sql`(EXISTS ( SELECT 1
   FROM conversations c
  WHERE ((c.id = messages.conversation_id) AND is_account_member(c.account_id))))` }),
	pgPolicy("messages_modify", { as: "permissive", for: "all", to: ["public"] }),
	check("messages_admin_document_shape", sql`((admin_document_key IS NULL) AND (admin_document_account_id IS NULL) AND (admin_document_fingerprint IS NULL) AND (admin_document_metadata IS NULL) AND (admin_document_state IS NULL) AND (admin_document_media_id IS NULL) AND (admin_document_claim_id IS NULL)) OR COALESCE(((admin_document_account_id IS NOT NULL) AND (admin_document_key ~ '^[0-9a-f]{64}$'::text) AND (admin_document_fingerprint ~ '^[0-9a-f]{64}$'::text) AND (admin_document_state = ANY (ARRAY['reserved'::text, 'accepted'::text, 'unknown'::text])) AND (jsonb_typeof(admin_document_metadata) = 'object'::text) AND (admin_document_metadata ?& ARRAY['kind'::text, 'documentNumber'::text, 'revision'::text, 'recipient'::text, 'pdfSha256'::text, 'filename'::text, 'apiKeyId'::text, 'consentConfirmedAt'::text, 'metaTemplateId'::text, 'language'::text]) AND ((admin_document_metadata - ARRAY['kind'::text, 'documentNumber'::text, 'revision'::text, 'recipient'::text, 'pdfSha256'::text, 'filename'::text, 'apiKeyId'::text, 'consentConfirmedAt'::text, 'metaTemplateId'::text, 'language'::text]) = '{}'::jsonb) AND ((admin_document_metadata ->> 'kind'::text) = ANY (ARRAY['quotation'::text, 'proforma'::text, 'tax'::text])) AND ((length((admin_document_metadata ->> 'documentNumber'::text)) >= 1) AND (length((admin_document_metadata ->> 'documentNumber'::text)) <= 40)) AND ((admin_document_metadata ->> 'recipient'::text) ~ '^\+[1-9][0-9]{7,14}$'::text) AND ((admin_document_metadata ->> 'pdfSha256'::text) ~ '^[0-9a-f]{64}$'::text) AND ((admin_document_metadata ->> 'filename'::text) ~ '^[A-Za-z0-9._-]+\.pdf$'::text) AND (length((admin_document_metadata ->> 'consentConfirmedAt'::text)) > 0) AND ((admin_document_metadata ->> 'metaTemplateId'::text) ~ '^[0-9]{1,40}$'::text) AND ((admin_document_metadata ->> 'language'::text) ~ '^[a-z]{2}(_[A-Z]{2})?$'::text) AND ((admin_document_media_id IS NULL) OR (admin_document_media_id ~ '^[0-9]{1,40}$'::text)) AND ((admin_document_state <> 'accepted'::text) OR ((message_id IS NOT NULL) AND (length(message_id) > 0) AND (admin_document_media_id IS NOT NULL))) AND (content_type = 'template'::text) AND (sender_type = 'agent'::text) AND (media_type = 'application/pdf'::text) AND (media_url = (('/api/document-deliveries/'::text || (id)::text) || '/pdf'::text)) AND (client_request_id IS NULL)), false)`),
	check("messages_content_type_check", sql`content_type = ANY (ARRAY['text'::text, 'image'::text, 'document'::text, 'audio'::text, 'video'::text, 'location'::text, 'template'::text, 'interactive'::text, 'unsupported'::text, 'sticker'::text])`),
	check("messages_sender_type_check", sql`sender_type = ANY (ARRAY['customer'::text, 'agent'::text, 'bot'::text])`),
	check("messages_status_check", sql`status = ANY (ARRAY['sending'::text, 'sent'::text, 'delivered'::text, 'read'::text, 'failed'::text])`),
]);

export const broadcasts = pgTable("broadcasts", {
	id: uuid().default(sql`uuid_generate_v4()`).primaryKey().notNull(),
	user_id: uuid().notNull(),
	name: text().notNull(),
	template_name: text().notNull(),
	template_language: text().default('en_US').notNull(),
	template_variables: jsonb(),
	audience_filter: jsonb(),
	scheduled_at: timestamp({ withTimezone: true, mode: 'string' }),
	status: text().default('draft').notNull(),
	total_recipients: integer().default(0),
	sent_count: integer().default(0),
	delivered_count: integer().default(0),
	read_count: integer().default(0),
	replied_count: integer().default(0),
	failed_count: integer().default(0),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	updated_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow(),
	account_id: uuid().notNull(),
	delivery_locked_at: timestamp({ withTimezone: true, mode: 'string' }),
	whatsapp_config_id: uuid(),
	idempotency_key: text(),
	delivery_paused_at: timestamp({ withTimezone: true, mode: 'string' }),
	delivery_pause_reason: text(),
	message_params: jsonb(),
}, (table) => [
	uniqueIndex("idx_broadcast_account_idempotency").using("btree", table.account_id.asc().nullsLast().op("text_ops"), table.idempotency_key.asc().nullsLast().op("text_ops")).where(sql`(idempotency_key IS NOT NULL)`),
	index("idx_broadcasts_account").using("btree", table.account_id.asc().nullsLast().op("uuid_ops")),
	index("idx_broadcasts_whatsapp_config").using("btree", table.whatsapp_config_id.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.account_id],
			foreignColumns: [accounts.id],
			name: "broadcasts_account_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.user_id],
			foreignColumns: [users.id],
			name: "broadcasts_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.whatsapp_config_id],
			foreignColumns: [whatsapp_config.id],
			name: "broadcasts_whatsapp_config_id_fkey"
		}).onDelete("restrict"),
	pgPolicy("broadcasts_select", { as: "permissive", for: "select", to: ["public"], using: sql`is_account_member(account_id)` }),
	pgPolicy("broadcasts_insert", { as: "permissive", for: "insert", to: ["public"] }),
	pgPolicy("broadcasts_update", { as: "permissive", for: "update", to: ["public"] }),
	pgPolicy("broadcasts_delete", { as: "permissive", for: "delete", to: ["public"] }),
	check("broadcasts_status_check", sql`status = ANY (ARRAY['draft'::text, 'scheduled'::text, 'sending'::text, 'sent'::text, 'failed'::text])`),
]);

export const razorpay_webhook_events = pgTable("razorpay_webhook_events", {
	event_id: text().primaryKey().notNull(),
	event_type: text().notNull(),
	status: text().default('processing').notNull(),
	created_at: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	processed_at: timestamp({ withTimezone: true, mode: 'string' }),
}, (table) => [
	check("razorpay_webhook_events_status_check", sql`status = ANY (ARRAY['processing'::text, 'processed'::text])`),
]);
