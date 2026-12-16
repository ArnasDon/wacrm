export const MAX_AUTO_REPLIES_PER_CONVERSATION = 50
export const MAX_AI_CONTEXT_MESSAGES = 200

export interface AiAccountSettings {
  autoReplyMaxPerConversation: number
  autoReplyUnlimited: boolean
  autoReplyResetHours: number
  autoReplyResumeIdle: boolean
  commercialMemoryDays: number
  contextMessages: number
  replyReadImages: boolean
  replyReadPdfs: boolean
  summaryReadImages: boolean
  summaryReadPdfs: boolean
  summaryOnClose: boolean
  summaryDailyEnabled: boolean
  summaryDailyTime: string
  summaryTimeZone: string
}

export const DEFAULT_AI_ACCOUNT_SETTINGS: AiAccountSettings = {
  autoReplyMaxPerConversation: 50,
  autoReplyUnlimited: false,
  autoReplyResetHours: 24,
  autoReplyResumeIdle: true,
  commercialMemoryDays: 180,
  contextMessages: 20,
  replyReadImages: true,
  replyReadPdfs: false,
  summaryReadImages: true,
  summaryReadPdfs: true,
  summaryOnClose: false,
  summaryDailyEnabled: false,
  summaryDailyTime: '00:00',
  summaryTimeZone: 'UTC',
}

export const AI_ACCOUNT_SETTINGS_COLUMNS =
  'auto_reply_max_per_conversation, auto_reply_unlimited, auto_reply_reset_hours, auto_reply_resume_idle, commercial_memory_days, context_messages, reply_read_images, reply_read_pdfs, summary_read_images, summary_read_pdfs, summary_on_close, summary_daily_enabled, summary_daily_time, summary_time_zone'

export interface AiAccountSettingsRow {
  auto_reply_max_per_conversation: number
  auto_reply_unlimited: boolean
  auto_reply_reset_hours: number
  auto_reply_resume_idle: boolean
  commercial_memory_days: number
  context_messages: number
  reply_read_images: boolean
  reply_read_pdfs: boolean
  summary_read_images: boolean
  summary_read_pdfs: boolean
  summary_on_close: boolean
  summary_daily_enabled: boolean
  summary_daily_time: string
  summary_time_zone: string
}

export function readAiAccountSettings(row: Partial<AiAccountSettingsRow>): AiAccountSettings {
  const defaults = DEFAULT_AI_ACCOUNT_SETTINGS

  return {
    autoReplyMaxPerConversation:
      row.auto_reply_max_per_conversation ?? defaults.autoReplyMaxPerConversation,
    autoReplyUnlimited: row.auto_reply_unlimited ?? defaults.autoReplyUnlimited,
    autoReplyResetHours: row.auto_reply_reset_hours ?? defaults.autoReplyResetHours,
    autoReplyResumeIdle: row.auto_reply_resume_idle ?? defaults.autoReplyResumeIdle,
    commercialMemoryDays: row.commercial_memory_days ?? defaults.commercialMemoryDays,
    contextMessages: row.context_messages ?? defaults.contextMessages,
    replyReadImages: row.reply_read_images ?? defaults.replyReadImages,
    replyReadPdfs: row.reply_read_pdfs ?? defaults.replyReadPdfs,
    summaryReadImages: row.summary_read_images ?? defaults.summaryReadImages,
    summaryReadPdfs: row.summary_read_pdfs ?? defaults.summaryReadPdfs,
    summaryOnClose: row.summary_on_close ?? defaults.summaryOnClose,
    summaryDailyEnabled: row.summary_daily_enabled ?? defaults.summaryDailyEnabled,
    summaryDailyTime: row.summary_daily_time?.slice(0, 5) ?? defaults.summaryDailyTime,
    summaryTimeZone: row.summary_time_zone ?? defaults.summaryTimeZone,
  }
}

export function isAiSummaryTimeZone(value: string): boolean {
  // DateTimeFormat also accepts numeric offsets on some runtimes. Named
  // zones keep the schedule at the chosen local hour when offsets change.
  if (!/^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/.test(value)) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return true
  } catch {
    return false
  }
}
