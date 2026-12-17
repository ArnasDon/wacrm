// Generado por `pnpm gen:types` (scripts/dev/gen-db-types.mjs) desde la base local
// migrada. No se edita a mano: tras una migracion, vuelve a generarlo. Una prueba
// `db` falla si no esta al dia.

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  public: {
    Tables: {
      account_invitations: {
        Row: {
          id: string
          account_id: string
          token_hash: string
          role: Database["public"]["Enums"]["account_role_enum"]
          created_by_user_id: string | null
          label: string | null
          created_at: string
          expires_at: string
          accepted_at: string | null
          accepted_by_user_id: string | null
        }
        Insert: {
          id?: string
          account_id: string
          token_hash: string
          role: Database["public"]["Enums"]["account_role_enum"]
          created_by_user_id?: string | null
          label?: string | null
          created_at?: string
          expires_at: string
          accepted_at?: string | null
          accepted_by_user_id?: string | null
        }
        Update: {
          id?: string
          account_id?: string
          token_hash?: string
          role?: Database["public"]["Enums"]["account_role_enum"]
          created_by_user_id?: string | null
          label?: string | null
          created_at?: string
          expires_at?: string
          accepted_at?: string | null
          accepted_by_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "account_invitations_accepted_by_user_id_fkey"
            columns: ["accepted_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_invitations_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_invitations_created_by_user_id_fkey"
            columns: ["created_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      account_job_settings: {
        Row: {
          account_id: string
          queue_enabled: boolean
          updated_at: string
        }
        Insert: {
          account_id: string
          queue_enabled?: boolean
          updated_at?: string
        }
        Update: {
          account_id?: string
          queue_enabled?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_job_settings_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          }
        ]
      }
      accounts: {
        Row: {
          id: string
          name: string
          owner_user_id: string
          created_at: string
          updated_at: string
          default_currency: string
          brand_name: string | null
          logo_url: string | null
          brand_display_mode: string | null
          brand_logo_size: string | null
          theme: string
          mode: string
          timezone: string
        }
        Insert: {
          id?: string
          name: string
          owner_user_id: string
          created_at?: string
          updated_at?: string
          default_currency?: string
          brand_name?: string | null
          logo_url?: string | null
          brand_display_mode?: string | null
          brand_logo_size?: string | null
          theme?: string
          mode?: string
          timezone?: string
        }
        Update: {
          id?: string
          name?: string
          owner_user_id?: string
          created_at?: string
          updated_at?: string
          default_currency?: string
          brand_name?: string | null
          logo_url?: string | null
          brand_display_mode?: string | null
          brand_logo_size?: string | null
          theme?: string
          mode?: string
          timezone?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounts_owner_user_id_fkey"
            columns: ["owner_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      ad_accounts: {
        Row: {
          id: string
          account_id: string
          platform: string
          external_id: string
          name: string
          currency: string
          access_token_encrypted: string | null
          token_expires_at: string | null
          status: string
          last_error: string | null
          last_synced_at: string | null
          created_by: string | null
          created_at: string
          updated_at: string
          timezone: string | null
        }
        Insert: {
          id?: string
          account_id: string
          platform: string
          external_id: string
          name: string
          currency?: string
          access_token_encrypted?: string | null
          token_expires_at?: string | null
          status?: string
          last_error?: string | null
          last_synced_at?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
          timezone?: string | null
        }
        Update: {
          id?: string
          account_id?: string
          platform?: string
          external_id?: string
          name?: string
          currency?: string
          access_token_encrypted?: string | null
          token_expires_at?: string | null
          status?: string
          last_error?: string | null
          last_synced_at?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
          timezone?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ad_accounts_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_accounts_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      ad_campaigns: {
        Row: {
          id: string
          account_id: string
          ad_account_id: string
          external_id: string
          name: string
          objective: string | null
          effective_status: string | null
          daily_budget: number | null
          currency: string
          is_manual: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          account_id: string
          ad_account_id: string
          external_id: string
          name: string
          objective?: string | null
          effective_status?: string | null
          daily_budget?: number | null
          currency?: string
          is_manual?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          account_id?: string
          ad_account_id?: string
          external_id?: string
          name?: string
          objective?: string | null
          effective_status?: string | null
          daily_budget?: number | null
          currency?: string
          is_manual?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ad_campaigns_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_campaigns_ad_account_id_fkey"
            columns: ["ad_account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          }
        ]
      }
      ad_entities: {
        Row: {
          id: string
          account_id: string
          ad_account_id: string
          ad_id: string
          ad_name: string | null
          adset_id: string | null
          adset_name: string | null
          campaign_id: string | null
          last_error: string | null
          resolved_at: string | null
          created_at: string
          attempts: number
          last_attempt_at: string | null
        }
        Insert: {
          id?: string
          account_id: string
          ad_account_id: string
          ad_id: string
          ad_name?: string | null
          adset_id?: string | null
          adset_name?: string | null
          campaign_id?: string | null
          last_error?: string | null
          resolved_at?: string | null
          created_at?: string
          attempts?: number
          last_attempt_at?: string | null
        }
        Update: {
          id?: string
          account_id?: string
          ad_account_id?: string
          ad_id?: string
          ad_name?: string | null
          adset_id?: string | null
          adset_name?: string | null
          campaign_id?: string | null
          last_error?: string | null
          resolved_at?: string | null
          created_at?: string
          attempts?: number
          last_attempt_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ad_entities_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_entities_ad_account_id_fkey"
            columns: ["ad_account_id"]
            isOneToOne: false
            referencedRelation: "ad_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_entities_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "ad_campaigns"
            referencedColumns: ["id"]
          }
        ]
      }
      ad_metrics_daily: {
        Row: {
          id: string
          account_id: string
          campaign_id: string
          date: string
          spend: number
          impressions: number
          clicks: number
          messaging_started: number | null
          currency: string
          origin: string
          raw: Json | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          account_id: string
          campaign_id: string
          date: string
          spend?: number
          impressions?: number
          clicks?: number
          messaging_started?: number | null
          currency?: string
          origin?: string
          raw?: Json | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          account_id?: string
          campaign_id?: string
          date?: string
          spend?: number
          impressions?: number
          clicks?: number
          messaging_started?: number | null
          currency?: string
          origin?: string
          raw?: Json | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ad_metrics_daily_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_metrics_daily_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "ad_campaigns"
            referencedColumns: ["id"]
          }
        ]
      }
      ai_configs: {
        Row: {
          id: string
          account_id: string
          created_by: string | null
          provider: string
          model: string
          api_key: string
          system_prompt: string | null
          is_active: boolean
          auto_reply_enabled: boolean
          auto_reply_max_per_conversation: number
          created_at: string
          updated_at: string
          embeddings_api_key: string | null
          handoff_agent_id: string | null
          context_messages: number
          reply_read_images: boolean
          reply_read_pdfs: boolean
          summary_read_images: boolean
          summary_read_pdfs: boolean
          summary_on_close: boolean
          summary_daily_enabled: boolean
          summary_daily_time: string
          summary_time_zone: string
          auto_reply_unlimited: boolean
          auto_reply_reset_hours: number
          auto_reply_resume_idle: boolean
          commercial_memory_days: number
        }
        Insert: {
          id?: string
          account_id: string
          created_by?: string | null
          provider: string
          model: string
          api_key: string
          system_prompt?: string | null
          is_active?: boolean
          auto_reply_enabled?: boolean
          auto_reply_max_per_conversation?: number
          created_at?: string
          updated_at?: string
          embeddings_api_key?: string | null
          handoff_agent_id?: string | null
          context_messages?: number
          reply_read_images?: boolean
          reply_read_pdfs?: boolean
          summary_read_images?: boolean
          summary_read_pdfs?: boolean
          summary_on_close?: boolean
          summary_daily_enabled?: boolean
          summary_daily_time?: string
          summary_time_zone?: string
          auto_reply_unlimited?: boolean
          auto_reply_reset_hours?: number
          auto_reply_resume_idle?: boolean
          commercial_memory_days?: number
        }
        Update: {
          id?: string
          account_id?: string
          created_by?: string | null
          provider?: string
          model?: string
          api_key?: string
          system_prompt?: string | null
          is_active?: boolean
          auto_reply_enabled?: boolean
          auto_reply_max_per_conversation?: number
          created_at?: string
          updated_at?: string
          embeddings_api_key?: string | null
          handoff_agent_id?: string | null
          context_messages?: number
          reply_read_images?: boolean
          reply_read_pdfs?: boolean
          summary_read_images?: boolean
          summary_read_pdfs?: boolean
          summary_on_close?: boolean
          summary_daily_enabled?: boolean
          summary_daily_time?: string
          summary_time_zone?: string
          auto_reply_unlimited?: boolean
          auto_reply_reset_hours?: number
          auto_reply_resume_idle?: boolean
          commercial_memory_days?: number
        }
        Relationships: [
          {
            foreignKeyName: "ai_configs_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_configs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_configs_handoff_agent_id_fkey"
            columns: ["handoff_agent_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      ai_contact_memory: {
        Row: {
          account_id: string
          contact_id: string
          kind: string
          value: string | null
          source: string
          source_message_id: string | null
          updated_by: string | null
          updated_at: string
          expires_at: string
        }
        Insert: {
          account_id: string
          contact_id: string
          kind: string
          value?: string | null
          source: string
          source_message_id?: string | null
          updated_by?: string | null
          updated_at?: string
          expires_at: string
        }
        Update: {
          account_id?: string
          contact_id?: string
          kind?: string
          value?: string | null
          source?: string
          source_message_id?: string | null
          updated_by?: string | null
          updated_at?: string
          expires_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_contact_memory_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_contact_memory_contact_id_account_id_fkey"
            columns: ["contact_id", "account_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id", "account_id"]
          },
          {
            foreignKeyName: "ai_contact_memory_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      ai_conversation_state_events: {
        Row: {
          id: string
          account_id: string
          conversation_id: string
          previous_reason: string | null
          next_reason: string | null
          actor_user_id: string | null
          created_at: string
        }
        Insert: {
          id?: string
          account_id: string
          conversation_id: string
          previous_reason?: string | null
          next_reason?: string | null
          actor_user_id?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          account_id?: string
          conversation_id?: string
          previous_reason?: string | null
          next_reason?: string | null
          actor_user_id?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_conversation_state_events_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_conversation_state_events_actor_user_id_fkey"
            columns: ["actor_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_conversation_state_events_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          }
        ]
      }
      ai_conversation_summaries: {
        Row: {
          conversation_id: string
          note_text: string
          unreadable_attachments: string[]
          source_version: number
          source_fingerprint: string
          updated_at: string
          covered_messages: number | null
          extensions_since_rebuild: number
        }
        Insert: {
          conversation_id: string
          note_text: string
          unreadable_attachments?: string[]
          source_version: number
          source_fingerprint: string
          updated_at?: string
          covered_messages?: number | null
          extensions_since_rebuild?: number
        }
        Update: {
          conversation_id?: string
          note_text?: string
          unreadable_attachments?: string[]
          source_version?: number
          source_fingerprint?: string
          updated_at?: string
          covered_messages?: number | null
          extensions_since_rebuild?: number
        }
        Relationships: [
          {
            foreignKeyName: "ai_conversation_summaries_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: true
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          }
        ]
      }
      ai_knowledge_chunks: {
        Row: {
          id: string
          document_id: string
          account_id: string
          chunk_index: number
          content: string
          embedding: string | null
          created_at: string
          fts: string | null
          embedding_attempts: number
          embedding_retry_at: string | null
        }
        Insert: {
          id?: string
          document_id: string
          account_id: string
          chunk_index?: number
          content: string
          embedding?: string | null
          created_at?: string
          fts?: never
          embedding_attempts?: number
          embedding_retry_at?: string | null
        }
        Update: {
          id?: string
          document_id?: string
          account_id?: string
          chunk_index?: number
          content?: string
          embedding?: string | null
          created_at?: string
          fts?: never
          embedding_attempts?: number
          embedding_retry_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_knowledge_chunks_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_knowledge_chunks_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "ai_knowledge_documents"
            referencedColumns: ["id"]
          }
        ]
      }
      ai_knowledge_documents: {
        Row: {
          id: string
          account_id: string
          created_by: string | null
          title: string
          content: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          account_id: string
          created_by?: string | null
          title: string
          content: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          account_id?: string
          created_by?: string | null
          title?: string
          content?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_knowledge_documents_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_knowledge_documents_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      ai_learning_proposals: {
        Row: {
          id: string
          account_id: string
          conversation_id: string
          source: string
          title: string
          content: string
          proposed_by: string | null
          state: string
          reviewed_by: string | null
          reviewed_at: string | null
          document_id: string | null
          created_at: string
        }
        Insert: {
          id?: string
          account_id: string
          conversation_id: string
          source: string
          title: string
          content: string
          proposed_by?: string | null
          state?: string
          reviewed_by?: string | null
          reviewed_at?: string | null
          document_id?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          account_id?: string
          conversation_id?: string
          source?: string
          title?: string
          content?: string
          proposed_by?: string | null
          state?: string
          reviewed_by?: string | null
          reviewed_at?: string | null
          document_id?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_learning_proposals_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_learning_proposals_conversation_id_account_id_fkey"
            columns: ["conversation_id", "account_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id", "account_id"]
          },
          {
            foreignKeyName: "ai_learning_proposals_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "ai_knowledge_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_learning_proposals_proposed_by_fkey"
            columns: ["proposed_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_learning_proposals_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      ai_reply_dispatches: {
        Row: {
          id: string
          account_id: string
          conversation_id: string
          source_kind: string
          source_id: string
          activity_at: string
          send_reserved: boolean
          outcome: string | null
          reason: string | null
          error_code: string | null
          claimed: boolean
          created_at: string
          finished_at: string | null
        }
        Insert: {
          id?: string
          account_id: string
          conversation_id: string
          source_kind: string
          source_id: string
          activity_at: string
          send_reserved?: boolean
          outcome?: string | null
          reason?: string | null
          error_code?: string | null
          claimed?: boolean
          created_at?: string
          finished_at?: string | null
        }
        Update: {
          id?: string
          account_id?: string
          conversation_id?: string
          source_kind?: string
          source_id?: string
          activity_at?: string
          send_reserved?: boolean
          outcome?: string | null
          reason?: string | null
          error_code?: string | null
          claimed?: boolean
          created_at?: string
          finished_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_reply_dispatches_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_reply_dispatches_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          }
        ]
      }
      ai_summary_content_versions: {
        Row: {
          conversation_id: string
          version: number
        }
        Insert: {
          conversation_id: string
          version?: number
        }
        Update: {
          conversation_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "ai_summary_content_versions_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: true
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          }
        ]
      }
      ai_summary_daily_state: {
        Row: {
          account_id: string
          next_run_at: string
          scan_active: boolean
          scan_after: string | null
          last_batch_at: string | null
        }
        Insert: {
          account_id: string
          next_run_at: string
          scan_active?: boolean
          scan_after?: string | null
          last_batch_at?: string | null
        }
        Update: {
          account_id?: string
          next_run_at?: string
          scan_active?: boolean
          scan_after?: string | null
          last_batch_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_summary_daily_state_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "ai_configs"
            referencedColumns: ["account_id"]
          }
        ]
      }
      ai_summary_jobs: {
        Row: {
          conversation_id: string
          request_version: number
          available_at: string
          lease_token: string | null
          lease_until: string | null
          attempts: number
          manual_version: number | null
          manual_failures: number
        }
        Insert: {
          conversation_id: string
          request_version?: number
          available_at?: string
          lease_token?: string | null
          lease_until?: string | null
          attempts?: number
          manual_version?: number | null
          manual_failures?: number
        }
        Update: {
          conversation_id?: string
          request_version?: number
          available_at?: string
          lease_token?: string | null
          lease_until?: string | null
          attempts?: number
          manual_version?: number | null
          manual_failures?: number
        }
        Relationships: [
          {
            foreignKeyName: "ai_summary_jobs_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: true
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          }
        ]
      }
      ai_summary_runs: {
        Row: {
          account_id: string
          started_at: string
          stopped_at: string | null
          done: number
          failed: number
          cancelled: number
          failing_since: string | null
          failures_in_a_row: number
          last_error: string | null
        }
        Insert: {
          account_id: string
          started_at?: string
          stopped_at?: string | null
          done?: number
          failed?: number
          cancelled?: number
          failing_since?: string | null
          failures_in_a_row?: number
          last_error?: string | null
        }
        Update: {
          account_id?: string
          started_at?: string
          stopped_at?: string | null
          done?: number
          failed?: number
          cancelled?: number
          failing_since?: string | null
          failures_in_a_row?: number
          last_error?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_summary_runs_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          }
        ]
      }
      ai_usage_log: {
        Row: {
          id: string
          account_id: string
          conversation_id: string | null
          mode: string
          provider: string
          model: string
          prompt_tokens: number
          completion_tokens: number
          total_tokens: number
          created_at: string
        }
        Insert: {
          id?: string
          account_id: string
          conversation_id?: string | null
          mode: string
          provider: string
          model: string
          prompt_tokens?: number
          completion_tokens?: number
          total_tokens?: number
          created_at?: string
        }
        Update: {
          id?: string
          account_id?: string
          conversation_id?: string | null
          mode?: string
          provider?: string
          model?: string
          prompt_tokens?: number
          completion_tokens?: number
          total_tokens?: number
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_usage_log_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_usage_log_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          }
        ]
      }
      api_keys: {
        Row: {
          id: string
          account_id: string
          created_by: string | null
          name: string
          key_prefix: string
          key_hash: string
          scopes: string[]
          last_used_at: string | null
          expires_at: string | null
          revoked_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          account_id: string
          created_by?: string | null
          name: string
          key_prefix: string
          key_hash: string
          scopes?: string[]
          last_used_at?: string | null
          expires_at?: string | null
          revoked_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          account_id?: string
          created_by?: string | null
          name?: string
          key_prefix?: string
          key_hash?: string
          scopes?: string[]
          last_used_at?: string | null
          expires_at?: string | null
          revoked_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "api_keys_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "api_keys_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      attribution_events: {
        Row: {
          id: string
          account_id: string
          contact_id: string
          conversation_id: string | null
          wamid: string | null
          source: string
          ad_id: string | null
          campaign_id: string | null
          ctwa_clid: string | null
          headline: string | null
          source_url: string | null
          raw: Json | null
          occurred_at: string
          created_at: string
          album_notice: boolean
          opened_contact: boolean
        }
        Insert: {
          id?: string
          account_id: string
          contact_id: string
          conversation_id?: string | null
          wamid?: string | null
          source?: string
          ad_id?: string | null
          campaign_id?: string | null
          ctwa_clid?: string | null
          headline?: string | null
          source_url?: string | null
          raw?: Json | null
          occurred_at?: string
          created_at?: string
          album_notice?: boolean
          opened_contact?: boolean
        }
        Update: {
          id?: string
          account_id?: string
          contact_id?: string
          conversation_id?: string | null
          wamid?: string | null
          source?: string
          ad_id?: string | null
          campaign_id?: string | null
          ctwa_clid?: string | null
          headline?: string | null
          source_url?: string | null
          raw?: Json | null
          occurred_at?: string
          created_at?: string
          album_notice?: boolean
          opened_contact?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "attribution_events_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attribution_events_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attribution_events_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          }
        ]
      }
      audit_log: {
        Row: {
          id: number
          account_id: string
          actor_user_id: string | null
          actor_name: string | null
          action: string
          target_id: string | null
          details: Json
          created_at: string
        }
        Insert: {
          id?: number
          account_id: string
          actor_user_id?: string | null
          actor_name?: string | null
          action: string
          target_id?: string | null
          details?: Json
          created_at?: string
        }
        Update: {
          id?: number
          account_id?: string
          actor_user_id?: string | null
          actor_name?: string | null
          action?: string
          target_id?: string | null
          details?: Json
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "audit_log_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          }
        ]
      }
      automation_logs: {
        Row: {
          id: string
          automation_id: string
          user_id: string | null
          contact_id: string | null
          trigger_event: string
          steps_executed: Json
          status: string
          error_message: string | null
          created_at: string
          account_id: string
          source_id: string | null
        }
        Insert: {
          id?: string
          automation_id: string
          user_id?: string | null
          contact_id?: string | null
          trigger_event: string
          steps_executed?: Json
          status: string
          error_message?: string | null
          created_at?: string
          account_id: string
          source_id?: string | null
        }
        Update: {
          id?: string
          automation_id?: string
          user_id?: string | null
          contact_id?: string | null
          trigger_event?: string
          steps_executed?: Json
          status?: string
          error_message?: string | null
          created_at?: string
          account_id?: string
          source_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "automation_logs_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_logs_automation_id_fkey"
            columns: ["automation_id"]
            isOneToOne: false
            referencedRelation: "automations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_logs_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      automation_pending_executions: {
        Row: {
          id: string
          automation_id: string
          user_id: string | null
          contact_id: string | null
          log_id: string | null
          parent_step_id: string | null
          branch: string | null
          next_step_position: number
          context: Json
          status: string
          run_at: string
          created_at: string
          account_id: string
          resume_after_step_id: string | null
          stop_at_step_id: string | null
          running_step_id: string | null
          claim_token: string | null
          claimed_at: string | null
          attempts: number
        }
        Insert: {
          id?: string
          automation_id: string
          user_id?: string | null
          contact_id?: string | null
          log_id?: string | null
          parent_step_id?: string | null
          branch?: string | null
          next_step_position: number
          context?: Json
          status?: string
          run_at: string
          created_at?: string
          account_id: string
          resume_after_step_id?: string | null
          stop_at_step_id?: string | null
          running_step_id?: string | null
          claim_token?: string | null
          claimed_at?: string | null
          attempts?: number
        }
        Update: {
          id?: string
          automation_id?: string
          user_id?: string | null
          contact_id?: string | null
          log_id?: string | null
          parent_step_id?: string | null
          branch?: string | null
          next_step_position?: number
          context?: Json
          status?: string
          run_at?: string
          created_at?: string
          account_id?: string
          resume_after_step_id?: string | null
          stop_at_step_id?: string | null
          running_step_id?: string | null
          claim_token?: string | null
          claimed_at?: string | null
          attempts?: number
        }
        Relationships: [
          {
            foreignKeyName: "automation_pending_executions_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_pending_executions_automation_id_fkey"
            columns: ["automation_id"]
            isOneToOne: false
            referencedRelation: "automations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_pending_executions_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_pending_executions_log_id_fkey"
            columns: ["log_id"]
            isOneToOne: false
            referencedRelation: "automation_logs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_pending_executions_parent_step_id_fkey"
            columns: ["parent_step_id"]
            isOneToOne: false
            referencedRelation: "automation_steps"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_pending_executions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      automation_steps: {
        Row: {
          id: string
          automation_id: string
          parent_step_id: string | null
          branch: string | null
          step_type: string
          step_config: Json
          position: number
          created_at: string
        }
        Insert: {
          id?: string
          automation_id: string
          parent_step_id?: string | null
          branch?: string | null
          step_type: string
          step_config?: Json
          position: number
          created_at?: string
        }
        Update: {
          id?: string
          automation_id?: string
          parent_step_id?: string | null
          branch?: string | null
          step_type?: string
          step_config?: Json
          position?: number
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "automation_steps_automation_id_fkey"
            columns: ["automation_id"]
            isOneToOne: false
            referencedRelation: "automations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_steps_parent_step_id_fkey"
            columns: ["parent_step_id"]
            isOneToOne: false
            referencedRelation: "automation_steps"
            referencedColumns: ["id"]
          }
        ]
      }
      automations: {
        Row: {
          id: string
          user_id: string | null
          name: string
          description: string | null
          trigger_type: string
          trigger_config: Json
          is_active: boolean
          execution_count: number
          last_executed_at: string | null
          created_at: string
          updated_at: string
          account_id: string
          updated_by: string | null
        }
        Insert: {
          id?: string
          user_id?: string | null
          name: string
          description?: string | null
          trigger_type: string
          trigger_config?: Json
          is_active?: boolean
          execution_count?: number
          last_executed_at?: string | null
          created_at?: string
          updated_at?: string
          account_id: string
          updated_by?: string | null
        }
        Update: {
          id?: string
          user_id?: string | null
          name?: string
          description?: string | null
          trigger_type?: string
          trigger_config?: Json
          is_active?: boolean
          execution_count?: number
          last_executed_at?: string | null
          created_at?: string
          updated_at?: string
          account_id?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "automations_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automations_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automations_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      background_jobs: {
        Row: {
          id: number
          account_id: string
          kind: string
          payload: Json
          order_key: string | null
          dedupe_key: string | null
          status: string
          attempts: number
          run_at: string
          lease_token: string | null
          lease_until: string | null
          last_error: string | null
          created_at: string
          started_at: string | null
          finished_at: string | null
        }
        Insert: {
          id?: number
          account_id: string
          kind: string
          payload?: Json
          order_key?: string | null
          dedupe_key?: string | null
          status?: string
          attempts?: number
          run_at?: string
          lease_token?: string | null
          lease_until?: string | null
          last_error?: string | null
          created_at?: string
          started_at?: string | null
          finished_at?: string | null
        }
        Update: {
          id?: number
          account_id?: string
          kind?: string
          payload?: Json
          order_key?: string | null
          dedupe_key?: string | null
          status?: string
          attempts?: number
          run_at?: string
          lease_token?: string | null
          lease_until?: string | null
          last_error?: string | null
          created_at?: string
          started_at?: string | null
          finished_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "background_jobs_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          }
        ]
      }
      broadcast_opt_outs: {
        Row: {
          id: string
          account_id: string
          contact_id: string | null
          phone_normalized: string | null
          source: string
          created_by: string | null
          created_at: string
          revoked_by: string | null
          revoked_at: string | null
        }
        Insert: {
          id?: string
          account_id: string
          contact_id?: string | null
          phone_normalized?: string | null
          source: string
          created_by?: string | null
          created_at?: string
          revoked_by?: string | null
          revoked_at?: string | null
        }
        Update: {
          id?: string
          account_id?: string
          contact_id?: string | null
          phone_normalized?: string | null
          source?: string
          created_by?: string | null
          created_at?: string
          revoked_by?: string | null
          revoked_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "broadcast_opt_outs_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "broadcast_opt_outs_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "broadcast_opt_outs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "broadcast_opt_outs_revoked_by_fkey"
            columns: ["revoked_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      broadcast_recipients: {
        Row: {
          id: string
          broadcast_id: string
          contact_id: string | null
          status: string
          sent_at: string | null
          delivered_at: string | null
          read_at: string | null
          replied_at: string | null
          error_message: string | null
          created_at: string | null
          whatsapp_message_id: string | null
          send_params: Json | null
          attempted_at: string | null
          outcome_code: string | null
        }
        Insert: {
          id?: string
          broadcast_id: string
          contact_id?: string | null
          status?: string
          sent_at?: string | null
          delivered_at?: string | null
          read_at?: string | null
          replied_at?: string | null
          error_message?: string | null
          created_at?: string | null
          whatsapp_message_id?: string | null
          send_params?: Json | null
          attempted_at?: string | null
          outcome_code?: string | null
        }
        Update: {
          id?: string
          broadcast_id?: string
          contact_id?: string | null
          status?: string
          sent_at?: string | null
          delivered_at?: string | null
          read_at?: string | null
          replied_at?: string | null
          error_message?: string | null
          created_at?: string | null
          whatsapp_message_id?: string | null
          send_params?: Json | null
          attempted_at?: string | null
          outcome_code?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "broadcast_recipients_broadcast_id_fkey"
            columns: ["broadcast_id"]
            isOneToOne: false
            referencedRelation: "broadcasts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "broadcast_recipients_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          }
        ]
      }
      broadcast_settings: {
        Row: {
          account_id: string
          opt_out_keywords: string[] | null
          updated_at: string
        }
        Insert: {
          account_id: string
          opt_out_keywords?: string[] | null
          updated_at?: string
        }
        Update: {
          account_id?: string
          opt_out_keywords?: string[] | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "broadcast_settings_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          }
        ]
      }
      broadcasts: {
        Row: {
          id: string
          user_id: string | null
          name: string
          template_name: string
          template_language: string
          template_variables: Json | null
          audience_filter: Json | null
          scheduled_at: string | null
          status: string
          total_recipients: number | null
          sent_count: number | null
          delivered_count: number | null
          read_count: number | null
          replied_count: number | null
          failed_count: number | null
          created_at: string | null
          updated_at: string | null
          account_id: string
          delivery_mode: string
          header_media_url: string | null
          pause_reason: string | null
        }
        Insert: {
          id?: string
          user_id?: string | null
          name: string
          template_name: string
          template_language?: string
          template_variables?: Json | null
          audience_filter?: Json | null
          scheduled_at?: string | null
          status?: string
          total_recipients?: number | null
          sent_count?: number | null
          delivered_count?: number | null
          read_count?: number | null
          replied_count?: number | null
          failed_count?: number | null
          created_at?: string | null
          updated_at?: string | null
          account_id: string
          delivery_mode?: string
          header_media_url?: string | null
          pause_reason?: string | null
        }
        Update: {
          id?: string
          user_id?: string | null
          name?: string
          template_name?: string
          template_language?: string
          template_variables?: Json | null
          audience_filter?: Json | null
          scheduled_at?: string | null
          status?: string
          total_recipients?: number | null
          sent_count?: number | null
          delivered_count?: number | null
          read_count?: number | null
          replied_count?: number | null
          failed_count?: number | null
          created_at?: string | null
          updated_at?: string | null
          account_id?: string
          delivery_mode?: string
          header_media_url?: string | null
          pause_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "broadcasts_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "broadcasts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      call_agent_schedule: {
        Row: {
          account_id: string
          user_id: string
          weekdays: number[] | null
          work_start: string | null
          work_end: string | null
          pause_until: string | null
          available_until: string | null
        }
        Insert: {
          account_id: string
          user_id: string
          weekdays?: number[] | null
          work_start?: string | null
          work_end?: string | null
          pause_until?: string | null
          available_until?: string | null
        }
        Update: {
          account_id?: string
          user_id?: string
          weekdays?: number[] | null
          work_start?: string | null
          work_end?: string | null
          pause_until?: string | null
          available_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "call_agent_schedule_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_agent_schedule_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      call_sessions: {
        Row: {
          id: string
          account_id: string
          conversation_id: string | null
          contact_id: string | null
          wa_call_id: string
          direction: string
          offer_sdp: string
          answer_sdp: string | null
          ring_user_ids: string[]
          answered_by: string | null
          status: string
          end_reason: string | null
          duration_seconds: number | null
          created_at: string
          answered_at: string | null
          ended_at: string | null
          expires_at: string
          phone_number_id: string | null
          outcome: string | null
          pre_accepted_at: string | null
          accept_started_at: string | null
          hangup_started_at: string | null
          connected_at: string | null
          outgoing_sdp_answer: string | null
          last_seen_at: string | null
          priority_until: string | null
          assigned_at_ring: string | null
          escalated_at: string | null
          followup_started_at: string | null
          transcription_skipped: boolean
        }
        Insert: {
          id?: string
          account_id: string
          conversation_id?: string | null
          contact_id?: string | null
          wa_call_id: string
          direction?: string
          offer_sdp: string
          answer_sdp?: string | null
          ring_user_ids?: string[]
          answered_by?: string | null
          status?: string
          end_reason?: string | null
          duration_seconds?: number | null
          created_at?: string
          answered_at?: string | null
          ended_at?: string | null
          expires_at?: string
          phone_number_id?: string | null
          outcome?: string | null
          pre_accepted_at?: string | null
          accept_started_at?: string | null
          hangup_started_at?: string | null
          connected_at?: string | null
          outgoing_sdp_answer?: string | null
          last_seen_at?: string | null
          priority_until?: string | null
          assigned_at_ring?: string | null
          escalated_at?: string | null
          followup_started_at?: string | null
          transcription_skipped?: boolean
        }
        Update: {
          id?: string
          account_id?: string
          conversation_id?: string | null
          contact_id?: string | null
          wa_call_id?: string
          direction?: string
          offer_sdp?: string
          answer_sdp?: string | null
          ring_user_ids?: string[]
          answered_by?: string | null
          status?: string
          end_reason?: string | null
          duration_seconds?: number | null
          created_at?: string
          answered_at?: string | null
          ended_at?: string | null
          expires_at?: string
          phone_number_id?: string | null
          outcome?: string | null
          pre_accepted_at?: string | null
          accept_started_at?: string | null
          hangup_started_at?: string | null
          connected_at?: string | null
          outgoing_sdp_answer?: string | null
          last_seen_at?: string | null
          priority_until?: string | null
          assigned_at_ring?: string | null
          escalated_at?: string | null
          followup_started_at?: string | null
          transcription_skipped?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "call_sessions_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_sessions_answered_by_fkey"
            columns: ["answered_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_sessions_assigned_at_ring_fkey"
            columns: ["assigned_at_ring"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_sessions_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_sessions_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          }
        ]
      }
      call_transcript_archive: {
        Row: {
          account_id: string
          call_session_id: string
          live_session_id: string | null
          contact_id: string | null
          conversation_id: string | null
          started_at: string
          duration_seconds: number | null
          received_at: string | null
          state: string
          transcript_text: string | null
          original_json: string | null
          document_digest: string | null
        }
        Insert: {
          account_id: string
          call_session_id: string
          live_session_id?: string | null
          contact_id?: string | null
          conversation_id?: string | null
          started_at: string
          duration_seconds?: number | null
          received_at?: string | null
          state: string
          transcript_text?: string | null
          original_json?: string | null
          document_digest?: string | null
        }
        Update: {
          account_id?: string
          call_session_id?: string
          live_session_id?: string | null
          contact_id?: string | null
          conversation_id?: string | null
          started_at?: string
          duration_seconds?: number | null
          received_at?: string | null
          state?: string
          transcript_text?: string | null
          original_json?: string | null
          document_digest?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "call_transcript_archive_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_transcript_archive_live_session_id_fkey"
            columns: ["live_session_id"]
            isOneToOne: false
            referencedRelation: "call_sessions"
            referencedColumns: ["id"]
          }
        ]
      }
      call_transcription_consents: {
        Row: {
          id: string
          account_id: string
          contact_id: string
          granted: boolean
          evidence_source: string
          evidence_reference: string
          purpose: string
          recorded_by: string | null
          recorded_at: string
          valid_until: string | null
        }
        Insert: {
          id?: string
          account_id: string
          contact_id: string
          granted: boolean
          evidence_source: string
          evidence_reference: string
          purpose: string
          recorded_by?: string | null
          recorded_at?: string
          valid_until?: string | null
        }
        Update: {
          id?: string
          account_id?: string
          contact_id?: string
          granted?: boolean
          evidence_source?: string
          evidence_reference?: string
          purpose?: string
          recorded_by?: string | null
          recorded_at?: string
          valid_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "call_transcription_consents_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_transcription_consents_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_transcription_consents_recorded_by_fkey"
            columns: ["recorded_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      call_transcripts: {
        Row: {
          call_session_id: string
          account_id: string
          consent_id: string
          state: string
          transcript_text: string | null
          summary_text: string | null
          media_id: string | null
          media_digest: string | null
          summary_state: string
          received_at: string | null
          next_attempt_at: string
          attempts: number
          created_at: string
          deleted_at: string | null
          original_json: string | null
        }
        Insert: {
          call_session_id: string
          account_id: string
          consent_id: string
          state?: string
          transcript_text?: string | null
          summary_text?: string | null
          media_id?: string | null
          media_digest?: string | null
          summary_state?: string
          received_at?: string | null
          next_attempt_at?: string
          attempts?: number
          created_at?: string
          deleted_at?: string | null
          original_json?: string | null
        }
        Update: {
          call_session_id?: string
          account_id?: string
          consent_id?: string
          state?: string
          transcript_text?: string | null
          summary_text?: string | null
          media_id?: string | null
          media_digest?: string | null
          summary_state?: string
          received_at?: string | null
          next_attempt_at?: string
          attempts?: number
          created_at?: string
          deleted_at?: string | null
          original_json?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "call_transcripts_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_transcripts_call_session_id_fkey"
            columns: ["call_session_id"]
            isOneToOne: true
            referencedRelation: "call_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_transcripts_consent_id_fkey"
            columns: ["consent_id"]
            isOneToOne: false
            referencedRelation: "call_transcription_consents"
            referencedColumns: ["id"]
          }
        ]
      }
      call_workspace_settings: {
        Row: {
          account_id: string
          phone_number_id: string
          distribution_enabled: boolean
          outbound_enabled: boolean
          priority_seconds: number
          callback_minutes: number
          timezone: string
          weekdays: number[]
          work_start: string
          work_end: string
          transcription_enabled: boolean
        }
        Insert: {
          account_id: string
          phone_number_id: string
          distribution_enabled?: boolean
          outbound_enabled?: boolean
          priority_seconds?: number
          callback_minutes?: number
          timezone?: string
          weekdays?: number[]
          work_start?: string
          work_end?: string
          transcription_enabled?: boolean
        }
        Update: {
          account_id?: string
          phone_number_id?: string
          distribution_enabled?: boolean
          outbound_enabled?: boolean
          priority_seconds?: number
          callback_minutes?: number
          timezone?: string
          weekdays?: number[]
          work_start?: string
          work_end?: string
          transcription_enabled?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "call_workspace_settings_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          }
        ]
      }
      contact_custom_values: {
        Row: {
          id: string
          contact_id: string
          custom_field_id: string
          value: string | null
          created_at: string | null
        }
        Insert: {
          id?: string
          contact_id: string
          custom_field_id: string
          value?: string | null
          created_at?: string | null
        }
        Update: {
          id?: string
          contact_id?: string
          custom_field_id?: string
          value?: string | null
          created_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contact_custom_values_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_custom_values_custom_field_id_fkey"
            columns: ["custom_field_id"]
            isOneToOne: false
            referencedRelation: "custom_fields"
            referencedColumns: ["id"]
          }
        ]
      }
      contact_notes: {
        Row: {
          id: string
          contact_id: string
          user_id: string | null
          note_text: string
          created_at: string | null
          account_id: string
        }
        Insert: {
          id?: string
          contact_id: string
          user_id?: string | null
          note_text: string
          created_at?: string | null
          account_id: string
        }
        Update: {
          id?: string
          contact_id?: string
          user_id?: string | null
          note_text?: string
          created_at?: string | null
          account_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "contact_notes_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_notes_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_notes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      contact_tags: {
        Row: {
          id: string
          contact_id: string
          tag_id: string
          created_at: string | null
        }
        Insert: {
          id?: string
          contact_id: string
          tag_id: string
          created_at?: string | null
        }
        Update: {
          id?: string
          contact_id?: string
          tag_id?: string
          created_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contact_tags_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_tags_tag_id_fkey"
            columns: ["tag_id"]
            isOneToOne: false
            referencedRelation: "tags"
            referencedColumns: ["id"]
          }
        ]
      }
      contact_tasks: {
        Row: {
          id: string
          account_id: string
          contact_id: string
          conversation_id: string | null
          created_by: string | null
          title: string
          notes: string | null
          due_at: string
          completed_at: string | null
          notified_at: string | null
          created_at: string
          updated_at: string
          assigned_user_id: string | null
          call_session_id: string | null
        }
        Insert: {
          id?: string
          account_id: string
          contact_id: string
          conversation_id?: string | null
          created_by?: string | null
          title: string
          notes?: string | null
          due_at: string
          completed_at?: string | null
          notified_at?: string | null
          created_at?: string
          updated_at?: string
          assigned_user_id?: string | null
          call_session_id?: string | null
        }
        Update: {
          id?: string
          account_id?: string
          contact_id?: string
          conversation_id?: string | null
          created_by?: string | null
          title?: string
          notes?: string | null
          due_at?: string
          completed_at?: string | null
          notified_at?: string | null
          created_at?: string
          updated_at?: string
          assigned_user_id?: string | null
          call_session_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contact_tasks_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_tasks_assigned_user_id_fkey"
            columns: ["assigned_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_tasks_call_session_id_fkey"
            columns: ["call_session_id"]
            isOneToOne: true
            referencedRelation: "call_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_tasks_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_tasks_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_tasks_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      contacts: {
        Row: {
          id: string
          user_id: string | null
          phone: string
          name: string | null
          email: string | null
          company: string | null
          avatar_url: string | null
          created_at: string | null
          updated_at: string | null
          account_id: string
          phone_normalized: string | null
          source: string
          source_ad_id: string | null
          source_campaign_id: string | null
          source_meta: Json | null
          source_captured_at: string | null
          wa_user_id: string | null
          wa_phone: string | null
          continues_in_contact_id: string | null
        }
        Insert: {
          id?: string
          user_id?: string | null
          phone: string
          name?: string | null
          email?: string | null
          company?: string | null
          avatar_url?: string | null
          created_at?: string | null
          updated_at?: string | null
          account_id: string
          phone_normalized?: never
          source?: string
          source_ad_id?: string | null
          source_campaign_id?: string | null
          source_meta?: Json | null
          source_captured_at?: string | null
          wa_user_id?: string | null
          wa_phone?: string | null
          continues_in_contact_id?: string | null
        }
        Update: {
          id?: string
          user_id?: string | null
          phone?: string
          name?: string | null
          email?: string | null
          company?: string | null
          avatar_url?: string | null
          created_at?: string | null
          updated_at?: string | null
          account_id?: string
          phone_normalized?: never
          source?: string
          source_ad_id?: string | null
          source_campaign_id?: string | null
          source_meta?: Json | null
          source_captured_at?: string | null
          wa_user_id?: string | null
          wa_phone?: string | null
          continues_in_contact_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contacts_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contacts_continues_in_fkey"
            columns: ["continues_in_contact_id", "account_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id", "account_id"]
          },
          {
            foreignKeyName: "contacts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      conversation_ads: {
        Row: {
          id: string
          account_id: string
          conversation_id: string
          wamid: string
          album: boolean
          is_post: boolean
          is_video: boolean
          reference: string | null
          headline: string | null
          body: string | null
          source_url: string | null
          image_path: string | null
          occurred_at: string
        }
        Insert: {
          id: string
          account_id: string
          conversation_id: string
          wamid: string
          album?: boolean
          is_post?: boolean
          is_video?: boolean
          reference?: string | null
          headline?: string | null
          body?: string | null
          source_url?: string | null
          image_path?: string | null
          occurred_at: string
        }
        Update: {
          id?: string
          account_id?: string
          conversation_id?: string
          wamid?: string
          album?: boolean
          is_post?: boolean
          is_video?: boolean
          reference?: string | null
          headline?: string | null
          body?: string | null
          source_url?: string | null
          image_path?: string | null
          occurred_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_ads_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_ads_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_ads_id_fkey"
            columns: ["id"]
            isOneToOne: true
            referencedRelation: "attribution_events"
            referencedColumns: ["id"]
          }
        ]
      }
      conversations: {
        Row: {
          id: string
          user_id: string | null
          contact_id: string
          status: string
          assigned_agent_id: string | null
          last_message_text: string | null
          last_message_at: string | null
          unread_count: number
          created_at: string | null
          updated_at: string | null
          account_id: string
          ai_autoreply_disabled: boolean
          ai_reply_count: number
          ai_handoff_summary: string | null
          unread_revision: number
          ai_pause_reason: string | null
          ai_paused_at: string | null
          ai_paused_by: string | null
          ai_last_inbound_at: string | null
          ai_dispatch_id: string | null
          snoozed_until: string | null
          last_inbox_sender: string | null
          last_inbox_message_at: string | null
          last_inbox_message_id: string | null
          first_inbound_at: string | null
        }
        Insert: {
          id?: string
          user_id?: string | null
          contact_id: string
          status?: string
          assigned_agent_id?: string | null
          last_message_text?: string | null
          last_message_at?: string | null
          unread_count?: number
          created_at?: string | null
          updated_at?: string | null
          account_id: string
          ai_autoreply_disabled?: boolean
          ai_reply_count?: number
          ai_handoff_summary?: string | null
          unread_revision?: number
          ai_pause_reason?: string | null
          ai_paused_at?: string | null
          ai_paused_by?: string | null
          ai_last_inbound_at?: string | null
          ai_dispatch_id?: string | null
          snoozed_until?: string | null
          last_inbox_sender?: string | null
          last_inbox_message_at?: string | null
          last_inbox_message_id?: string | null
          first_inbound_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string | null
          contact_id?: string
          status?: string
          assigned_agent_id?: string | null
          last_message_text?: string | null
          last_message_at?: string | null
          unread_count?: number
          created_at?: string | null
          updated_at?: string | null
          account_id?: string
          ai_autoreply_disabled?: boolean
          ai_reply_count?: number
          ai_handoff_summary?: string | null
          unread_revision?: number
          ai_pause_reason?: string | null
          ai_paused_at?: string | null
          ai_paused_by?: string | null
          ai_last_inbound_at?: string | null
          ai_dispatch_id?: string | null
          snoozed_until?: string | null
          last_inbox_sender?: string | null
          last_inbox_message_at?: string | null
          last_inbox_message_id?: string | null
          first_inbound_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "conversations_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_ai_paused_by_fkey"
            columns: ["ai_paused_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      cron_heartbeats: {
        Row: {
          name: string
          last_run_at: string
          last_ok_at: string | null
          consecutive_failures: number
          processed: number
          failed: number
          duration_ms: number
          oldest_pending_at: string | null
        }
        Insert: {
          name: string
          last_run_at: string
          last_ok_at?: string | null
          consecutive_failures?: number
          processed?: number
          failed?: number
          duration_ms?: number
          oldest_pending_at?: string | null
        }
        Update: {
          name?: string
          last_run_at?: string
          last_ok_at?: string | null
          consecutive_failures?: number
          processed?: number
          failed?: number
          duration_ms?: number
          oldest_pending_at?: string | null
        }
        Relationships: []
      }
      custom_fields: {
        Row: {
          id: string
          user_id: string | null
          field_name: string
          field_type: string
          field_options: Json | null
          created_at: string | null
          account_id: string
        }
        Insert: {
          id?: string
          user_id?: string | null
          field_name: string
          field_type?: string
          field_options?: Json | null
          created_at?: string | null
          account_id: string
        }
        Update: {
          id?: string
          user_id?: string | null
          field_name?: string
          field_type?: string
          field_options?: Json | null
          created_at?: string | null
          account_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "custom_fields_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "custom_fields_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      deals: {
        Row: {
          id: string
          user_id: string | null
          pipeline_id: string
          stage_id: string
          contact_id: string | null
          conversation_id: string | null
          title: string
          value: number
          currency: string | null
          notes: string | null
          expected_close_date: string | null
          status: string | null
          created_at: string | null
          updated_at: string | null
          assigned_to: string | null
          account_id: string
          closed_at: string | null
        }
        Insert: {
          id?: string
          user_id?: string | null
          pipeline_id: string
          stage_id: string
          contact_id?: string | null
          conversation_id?: string | null
          title: string
          value?: number
          currency?: string | null
          notes?: string | null
          expected_close_date?: string | null
          status?: string | null
          created_at?: string | null
          updated_at?: string | null
          assigned_to?: string | null
          account_id: string
          closed_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string | null
          pipeline_id?: string
          stage_id?: string
          contact_id?: string | null
          conversation_id?: string | null
          title?: string
          value?: number
          currency?: string | null
          notes?: string | null
          expected_close_date?: string | null
          status?: string | null
          created_at?: string | null
          updated_at?: string | null
          assigned_to?: string | null
          account_id?: string
          closed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "deals_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deals_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deals_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deals_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deals_pipeline_id_fkey"
            columns: ["pipeline_id"]
            isOneToOne: false
            referencedRelation: "pipelines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deals_stage_id_fkey"
            columns: ["stage_id"]
            isOneToOne: false
            referencedRelation: "pipeline_stages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deals_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      flow_nodes: {
        Row: {
          id: string
          flow_id: string
          node_key: string
          node_type: string
          config: Json
          position_x: number
          position_y: number
          created_at: string
        }
        Insert: {
          id?: string
          flow_id: string
          node_key: string
          node_type: string
          config?: Json
          position_x?: number
          position_y?: number
          created_at?: string
        }
        Update: {
          id?: string
          flow_id?: string
          node_key?: string
          node_type?: string
          config?: Json
          position_x?: number
          position_y?: number
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "flow_nodes_flow_id_fkey"
            columns: ["flow_id"]
            isOneToOne: false
            referencedRelation: "flows"
            referencedColumns: ["id"]
          }
        ]
      }
      flow_run_events: {
        Row: {
          id: string
          flow_run_id: string
          event_type: string
          node_key: string | null
          payload: Json
          created_at: string
        }
        Insert: {
          id?: string
          flow_run_id: string
          event_type: string
          node_key?: string | null
          payload?: Json
          created_at?: string
        }
        Update: {
          id?: string
          flow_run_id?: string
          event_type?: string
          node_key?: string | null
          payload?: Json
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "flow_run_events_flow_run_id_fkey"
            columns: ["flow_run_id"]
            isOneToOne: false
            referencedRelation: "flow_runs"
            referencedColumns: ["id"]
          }
        ]
      }
      flow_runs: {
        Row: {
          id: string
          flow_id: string
          user_id: string | null
          contact_id: string | null
          conversation_id: string | null
          status: string
          current_node_key: string | null
          last_prompt_message_id: string | null
          vars: Json
          reprompt_count: number
          started_at: string
          last_advanced_at: string
          ended_at: string | null
          end_reason: string | null
          account_id: string
          lease_token: string | null
          lease_until: string | null
        }
        Insert: {
          id?: string
          flow_id: string
          user_id?: string | null
          contact_id?: string | null
          conversation_id?: string | null
          status?: string
          current_node_key?: string | null
          last_prompt_message_id?: string | null
          vars?: Json
          reprompt_count?: number
          started_at?: string
          last_advanced_at?: string
          ended_at?: string | null
          end_reason?: string | null
          account_id: string
          lease_token?: string | null
          lease_until?: string | null
        }
        Update: {
          id?: string
          flow_id?: string
          user_id?: string | null
          contact_id?: string | null
          conversation_id?: string | null
          status?: string
          current_node_key?: string | null
          last_prompt_message_id?: string | null
          vars?: Json
          reprompt_count?: number
          started_at?: string
          last_advanced_at?: string
          ended_at?: string | null
          end_reason?: string | null
          account_id?: string
          lease_token?: string | null
          lease_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "flow_runs_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "flow_runs_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "flow_runs_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "flow_runs_flow_id_fkey"
            columns: ["flow_id"]
            isOneToOne: false
            referencedRelation: "flows"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "flow_runs_last_prompt_message_id_fkey"
            columns: ["last_prompt_message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "flow_runs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      flows: {
        Row: {
          id: string
          user_id: string | null
          name: string
          description: string | null
          status: string
          trigger_type: string
          trigger_config: Json
          entry_node_id: string | null
          fallback_policy: Json
          execution_count: number
          last_executed_at: string | null
          created_at: string
          updated_at: string
          account_id: string
        }
        Insert: {
          id?: string
          user_id?: string | null
          name: string
          description?: string | null
          status?: string
          trigger_type: string
          trigger_config?: Json
          entry_node_id?: string | null
          fallback_policy?: Json
          execution_count?: number
          last_executed_at?: string | null
          created_at?: string
          updated_at?: string
          account_id: string
        }
        Update: {
          id?: string
          user_id?: string | null
          name?: string
          description?: string | null
          status?: string
          trigger_type?: string
          trigger_config?: Json
          entry_node_id?: string | null
          fallback_policy?: Json
          execution_count?: number
          last_executed_at?: string | null
          created_at?: string
          updated_at?: string
          account_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "flows_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "flows_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      member_presence: {
        Row: {
          user_id: string
          account_id: string
          status: string
          last_seen_at: string
        }
        Insert: {
          user_id: string
          account_id: string
          status?: string
          last_seen_at?: string
        }
        Update: {
          user_id?: string
          account_id?: string
          status?: string
          last_seen_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "member_presence_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "member_presence_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      message_reactions: {
        Row: {
          id: string
          message_id: string
          conversation_id: string
          actor_type: string
          actor_id: string | null
          emoji: string
          created_at: string
        }
        Insert: {
          id?: string
          message_id: string
          conversation_id: string
          actor_type: string
          actor_id?: string | null
          emoji: string
          created_at?: string
        }
        Update: {
          id?: string
          message_id?: string
          conversation_id?: string
          actor_type?: string
          actor_id?: string | null
          emoji?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "message_reactions_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_reactions_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          }
        ]
      }
      message_templates: {
        Row: {
          id: string
          user_id: string | null
          name: string
          category: string
          language: string | null
          header_type: string | null
          header_content: string | null
          body_text: string
          footer_text: string | null
          buttons: Json | null
          status: string | null
          created_at: string | null
          updated_at: string | null
          sample_values: Json | null
          meta_template_id: string | null
          rejection_reason: string | null
          quality_score: string | null
          header_handle: string | null
          header_media_url: string | null
          submission_error: string | null
          last_submitted_at: string | null
          account_id: string
        }
        Insert: {
          id?: string
          user_id?: string | null
          name: string
          category?: string
          language?: string | null
          header_type?: string | null
          header_content?: string | null
          body_text: string
          footer_text?: string | null
          buttons?: Json | null
          status?: string | null
          created_at?: string | null
          updated_at?: string | null
          sample_values?: Json | null
          meta_template_id?: string | null
          rejection_reason?: string | null
          quality_score?: string | null
          header_handle?: string | null
          header_media_url?: string | null
          submission_error?: string | null
          last_submitted_at?: string | null
          account_id: string
        }
        Update: {
          id?: string
          user_id?: string | null
          name?: string
          category?: string
          language?: string | null
          header_type?: string | null
          header_content?: string | null
          body_text?: string
          footer_text?: string | null
          buttons?: Json | null
          status?: string | null
          created_at?: string | null
          updated_at?: string | null
          sample_values?: Json | null
          meta_template_id?: string | null
          rejection_reason?: string | null
          quality_score?: string | null
          header_handle?: string | null
          header_media_url?: string | null
          submission_error?: string | null
          last_submitted_at?: string | null
          account_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "message_templates_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_templates_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      messages: {
        Row: {
          id: string
          conversation_id: string
          sender_type: string
          sender_id: string | null
          content_type: string
          content_text: string | null
          media_url: string | null
          template_name: string | null
          message_id: string | null
          status: string
          created_at: string | null
          reply_to_message_id: string | null
          interactive_reply_id: string | null
          ai_generated: boolean
          interactive_payload: Json | null
          call_outcome: string | null
          call_duration_seconds: number | null
          inbox_unread: boolean
          error_code: number | null
          error_title: string | null
          error_details: string | null
        }
        Insert: {
          id?: string
          conversation_id: string
          sender_type: string
          sender_id?: string | null
          content_type?: string
          content_text?: string | null
          media_url?: string | null
          template_name?: string | null
          message_id?: string | null
          status?: string
          created_at?: string | null
          reply_to_message_id?: string | null
          interactive_reply_id?: string | null
          ai_generated?: boolean
          interactive_payload?: Json | null
          call_outcome?: string | null
          call_duration_seconds?: number | null
          inbox_unread?: boolean
          error_code?: number | null
          error_title?: string | null
          error_details?: string | null
        }
        Update: {
          id?: string
          conversation_id?: string
          sender_type?: string
          sender_id?: string | null
          content_type?: string
          content_text?: string | null
          media_url?: string | null
          template_name?: string | null
          message_id?: string | null
          status?: string
          created_at?: string | null
          reply_to_message_id?: string | null
          interactive_reply_id?: string | null
          ai_generated?: boolean
          interactive_payload?: Json | null
          call_outcome?: string | null
          call_duration_seconds?: number | null
          inbox_unread?: boolean
          error_code?: number | null
          error_title?: string | null
          error_details?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_reply_to_message_id_fkey"
            columns: ["reply_to_message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          }
        ]
      }
      notifications: {
        Row: {
          id: string
          account_id: string
          user_id: string
          type: string
          conversation_id: string | null
          contact_id: string | null
          actor_user_id: string | null
          title: string
          body: string | null
          read_at: string | null
          created_at: string
          data: Json
        }
        Insert: {
          id?: string
          account_id: string
          user_id: string
          type?: string
          conversation_id?: string | null
          contact_id?: string | null
          actor_user_id?: string | null
          title: string
          body?: string | null
          read_at?: string | null
          created_at?: string
          data?: Json
        }
        Update: {
          id?: string
          account_id?: string
          user_id?: string
          type?: string
          conversation_id?: string | null
          contact_id?: string | null
          actor_user_id?: string | null
          title?: string
          body?: string | null
          read_at?: string | null
          created_at?: string
          data?: Json
        }
        Relationships: [
          {
            foreignKeyName: "notifications_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_actor_user_id_fkey"
            columns: ["actor_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      pending_message_statuses: {
        Row: {
          account_id: string
          wamid: string
          status: string
          status_at: string
          error_code: number | null
          error_title: string | null
          error_details: string | null
          received_at: string
        }
        Insert: {
          account_id: string
          wamid: string
          status: string
          status_at: string
          error_code?: number | null
          error_title?: string | null
          error_details?: string | null
          received_at?: string
        }
        Update: {
          account_id?: string
          wamid?: string
          status?: string
          status_at?: string
          error_code?: number | null
          error_title?: string | null
          error_details?: string | null
          received_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pending_message_statuses_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          }
        ]
      }
      pipeline_stages: {
        Row: {
          id: string
          pipeline_id: string
          name: string
          position: number
          color: string
          created_at: string | null
        }
        Insert: {
          id?: string
          pipeline_id: string
          name: string
          position?: number
          color?: string
          created_at?: string | null
        }
        Update: {
          id?: string
          pipeline_id?: string
          name?: string
          position?: number
          color?: string
          created_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pipeline_stages_pipeline_id_fkey"
            columns: ["pipeline_id"]
            isOneToOne: false
            referencedRelation: "pipelines"
            referencedColumns: ["id"]
          }
        ]
      }
      pipelines: {
        Row: {
          id: string
          user_id: string | null
          name: string
          created_at: string | null
          account_id: string
        }
        Insert: {
          id?: string
          user_id?: string | null
          name: string
          created_at?: string | null
          account_id: string
        }
        Update: {
          id?: string
          user_id?: string | null
          name?: string
          created_at?: string | null
          account_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pipelines_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pipelines_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      profiles: {
        Row: {
          id: string
          user_id: string
          full_name: string
          email: string
          avatar_url: string | null
          role: string | null
          created_at: string | null
          updated_at: string | null
          beta_features: string[]
          account_id: string
          account_role: Database["public"]["Enums"]["account_role_enum"]
        }
        Insert: {
          id?: string
          user_id: string
          full_name: string
          email: string
          avatar_url?: string | null
          role?: string | null
          created_at?: string | null
          updated_at?: string | null
          beta_features?: string[]
          account_id: string
          account_role: Database["public"]["Enums"]["account_role_enum"]
        }
        Update: {
          id?: string
          user_id?: string
          full_name?: string
          email?: string
          avatar_url?: string | null
          role?: string | null
          created_at?: string | null
          updated_at?: string | null
          beta_features?: string[]
          account_id?: string
          account_role?: Database["public"]["Enums"]["account_role_enum"]
        }
        Relationships: [
          {
            foreignKeyName: "profiles_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      quick_replies: {
        Row: {
          id: string
          account_id: string
          user_id: string | null
          title: string
          kind: string
          content_text: string | null
          interactive_payload: Json | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          account_id: string
          user_id?: string | null
          title: string
          kind?: string
          content_text?: string | null
          interactive_payload?: Json | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          account_id?: string
          user_id?: string | null
          title?: string
          kind?: string
          content_text?: string | null
          interactive_payload?: Json | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "quick_replies_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quick_replies_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      schema_release: {
        Row: {
          version: string
          bundle: string
          applied_at: string
          applied_by: string
        }
        Insert: {
          version: string
          bundle: string
          applied_at?: string
          applied_by?: string
        }
        Update: {
          version?: string
          bundle?: string
          applied_at?: string
          applied_by?: string
        }
        Relationships: []
      }
      send_requests: {
        Row: {
          id: string
          account_id: string
          scope: string
          idempotency_key: string | null
          request_hash: string | null
          status: string
          whatsapp_message_id: string | null
          response_status: number | null
          response: Json | null
          created_at: string
          finished_at: string | null
        }
        Insert: {
          id?: string
          account_id: string
          scope: string
          idempotency_key?: string | null
          request_hash?: string | null
          status?: string
          whatsapp_message_id?: string | null
          response_status?: number | null
          response?: Json | null
          created_at?: string
          finished_at?: string | null
        }
        Update: {
          id?: string
          account_id?: string
          scope?: string
          idempotency_key?: string | null
          request_hash?: string | null
          status?: string
          whatsapp_message_id?: string | null
          response_status?: number | null
          response?: Json | null
          created_at?: string
          finished_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "send_requests_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          }
        ]
      }
      tags: {
        Row: {
          id: string
          user_id: string | null
          name: string
          color: string
          created_at: string | null
          account_id: string
        }
        Insert: {
          id?: string
          user_id?: string | null
          name: string
          color?: string
          created_at?: string | null
          account_id: string
        }
        Update: {
          id?: string
          user_id?: string | null
          name?: string
          color?: string
          created_at?: string | null
          account_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tags_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tags_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      tracked_links: {
        Row: {
          id: string
          account_id: string
          slug: string
          name: string
          source: string
          campaign_id: string | null
          whatsapp_number: string
          message_template: string
          clicks: number
          last_clicked_at: string | null
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          account_id: string
          slug: string
          name: string
          source: string
          campaign_id?: string | null
          whatsapp_number: string
          message_template?: string
          clicks?: number
          last_clicked_at?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          account_id?: string
          slug?: string
          name?: string
          source?: string
          campaign_id?: string | null
          whatsapp_number?: string
          message_template?: string
          clicks?: number
          last_clicked_at?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tracked_links_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tracked_links_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "ad_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tracked_links_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      web_push_subscriptions: {
        Row: {
          endpoint: string
          account_id: string
          user_id: string
          p256dh: string
          auth: string
          updated_at: string
        }
        Insert: {
          endpoint: string
          account_id: string
          user_id: string
          p256dh: string
          auth: string
          updated_at?: string
        }
        Update: {
          endpoint?: string
          account_id?: string
          user_id?: string
          p256dh?: string
          auth?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "web_push_subscriptions_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "web_push_subscriptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      webhook_endpoints: {
        Row: {
          id: string
          account_id: string
          created_by: string | null
          url: string
          secret: string
          events: string[]
          is_active: boolean
          last_delivery_at: string | null
          failure_count: number
          created_at: string
          failing_since: string | null
          warned_at: string | null
        }
        Insert: {
          id?: string
          account_id: string
          created_by?: string | null
          url: string
          secret: string
          events?: string[]
          is_active?: boolean
          last_delivery_at?: string | null
          failure_count?: number
          created_at?: string
          failing_since?: string | null
          warned_at?: string | null
        }
        Update: {
          id?: string
          account_id?: string
          created_by?: string | null
          url?: string
          secret?: string
          events?: string[]
          is_active?: boolean
          last_delivery_at?: string | null
          failure_count?: number
          created_at?: string
          failing_since?: string | null
          warned_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "webhook_endpoints_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "webhook_endpoints_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      whatsapp_call_grants: {
        Row: {
          account_id: string
          phone_number_id: string
          recipient: string
          provider_message_id: string
          granted: boolean
          occurred_at: string
        }
        Insert: {
          account_id: string
          phone_number_id: string
          recipient: string
          provider_message_id: string
          granted: boolean
          occurred_at: string
        }
        Update: {
          account_id?: string
          phone_number_id?: string
          recipient?: string
          provider_message_id?: string
          granted?: boolean
          occurred_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_call_grants_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          }
        ]
      }
      whatsapp_config: {
        Row: {
          id: string
          user_id: string | null
          phone_number_id: string
          waba_id: string | null
          access_token: string
          verify_token: string | null
          status: string
          connected_at: string | null
          created_at: string | null
          updated_at: string | null
          registered_at: string | null
          subscribed_apps_at: string | null
          last_registration_error: string | null
          account_id: string
          meta_app_id: string | null
          meta_app_secret_encrypted: string | null
          webhook_token: string
        }
        Insert: {
          id?: string
          user_id?: string | null
          phone_number_id: string
          waba_id?: string | null
          access_token: string
          verify_token?: string | null
          status?: string
          connected_at?: string | null
          created_at?: string | null
          updated_at?: string | null
          registered_at?: string | null
          subscribed_apps_at?: string | null
          last_registration_error?: string | null
          account_id: string
          meta_app_id?: string | null
          meta_app_secret_encrypted?: string | null
          webhook_token?: string
        }
        Update: {
          id?: string
          user_id?: string | null
          phone_number_id?: string
          waba_id?: string | null
          access_token?: string
          verify_token?: string | null
          status?: string
          connected_at?: string | null
          created_at?: string | null
          updated_at?: string | null
          registered_at?: string | null
          subscribed_apps_at?: string | null
          last_registration_error?: string | null
          account_id?: string
          meta_app_id?: string | null
          meta_app_secret_encrypted?: string | null
          webhook_token?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_config_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_config_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      workspace_permission_rules: {
        Row: {
          permission: string
          default_min_role: Database["public"]["Enums"]["account_role_enum"]
          grant_min_role: Database["public"]["Enums"]["account_role_enum"]
        }
        Insert: {
          permission: string
          default_min_role: Database["public"]["Enums"]["account_role_enum"]
          grant_min_role: Database["public"]["Enums"]["account_role_enum"]
        }
        Update: {
          permission?: string
          default_min_role?: Database["public"]["Enums"]["account_role_enum"]
          grant_min_role?: Database["public"]["Enums"]["account_role_enum"]
        }
        Relationships: []
      }
      workspace_role_permissions: {
        Row: {
          account_id: string
          role: Database["public"]["Enums"]["account_role_enum"]
          permission: string
          allowed: boolean
          updated_by: string | null
          updated_at: string
        }
        Insert: {
          account_id: string
          role: Database["public"]["Enums"]["account_role_enum"]
          permission: string
          allowed: boolean
          updated_by?: string | null
          updated_at?: string
        }
        Update: {
          account_id?: string
          role?: Database["public"]["Enums"]["account_role_enum"]
          permission?: string
          allowed?: boolean
          updated_by?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_role_permissions_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workspace_role_permissions_permission_fkey"
            columns: ["permission"]
            isOneToOne: false
            referencedRelation: "workspace_permission_rules"
            referencedColumns: ["permission"]
          },
          {
            foreignKeyName: "workspace_role_permissions_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
    }
    Views: { [_ in never]: never }
    Functions: {
      _bcast_bump: {
        Args: { bid: string; col: string; delta: number }
        Returns: undefined
      }
      _bcast_cols_for_status: {
        Args: { s: string }
        Returns: string[]
      }
      account_role_rank: {
        Args: { value: Database["public"]["Enums"]["account_role_enum"] }
        Returns: number
      }
      account_user_has_permission: {
        Args: { target_account_id: string; target_user_id: string; target_permission: string }
        Returns: boolean
      }
      acknowledge_inbox_messages: {
        Args: { p_conversation_id: string; p_message_ids: string[] }
        Returns: Json
      }
      ai_search_text: {
        Args: { p_text: string }
        Returns: string
      }
      ai_summary_backlog: {
        Args: { p_account: string; p_since: string }
        Returns: { conversation_id: string; has_note: boolean }[]
      }
      ai_summary_run_status: {
        Args: { p_account: string; p_since: string }
        Returns: { missing: number; outdated: number; pending: number; ahead: number; started_at: string; stopped_at: string; done: number; failed: number; cancelled: number; last_error: string }[]
      }
      ai_usage_report: {
        Args: { p_days: number }
        Returns: Json
      }
      apply_message_status: {
        Args: { p_account: string; p_wamid: string; p_status: string; p_at?: string; p_error_code?: number; p_error_title?: string; p_error_details?: string }
        Returns: string[]
      }
      audit_actor: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      begin_ai_reply: {
        Args: { p_account: string; p_conversation: string; p_contact: string; p_kind: string; p_source: string; p_activity: string }
        Returns: { dispatch_id: string; decision: string; reply_count: number }[]
      }
      broadcast_opted_out_contacts: {
        Args: Record<PropertyKey, never>
        Returns: { id: string }[]
      }
      call_available_agents: {
        Args: { p_account: string; p_at: string }
        Returns: string[]
      }
      call_next_shift: {
        Args: { p_account: string; p_user: string }
        Returns: string
      }
      call_working_deadline: {
        Args: { p_account: string; p_user: string; p_from: string; p_minutes: number }
        Returns: string
      }
      campaign_report: {
        Args: { p_since: string; p_until: string }
        Returns: Json
      }
      can_manage_account_role: {
        Args: { target_account_id: string; target_role: Database["public"]["Enums"]["account_role_enum"] }
        Returns: boolean
      }
      can_read_call_message: {
        Args: { p_conversation: string; p_call: string }
        Returns: boolean
      }
      cancel_broadcast: {
        Args: { p_account: string; p_broadcast: string }
        Returns: boolean
      }
      chat_media_path: {
        Args: { p_url: string; p_account: string }
        Returns: string
      }
      claim_ai_embedding_backlog: {
        Args: { p_limit: number }
        Returns: { account_id: string; id: string; content: string }[]
      }
      claim_ai_reply_slot: {
        Args: { conversation_id: string; max_replies: number }
        Returns: boolean
      }
      claim_ai_summary_job: {
        Args: Record<PropertyKey, never>
        Returns: { conversation_id: string; request_version: number; lease_token: string; attempts: number }[]
      }
      claim_automation_wait: {
        Args: { p_token: string; p_stale_seconds?: number }
        Returns: Database["public"]["Tables"]["automation_pending_executions"]["Row"][]
      }
      claim_background_job: {
        Args: { p_lanes: Json; p_lease_seconds?: number }
        Returns: { id: number; account_id: string; kind: string; payload: Json; attempts: number; lease_token: string; created_at: string; started_at: string }[]
      }
      claim_broadcast_recipient: {
        Args: { p_account: string; p_broadcast: string }
        Returns: { state: string; recipient_id: string; phone: string; send_params: Json }[]
      }
      claim_flow_run: {
        Args: { p_run: string; p_token: string; p_lease_seconds?: number }
        Returns: Database["public"]["Tables"]["flow_runs"]["Row"][]
      }
      claim_next_ai_summary_job: {
        Args: { p_served: string[] }
        Returns: { conversation_id: string; account_id: string; request_version: number; lease_token: string; attempts: number }[]
      }
      contact_stages: {
        Args: { p_contact_ids: string[] }
        Returns: Json
      }
      currency_code: {
        Args: { p_currency: string }
        Returns: string
      }
      dashboard_message_series: {
        Args: { p_days: number }
        Returns: Json
      }
      dashboard_metrics: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      dashboard_open_deals: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      dashboard_response_time: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      enqueue_ai_summary_job: {
        Args: { target_conversation_id: string }
        Returns: undefined
      }
      enqueue_background_jobs: {
        Args: { p_jobs: Json }
        Returns: { id: number; account_id: string; kind: string; dedupe_key: string; attempts: number; lease_token: string; created_at: string; started_at: string }[]
      }
      enqueue_due_ai_summary_jobs: {
        Args: { tick_at?: string; batch_size?: number }
        Returns: { scanned: number; queued: number }[]
      }
      enter_flow_node: {
        Args: { p_run: string; p_token: string; p_node: string; p_lease_seconds?: number }
        Returns: boolean
      }
      erase_call_document: {
        Args: { p_account: string; p_session: string }
        Returns: boolean
      }
      escalate_whatsapp_call: {
        Args: { p_account: string; p_session: string }
        Returns: string[]
      }
      expire_flow_runs: {
        Args: { p_account?: string; p_contact?: string }
        Returns: number
      }
      expire_manual_ai_summaries: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      extend_background_job: {
        Args: { p_id: number; p_token: string; p_lease_seconds?: number }
        Returns: boolean
      }
      fail_manual_ai_summary: {
        Args: { target_conversation_id: string; token: string; p_code: string; p_give_up: boolean; p_close: boolean }
        Returns: boolean
      }
      filter_contacts_by_tags: {
        Args: { p_tag_ids: string[]; p_search?: string; p_limit?: number; p_offset?: number; p_source?: string }
        Returns: { contact: Database["public"]["Tables"]["contacts"]["Row"]; total_count: number }[]
      }
      finish_ai_handoff: {
        Args: { p_account: string; p_conversation: string; p_dispatch: string; p_reason: string; p_summary: string; p_target: string }
        Returns: string[]
      }
      finish_ai_summary_job: {
        Args: { target_conversation_id: string; token: string; claimed_request_version: number; summarized_version?: number; fingerprint?: string; summary_text?: string; skipped_attachments?: string[] }
        Returns: boolean
      }
      finish_background_job: {
        Args: { p_id: number; p_token: string; p_outcome: string; p_retry_seconds?: number; p_error?: string }
        Returns: boolean
      }
      finish_whatsapp_call: {
        Args: { p_account: string; p_line: string; p_call: string; p_conversation: string; p_contact: string; p_duration: number; p_at: string; p_signal: string; p_direction?: string }
        Returns: string
      }
      get_whatsapp_connection_status: {
        Args: { target_account_id: string }
        Returns: string
      }
      get_workspace_permission_settings: {
        Args: { target_account_id: string }
        Returns: { permission: string; role: Database["public"]["Enums"]["account_role_enum"]; default_allowed: boolean; override_allowed: boolean; configurable: boolean }[]
      }
      get_workspace_permissions: {
        Args: { target_account_id: string }
        Returns: string[]
      }
      give_up_manual_ai_summary: {
        Args: { p_conversation: string }
        Returns: boolean
      }
      has_account_permission: {
        Args: { target_account_id: string; target_permission: string }
        Returns: boolean
      }
      inbox_changed: {
        Args: { p_since: string }
        Returns: Database["public"]["Tables"]["conversations"]["Row"][]
      }
      inbox_companies: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      inbox_page: {
        Args: { p_status?: string; p_queue?: string; p_search?: string; p_tag_ids?: string[]; p_company?: string; p_unreplied?: boolean; p_oldest_first?: boolean; p_cursor_at?: string; p_cursor_id?: string; p_limit?: number }
        Returns: Database["public"]["Tables"]["conversations"]["Row"][]
      }
      inbox_pulse: {
        Args: { p_since?: string }
        Returns: Json
      }
      increment_automation_execution_count: {
        Args: { p_automation_id: string }
        Returns: undefined
      }
      increment_flow_execution_count: {
        Args: { p_flow_id: string }
        Returns: undefined
      }
      increment_tracked_link_clicks: {
        Args: { p_link_id: string }
        Returns: undefined
      }
      invitation_author_can_invite: {
        Args: { p_account: string; p_author: string; p_role: Database["public"]["Enums"]["account_role_enum"] }
        Returns: boolean
      }
      is_account_member: {
        Args: { target_account_id: string; min_role?: Database["public"]["Enums"]["account_role_enum"] }
        Returns: boolean
      }
      least_loaded_member: {
        Args: { p_account_id: string }
        Returns: string
      }
      link_whatsapp_user: {
        Args: { p_account: string; p_contact: string; p_wa_user_id: string; p_alias?: string; p_phone?: string; p_previous?: string }
        Returns: string[]
      }
      lock_message_status: {
        Args: { p_account: string; p_wamid: string }
        Returns: undefined
      }
      match_ai_knowledge_fts: {
        Args: { p_account_id: string; p_query: string; p_match_count: number }
        Returns: { id: string; content: string; rank: number }[]
      }
      match_ai_knowledge_semantic: {
        Args: { p_account_id: string; p_query_embedding: string; p_match_count: number }
        Returns: { id: string; content: string; distance: number }[]
      }
      member_account: {
        Args: { min_role?: Database["public"]["Enums"]["account_role_enum"] }
        Returns: string
      }
      merge_contact_group: {
        Args: { p_ids: string[] }
        Returns: number
      }
      merge_duplicate_contacts: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      merge_duplicate_conversations: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      message_failure_text: {
        Args: { p_code: number; p_title: string; p_details: string }
        Returns: string
      }
      message_status_advances: {
        Args: { p_from: string; p_to: string }
        Returns: boolean
      }
      next_ai_summary_deadline: {
        Args: { after_time: string; daily_time: string; time_zone: string }
        Returns: string
      }
      operations_snapshot: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      opt_in_call_transcription: {
        Args: { p_account: string; p_call: string; p_contact: string }
        Returns: string
      }
      peek_invitation: {
        Args: { p_token_hash: string }
        Returns: Json
      }
      permitted_account: {
        Args: { target_permission: string }
        Returns: string
      }
      pipeline_board: {
        Args: { p_pipeline_id: string; p_assigned_to?: string; p_per_stage?: number }
        Returns: Database["public"]["Tables"]["deals"]["Row"][]
      }
      pipeline_summary: {
        Args: { p_pipeline_id: string }
        Returns: Json
      }
      process_due_tasks: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      prune_expired_ai_memory: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      purge_technical_records: {
        Args: { p_kind: string; p_limit?: number }
        Returns: number
      }
      queue_broadcast: {
        Args: { p_account: string; p_broadcast: string; p_delay_seconds?: number }
        Returns: boolean
      }
      recompute_broadcast_counts: {
        Args: { bid: string }
        Returns: undefined
      }
      record_ai_reply_skip: {
        Args: { p_account: string; p_conversation: string; p_kind: string; p_source: string; p_activity: string; p_outcome: string; p_reason?: string; p_error_code?: string }
        Returns: undefined
      }
      record_audit_event: {
        Args: { p_account: string; p_actor: string; p_action: string; p_details?: Json }
        Returns: undefined
      }
      record_call_transcription_consent: {
        Args: { p_account: string; p_contact: string; p_actor: string; p_granted: boolean; p_source: string; p_reference: string; p_purpose: string; p_valid_until: string }
        Returns: string
      }
      record_conversation_ad: {
        Args: { p_event: Database["public"]["Tables"]["attribution_events"]["Row"]; p_album: boolean }
        Returns: boolean
      }
      record_cron_run: {
        Args: { p_name: string; p_ok: boolean; p_processed: number; p_failed: number; p_duration_ms: number; p_oldest_pending_at?: string }
        Returns: undefined
      }
      record_inbound_message: {
        Args: { p_account: string; p_conversation: string; p_wamid: string; p_at: string; p_content_type: string; p_content_text: string; p_preview: string; p_media_url?: string; p_reply_to?: string; p_interactive_reply_id?: string }
        Returns: boolean
      }
      record_inbound_message_job: {
        Args: { p_account: string; p_conversation: string; p_wamid: string; p_at: string; p_content_type: string; p_content_text: string; p_preview: string; p_media_url: string; p_reply_to: string; p_interactive_reply_id: string; p_kind: string; p_turn: Json }
        Returns: boolean
      }
      record_webhook_failure: {
        Args: { endpoint_id: string; max_failures: number }
        Returns: undefined
      }
      record_webhook_result: {
        Args: { p_account: string; p_endpoint: string; p_ok: boolean; p_max_failures?: number; p_warn_after?: string; p_disable_after?: string }
        Returns: string
      }
      record_whatsapp_call_grant: {
        Args: { p_account: string; p_line: string; p_recipient: string; p_message: string; p_granted: boolean; p_at: string }
        Returns: undefined
      }
      redeem_invitation: {
        Args: { p_token_hash: string }
        Returns: string
      }
      reference_account: {
        Args: { p_kind: string; p_id: string }
        Returns: string
      }
      register_web_push: {
        Args: { p_account_id: string; p_user_id: string; p_endpoint: string; p_p256dh: string; p_auth: string }
        Returns: boolean
      }
      release_contact_phone: {
        Args: { p_account: string; p_contact: string; p_note: string }
        Returns: undefined
      }
      release_manual_ai_summaries: {
        Args: { p_account: string }
        Returns: number
      }
      remember_ai_contact: {
        Args: { p_account: string; p_contact: string; p_message: string; p_values: Json; p_activity: string }
        Returns: undefined
      }
      remove_account_member: {
        Args: { p_user_id: string }
        Returns: string
      }
      renew_ai_summary_job: {
        Args: { target_conversation_id: string; token: string }
        Returns: boolean
      }
      reopen_due_conversations: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      replace_ai_knowledge_chunks: {
        Args: { p_account: string; p_document: string; p_chunks: Json }
        Returns: undefined
      }
      replace_automation_steps: {
        Args: { p_automation: string; p_steps: Json }
        Returns: undefined
      }
      report_scope: {
        Args: Record<PropertyKey, never>
        Returns: Record<string, unknown>
      }
      reserve_ai_reply: {
        Args: { p_account: string; p_conversation: string; p_dispatch: string; p_transfer: boolean }
        Returns: boolean
      }
      retry_ai_summary_job: {
        Args: { target_conversation_id: string; token: string; retry_after_seconds: number }
        Returns: undefined
      }
      review_ai_learning: {
        Args: { p_account: string; p_proposal: string; p_user: string; p_approve: boolean; p_title: string; p_content: string }
        Returns: boolean
      }
      save_ai_embeddings: {
        Args: { p_account: string; p_rows: Json }
        Returns: undefined
      }
      save_flow: {
        Args: { p_flow: string; p_account: string; p_expected_status: string; p_patch: Json; p_nodes?: Json }
        Returns: string
      }
      schedule_automation_wait: {
        Args: { p_automation: string; p_step: string; p_contact: string; p_log: string; p_context: Json; p_delay_seconds: number; p_stop_at?: string }
        Returns: string
      }
      set_broadcast_opt_out: {
        Args: { p_account: string; p_contact: string; p_opted_out: boolean; p_source: string; p_user?: string }
        Returns: boolean
      }
      set_member_role: {
        Args: { p_user_id: string; p_new_role: Database["public"]["Enums"]["account_role_enum"] }
        Returns: undefined
      }
      set_workspace_role_permission: {
        Args: { target_account_id: string; target_role: Database["public"]["Enums"]["account_role_enum"]; target_permission: string; target_allowed: boolean }
        Returns: undefined
      }
      start_ai_summary_run: {
        Args: { p_account: string; p_since: string }
        Returns: number
      }
      start_broadcast: {
        Args: { p_account: string; p_broadcast: string }
        Returns: boolean
      }
      stop_ai_summary_run: {
        Args: { p_account: string }
        Returns: undefined
      }
      touch_presence: {
        Args: { p_status?: string }
        Returns: undefined
      }
      transfer_account_ownership: {
        Args: { p_new_owner_user_id: string }
        Returns: undefined
      }
      transfer_ai_request: {
        Args: { p_account: string; p_conversation: string; p_contact: string; p_source: string; p_activity: string; p_reason: string; p_summary: string; p_target: string }
        Returns: { dispatch_id: string; notice: boolean; recipients: string[] }[]
      }
      transfer_flow_conversation: {
        Args: { p_account: string; p_conversation: string; p_target: string; p_summary: string }
        Returns: string[]
      }
      unused_chat_media: {
        Args: { p_account: string; p_paths: string[] }
        Returns: string[]
      }
      update_conversation_last_message: {
        Args: { p_conversation_id: string; p_last_message_text: string; p_last_message_at?: string; p_increment_unread?: boolean }
        Returns: undefined
      }
      web_push_recipients: {
        Args: { p_account_id: string; p_user_ids: string[]; p_kind: string }
        Returns: { endpoint: string; p256dh: string; auth: string }[]
      }
      without_person: {
        Args: { p_value: Json; p_ids: string[] }
        Returns: Json
      }
      write_audit: {
        Args: { p_account: string; p_action: string; p_target: string; p_details: Json; p_actor?: string }
        Returns: undefined
      }
    }
    Enums: {
      account_role_enum: "owner" | "admin" | "supervisor" | "agent" | "viewer"
    }
    CompositeTypes: { [_ in never]: never }
  }
}

type DefaultSchema = Database[Extract<keyof Database, "public">]

export type Tables<T extends keyof DefaultSchema["Tables"]> = DefaultSchema["Tables"][T]["Row"]
export type TablesInsert<T extends keyof DefaultSchema["Tables"]> = DefaultSchema["Tables"][T]["Insert"]
export type TablesUpdate<T extends keyof DefaultSchema["Tables"]> = DefaultSchema["Tables"][T]["Update"]
export type Enums<T extends keyof DefaultSchema["Enums"]> = DefaultSchema["Enums"][T]
