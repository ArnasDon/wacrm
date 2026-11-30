import { relations } from "drizzle-orm/relations";
import { accounts, whatsapp_config, usersInAuth, profiles, tags, contacts, contact_tags, custom_fields, contact_notes, conversations, contact_custom_values, pipelines, deals, pipeline_stages, message_templates, automations, automation_steps, broadcasts, broadcast_recipients, flows, flow_nodes, message_reactions, messages, automation_logs, automation_pending_executions, flow_runs, flow_run_events, account_invitations, member_presence, api_keys, notifications, webhook_endpoints, ai_knowledge_chunks, ai_knowledge_documents, ai_configs, ai_usage_log, quick_replies } from "./schema";

export const whatsapp_configRelations = relations(whatsapp_config, ({one, many}) => ({
	account: one(accounts, {
		fields: [whatsapp_config.account_id],
		references: [accounts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [whatsapp_config.user_id],
		references: [usersInAuth.id]
	}),
	contacts: many(contacts),
	conversations: many(conversations),
	message_templates: many(message_templates),
	broadcasts: many(broadcasts),
}));

export const accountsRelations = relations(accounts, ({one, many}) => ({
	whatsapp_configs: many(whatsapp_config),
	profiles: many(profiles),
	tags: many(tags),
	contacts: many(contacts),
	custom_fields: many(custom_fields),
	contact_notes: many(contact_notes),
	conversations: many(conversations),
	pipelines: many(pipelines),
	deals: many(deals),
	message_templates: many(message_templates),
	automations: many(automations),
	automation_logs: many(automation_logs),
	automation_pending_executions: many(automation_pending_executions),
	flows: many(flows),
	usersInAuth: one(usersInAuth, {
		fields: [accounts.owner_user_id],
		references: [usersInAuth.id]
	}),
	account_invitations: many(account_invitations),
	flow_runs: many(flow_runs),
	member_presences: many(member_presence),
	api_keys: many(api_keys),
	notifications: many(notifications),
	webhook_endpoints: many(webhook_endpoints),
	ai_knowledge_chunks: many(ai_knowledge_chunks),
	ai_knowledge_documents: many(ai_knowledge_documents),
	ai_configs: many(ai_configs),
	ai_usage_logs: many(ai_usage_log),
	quick_replies: many(quick_replies),
	messages: many(messages),
	broadcasts: many(broadcasts),
}));

export const usersInAuthRelations = relations(usersInAuth, ({many}) => ({
	whatsapp_configs: many(whatsapp_config),
	profiles: many(profiles),
	tags: many(tags),
	contacts: many(contacts),
	custom_fields: many(custom_fields),
	contact_notes: many(contact_notes),
	conversations: many(conversations),
	pipelines: many(pipelines),
	deals: many(deals),
	message_templates: many(message_templates),
	automations: many(automations),
	automation_logs: many(automation_logs),
	automation_pending_executions: many(automation_pending_executions),
	flows: many(flows),
	accounts: many(accounts),
	account_invitations_accepted_by_user_id: many(account_invitations, {
		relationName: "account_invitations_accepted_by_user_id_usersInAuth_id"
	}),
	account_invitations_created_by_user_id: many(account_invitations, {
		relationName: "account_invitations_created_by_user_id_usersInAuth_id"
	}),
	flow_runs: many(flow_runs),
	member_presences: many(member_presence),
	api_keys: many(api_keys),
	notifications_actor_user_id: many(notifications, {
		relationName: "notifications_actor_user_id_usersInAuth_id"
	}),
	notifications_user_id: many(notifications, {
		relationName: "notifications_user_id_usersInAuth_id"
	}),
	webhook_endpoints: many(webhook_endpoints),
	ai_knowledge_documents: many(ai_knowledge_documents),
	ai_configs_created_by: many(ai_configs, {
		relationName: "ai_configs_created_by_usersInAuth_id"
	}),
	ai_configs_handoff_agent_id: many(ai_configs, {
		relationName: "ai_configs_handoff_agent_id_usersInAuth_id"
	}),
	quick_replies: many(quick_replies),
	broadcasts: many(broadcasts),
}));

export const profilesRelations = relations(profiles, ({one, many}) => ({
	account: one(accounts, {
		fields: [profiles.account_id],
		references: [accounts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [profiles.user_id],
		references: [usersInAuth.id]
	}),
	deals: many(deals),
}));

export const tagsRelations = relations(tags, ({one, many}) => ({
	account: one(accounts, {
		fields: [tags.account_id],
		references: [accounts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [tags.user_id],
		references: [usersInAuth.id]
	}),
	contact_tags: many(contact_tags),
}));

export const contactsRelations = relations(contacts, ({one, many}) => ({
	account: one(accounts, {
		fields: [contacts.account_id],
		references: [accounts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [contacts.user_id],
		references: [usersInAuth.id]
	}),
	whatsapp_config: one(whatsapp_config, {
		fields: [contacts.whatsapp_config_id],
		references: [whatsapp_config.id]
	}),
	contact_tags: many(contact_tags),
	contact_notes: many(contact_notes),
	conversations: many(conversations),
	contact_custom_values: many(contact_custom_values),
	deals: many(deals),
	broadcast_recipients: many(broadcast_recipients),
	automation_logs: many(automation_logs),
	automation_pending_executions: many(automation_pending_executions),
	flow_runs: many(flow_runs),
	notifications: many(notifications),
}));

export const contact_tagsRelations = relations(contact_tags, ({one}) => ({
	contact: one(contacts, {
		fields: [contact_tags.contact_id],
		references: [contacts.id]
	}),
	tag: one(tags, {
		fields: [contact_tags.tag_id],
		references: [tags.id]
	}),
}));

export const custom_fieldsRelations = relations(custom_fields, ({one, many}) => ({
	account: one(accounts, {
		fields: [custom_fields.account_id],
		references: [accounts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [custom_fields.user_id],
		references: [usersInAuth.id]
	}),
	contact_custom_values: many(contact_custom_values),
}));

export const contact_notesRelations = relations(contact_notes, ({one}) => ({
	account: one(accounts, {
		fields: [contact_notes.account_id],
		references: [accounts.id]
	}),
	contact: one(contacts, {
		fields: [contact_notes.contact_id],
		references: [contacts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [contact_notes.user_id],
		references: [usersInAuth.id]
	}),
}));

export const conversationsRelations = relations(conversations, ({one, many}) => ({
	account: one(accounts, {
		fields: [conversations.account_id],
		references: [accounts.id]
	}),
	contact: one(contacts, {
		fields: [conversations.contact_id],
		references: [contacts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [conversations.user_id],
		references: [usersInAuth.id]
	}),
	whatsapp_config: one(whatsapp_config, {
		fields: [conversations.whatsapp_config_id],
		references: [whatsapp_config.id]
	}),
	deals: many(deals),
	message_reactions: many(message_reactions),
	flow_runs: many(flow_runs),
	notifications: many(notifications),
	ai_usage_logs: many(ai_usage_log),
	messages: many(messages),
}));

export const contact_custom_valuesRelations = relations(contact_custom_values, ({one}) => ({
	contact: one(contacts, {
		fields: [contact_custom_values.contact_id],
		references: [contacts.id]
	}),
	custom_field: one(custom_fields, {
		fields: [contact_custom_values.custom_field_id],
		references: [custom_fields.id]
	}),
}));

export const pipelinesRelations = relations(pipelines, ({one, many}) => ({
	account: one(accounts, {
		fields: [pipelines.account_id],
		references: [accounts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [pipelines.user_id],
		references: [usersInAuth.id]
	}),
	deals: many(deals),
	pipeline_stages: many(pipeline_stages),
}));

export const dealsRelations = relations(deals, ({one}) => ({
	account: one(accounts, {
		fields: [deals.account_id],
		references: [accounts.id]
	}),
	profile: one(profiles, {
		fields: [deals.assigned_to],
		references: [profiles.id]
	}),
	contact: one(contacts, {
		fields: [deals.contact_id],
		references: [contacts.id]
	}),
	conversation: one(conversations, {
		fields: [deals.conversation_id],
		references: [conversations.id]
	}),
	pipeline: one(pipelines, {
		fields: [deals.pipeline_id],
		references: [pipelines.id]
	}),
	pipeline_stage: one(pipeline_stages, {
		fields: [deals.stage_id],
		references: [pipeline_stages.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [deals.user_id],
		references: [usersInAuth.id]
	}),
}));

export const pipeline_stagesRelations = relations(pipeline_stages, ({one, many}) => ({
	deals: many(deals),
	pipeline: one(pipelines, {
		fields: [pipeline_stages.pipeline_id],
		references: [pipelines.id]
	}),
}));

export const message_templatesRelations = relations(message_templates, ({one}) => ({
	account: one(accounts, {
		fields: [message_templates.account_id],
		references: [accounts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [message_templates.user_id],
		references: [usersInAuth.id]
	}),
	whatsapp_config: one(whatsapp_config, {
		fields: [message_templates.whatsapp_config_id],
		references: [whatsapp_config.id]
	}),
}));

export const automation_stepsRelations = relations(automation_steps, ({one, many}) => ({
	automation: one(automations, {
		fields: [automation_steps.automation_id],
		references: [automations.id]
	}),
	automation_step: one(automation_steps, {
		fields: [automation_steps.parent_step_id],
		references: [automation_steps.id],
		relationName: "automation_steps_parent_step_id_automation_steps_id"
	}),
	automation_steps: many(automation_steps, {
		relationName: "automation_steps_parent_step_id_automation_steps_id"
	}),
	automation_pending_executions: many(automation_pending_executions),
}));

export const automationsRelations = relations(automations, ({one, many}) => ({
	automation_steps: many(automation_steps),
	account: one(accounts, {
		fields: [automations.account_id],
		references: [accounts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [automations.user_id],
		references: [usersInAuth.id]
	}),
	automation_logs: many(automation_logs),
	automation_pending_executions: many(automation_pending_executions),
}));

export const broadcast_recipientsRelations = relations(broadcast_recipients, ({one}) => ({
	broadcast: one(broadcasts, {
		fields: [broadcast_recipients.broadcast_id],
		references: [broadcasts.id]
	}),
	contact: one(contacts, {
		fields: [broadcast_recipients.contact_id],
		references: [contacts.id]
	}),
}));

export const broadcastsRelations = relations(broadcasts, ({one, many}) => ({
	broadcast_recipients: many(broadcast_recipients),
	messages: many(messages),
	account: one(accounts, {
		fields: [broadcasts.account_id],
		references: [accounts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [broadcasts.user_id],
		references: [usersInAuth.id]
	}),
	whatsapp_config: one(whatsapp_config, {
		fields: [broadcasts.whatsapp_config_id],
		references: [whatsapp_config.id]
	}),
}));

export const flow_nodesRelations = relations(flow_nodes, ({one}) => ({
	flow: one(flows, {
		fields: [flow_nodes.flow_id],
		references: [flows.id]
	}),
}));

export const flowsRelations = relations(flows, ({one, many}) => ({
	flow_nodes: many(flow_nodes),
	account: one(accounts, {
		fields: [flows.account_id],
		references: [accounts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [flows.user_id],
		references: [usersInAuth.id]
	}),
	flow_runs: many(flow_runs),
}));

export const message_reactionsRelations = relations(message_reactions, ({one}) => ({
	conversation: one(conversations, {
		fields: [message_reactions.conversation_id],
		references: [conversations.id]
	}),
	message: one(messages, {
		fields: [message_reactions.message_id],
		references: [messages.id]
	}),
}));

export const messagesRelations = relations(messages, ({one, many}) => ({
	message_reactions: many(message_reactions),
	flow_runs: many(flow_runs),
	account: one(accounts, {
		fields: [messages.admin_document_account_id],
		references: [accounts.id]
	}),
	broadcast: one(broadcasts, {
		fields: [messages.broadcast_id],
		references: [broadcasts.id]
	}),
	conversation: one(conversations, {
		fields: [messages.conversation_id],
		references: [conversations.id]
	}),
	message: one(messages, {
		fields: [messages.reply_to_message_id],
		references: [messages.id],
		relationName: "messages_reply_to_message_id_messages_id"
	}),
	messages: many(messages, {
		relationName: "messages_reply_to_message_id_messages_id"
	}),
}));

export const automation_logsRelations = relations(automation_logs, ({one, many}) => ({
	account: one(accounts, {
		fields: [automation_logs.account_id],
		references: [accounts.id]
	}),
	automation: one(automations, {
		fields: [automation_logs.automation_id],
		references: [automations.id]
	}),
	contact: one(contacts, {
		fields: [automation_logs.contact_id],
		references: [contacts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [automation_logs.user_id],
		references: [usersInAuth.id]
	}),
	automation_pending_executions: many(automation_pending_executions),
}));

export const automation_pending_executionsRelations = relations(automation_pending_executions, ({one}) => ({
	account: one(accounts, {
		fields: [automation_pending_executions.account_id],
		references: [accounts.id]
	}),
	automation: one(automations, {
		fields: [automation_pending_executions.automation_id],
		references: [automations.id]
	}),
	contact: one(contacts, {
		fields: [automation_pending_executions.contact_id],
		references: [contacts.id]
	}),
	automation_log: one(automation_logs, {
		fields: [automation_pending_executions.log_id],
		references: [automation_logs.id]
	}),
	automation_step: one(automation_steps, {
		fields: [automation_pending_executions.parent_step_id],
		references: [automation_steps.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [automation_pending_executions.user_id],
		references: [usersInAuth.id]
	}),
}));

export const flow_run_eventsRelations = relations(flow_run_events, ({one}) => ({
	flow_run: one(flow_runs, {
		fields: [flow_run_events.flow_run_id],
		references: [flow_runs.id]
	}),
}));

export const flow_runsRelations = relations(flow_runs, ({one, many}) => ({
	flow_run_events: many(flow_run_events),
	account: one(accounts, {
		fields: [flow_runs.account_id],
		references: [accounts.id]
	}),
	contact: one(contacts, {
		fields: [flow_runs.contact_id],
		references: [contacts.id]
	}),
	conversation: one(conversations, {
		fields: [flow_runs.conversation_id],
		references: [conversations.id]
	}),
	flow: one(flows, {
		fields: [flow_runs.flow_id],
		references: [flows.id]
	}),
	message: one(messages, {
		fields: [flow_runs.last_prompt_message_id],
		references: [messages.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [flow_runs.user_id],
		references: [usersInAuth.id]
	}),
}));

export const account_invitationsRelations = relations(account_invitations, ({one}) => ({
	usersInAuth_accepted_by_user_id: one(usersInAuth, {
		fields: [account_invitations.accepted_by_user_id],
		references: [usersInAuth.id],
		relationName: "account_invitations_accepted_by_user_id_usersInAuth_id"
	}),
	account: one(accounts, {
		fields: [account_invitations.account_id],
		references: [accounts.id]
	}),
	usersInAuth_created_by_user_id: one(usersInAuth, {
		fields: [account_invitations.created_by_user_id],
		references: [usersInAuth.id],
		relationName: "account_invitations_created_by_user_id_usersInAuth_id"
	}),
}));

export const member_presenceRelations = relations(member_presence, ({one}) => ({
	account: one(accounts, {
		fields: [member_presence.account_id],
		references: [accounts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [member_presence.user_id],
		references: [usersInAuth.id]
	}),
}));

export const api_keysRelations = relations(api_keys, ({one}) => ({
	account: one(accounts, {
		fields: [api_keys.account_id],
		references: [accounts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [api_keys.created_by],
		references: [usersInAuth.id]
	}),
}));

export const notificationsRelations = relations(notifications, ({one}) => ({
	account: one(accounts, {
		fields: [notifications.account_id],
		references: [accounts.id]
	}),
	usersInAuth_actor_user_id: one(usersInAuth, {
		fields: [notifications.actor_user_id],
		references: [usersInAuth.id],
		relationName: "notifications_actor_user_id_usersInAuth_id"
	}),
	contact: one(contacts, {
		fields: [notifications.contact_id],
		references: [contacts.id]
	}),
	conversation: one(conversations, {
		fields: [notifications.conversation_id],
		references: [conversations.id]
	}),
	usersInAuth_user_id: one(usersInAuth, {
		fields: [notifications.user_id],
		references: [usersInAuth.id],
		relationName: "notifications_user_id_usersInAuth_id"
	}),
}));

export const webhook_endpointsRelations = relations(webhook_endpoints, ({one}) => ({
	account: one(accounts, {
		fields: [webhook_endpoints.account_id],
		references: [accounts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [webhook_endpoints.created_by],
		references: [usersInAuth.id]
	}),
}));

export const ai_knowledge_chunksRelations = relations(ai_knowledge_chunks, ({one}) => ({
	account: one(accounts, {
		fields: [ai_knowledge_chunks.account_id],
		references: [accounts.id]
	}),
	ai_knowledge_document: one(ai_knowledge_documents, {
		fields: [ai_knowledge_chunks.document_id],
		references: [ai_knowledge_documents.id]
	}),
}));

export const ai_knowledge_documentsRelations = relations(ai_knowledge_documents, ({one, many}) => ({
	ai_knowledge_chunks: many(ai_knowledge_chunks),
	account: one(accounts, {
		fields: [ai_knowledge_documents.account_id],
		references: [accounts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [ai_knowledge_documents.created_by],
		references: [usersInAuth.id]
	}),
}));

export const ai_configsRelations = relations(ai_configs, ({one}) => ({
	account: one(accounts, {
		fields: [ai_configs.account_id],
		references: [accounts.id]
	}),
	usersInAuth_created_by: one(usersInAuth, {
		fields: [ai_configs.created_by],
		references: [usersInAuth.id],
		relationName: "ai_configs_created_by_usersInAuth_id"
	}),
	usersInAuth_handoff_agent_id: one(usersInAuth, {
		fields: [ai_configs.handoff_agent_id],
		references: [usersInAuth.id],
		relationName: "ai_configs_handoff_agent_id_usersInAuth_id"
	}),
}));

export const ai_usage_logRelations = relations(ai_usage_log, ({one}) => ({
	account: one(accounts, {
		fields: [ai_usage_log.account_id],
		references: [accounts.id]
	}),
	conversation: one(conversations, {
		fields: [ai_usage_log.conversation_id],
		references: [conversations.id]
	}),
}));

export const quick_repliesRelations = relations(quick_replies, ({one}) => ({
	account: one(accounts, {
		fields: [quick_replies.account_id],
		references: [accounts.id]
	}),
	usersInAuth: one(usersInAuth, {
		fields: [quick_replies.user_id],
		references: [usersInAuth.id]
	}),
}));