export type ConversationChannel = 'whatsapp' | 'website'

export interface WebsiteSite {
  id: string
  account_id: string
  name: string
  created_by?: string | null
  created_at: string
  updated_at: string
}

export type WidgetReplyMode = 'ai_only' | 'human_only' | 'hybrid'

export interface WebsiteWidget {
  id: string
  account_id: string
  site_id: string
  public_id: string
  name: string
  is_active: boolean
  allowed_origins: string[]
  brand_name?: string | null
  brand_color: string
  logo_url?: string | null
  welcome_message: string
  consent_notice?: string | null
  languages: string[]
  primary_language?: string
  business_hours?: Record<string, unknown> | null
  ai_enabled: boolean
  reply_mode?: WidgetReplyMode
  suggested_questions?: string[]
  contact_fields?: string[]
  offline_message?: string | null
  flow_id?: string | null
  human_routing: 'unassigned' | 'round_robin'
  continue_whatsapp_enabled: boolean
  created_by?: string | null
  created_at: string
  updated_at: string
  site?: WebsiteSite
}

export interface PublicWidgetConfig {
  publicId: string
  name: string
  brandName: string | null
  brandColor: string
  logoUrl: string | null
  welcomeMessage: string
  consentNotice: string | null
  languages: string[]
  primaryLanguage: string
  suggestedQuestions: string[]
  replyMode: WidgetReplyMode
  continueWhatsappEnabled: boolean
  contactFields: string[]
  offlineMessage: string | null
  /** Any teammate actively using DaniConnect (Inbox/dashboard). */
  agentsOnline: boolean
}

export interface WidgetSessionClaims {
  sid: string // session id
  wid: string // widget id
  aid: string // account id
  cid: string // conversation id
  exp: number // unix seconds
}
