import type { WorkspacePermission } from '@/lib/auth/permissions'

// Steps run with the service role, so each one needs the permission its author
// would need to do the same by hand.
const STEP_PERMISSION: Record<string, WorkspacePermission> = {
  send_message: 'conversations.write',
  send_buttons: 'conversations.write',
  send_list: 'conversations.write',
  send_template: 'conversations.write',
  assign_conversation: 'conversations.write',
  close_conversation: 'conversations.write',
  add_tag: 'contacts.write',
  remove_tag: 'contacts.write',
  update_contact_field: 'contacts.write',
  create_deal: 'pipeline.write',
  assign_deal: 'pipeline.write',
}

export function stepPermission(stepType: string): WorkspacePermission | undefined {
  return STEP_PERMISSION[stepType]
}
