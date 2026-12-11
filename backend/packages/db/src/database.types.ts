export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      audit_log: {
        Row: {
          action: string
          actor_id: string | null
          actor_type: string
          after: Json | null
          at: string
          before: Json | null
          bot_id: string | null
          firm_id: string | null
          id: number
          meta: NonNullable<Json>
          record_id: string | null
          table_name: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          actor_type: string
          after?: Json | null
          at?: string
          before?: Json | null
          bot_id?: string | null
          firm_id?: string | null
          id?: never
          meta?: NonNullable<Json>
          record_id?: string | null
          table_name?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          actor_type?: string
          after?: Json | null
          at?: string
          before?: Json | null
          bot_id?: string | null
          firm_id?: string | null
          id?: never
          meta?: NonNullable<Json>
          record_id?: string | null
          table_name?: string | null
        }
        Relationships: []
      }
      billing_settings: {
        Row: {
          auto_pay_enabled: boolean
          consolidated_invoices_enabled: boolean
          created_at: string
          created_by: string | null
          currency_code: string
          default_payment_terms_days: number
          firm_id: string
          id: string
          invoice_prefix: string
          late_fee_amount: number
          late_fee_enabled: boolean
          late_fee_grace_period_days: number
          late_fee_interval_days: number
          maximum_late_fee: number | null
          next_invoice_number: number
          settings: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          auto_pay_enabled?: boolean
          consolidated_invoices_enabled?: boolean
          created_at?: string
          created_by?: string | null
          currency_code?: string
          default_payment_terms_days?: number
          firm_id: string
          id?: string
          invoice_prefix?: string
          late_fee_amount?: number
          late_fee_enabled?: boolean
          late_fee_grace_period_days?: number
          late_fee_interval_days?: number
          maximum_late_fee?: number | null
          next_invoice_number?: number
          settings?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          auto_pay_enabled?: boolean
          consolidated_invoices_enabled?: boolean
          created_at?: string
          created_by?: string | null
          currency_code?: string
          default_payment_terms_days?: number
          firm_id?: string
          id?: string
          invoice_prefix?: string
          late_fee_amount?: number
          late_fee_enabled?: boolean
          late_fee_grace_period_days?: number
          late_fee_interval_days?: number
          maximum_late_fee?: number | null
          next_invoice_number?: number
          settings?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "billing_settings_firm_fk"
            columns: ["firm_id"]
            isOneToOne: true
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      bot_runs: {
        Row: {
          at: string
          bot_id: string
          email_status: string
          error: string | null
          firm_id: string
          id: string
          input_tokens: number | null
          model: string | null
          output: string
          output_tokens: number | null
          recipients: string[]
          run_by: string | null
          status: string
          trigger: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          bot_id: string
          email_status?: string
          error?: string | null
          firm_id: string
          id?: string
          input_tokens?: number | null
          model?: string | null
          output?: string
          output_tokens?: number | null
          recipients?: string[]
          run_by?: string | null
          status: string
          trigger: string
        }
        Update: {
          at?: string
          bot_id?: string
          email_status?: string
          error?: string | null
          firm_id?: string
          id?: string
          input_tokens?: number | null
          model?: string | null
          output?: string
          output_tokens?: number | null
          recipients?: string[]
          run_by?: string | null
          status?: string
          trigger?: string
        }
        Relationships: [
          {
            foreignKeyName: "bot_runs_bot_id_fkey"
            columns: ["bot_id"]
            isOneToOne: false
            referencedRelation: "bots"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bot_runs_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      bots: {
        Row: {
          actions: string[]
          active: boolean
          created_at: string
          deliver_pdf: boolean
          deliver_to: string[]
          description: string
          external: string[]
          firm_id: string
          id: string
          instructions: string
          last_run_at: string | null
          model: string
          name: string
          runs: number
          schedule_days: number[]
          schedule_enabled: boolean
          schedule_time: string
          schedule_tz: string
          tools: string[]
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          actions?: string[]
          active?: boolean
          created_at?: string
          deliver_pdf?: boolean
          deliver_to?: string[]
          description?: string
          external?: string[]
          firm_id: string
          id?: string
          instructions?: string
          last_run_at?: string | null
          model?: string
          name: string
          runs?: number
          schedule_days?: number[]
          schedule_enabled?: boolean
          schedule_time?: string
          schedule_tz?: string
          tools?: string[]
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          actions?: string[]
          active?: boolean
          created_at?: string
          deliver_pdf?: boolean
          deliver_to?: string[]
          description?: string
          external?: string[]
          firm_id?: string
          id?: string
          instructions?: string
          last_run_at?: string | null
          model?: string
          name?: string
          runs?: number
          schedule_days?: number[]
          schedule_enabled?: boolean
          schedule_time?: string
          schedule_tz?: string
          tools?: string[]
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bots_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      campaign_folders: {
        Row: {
          created_at: string
          firm_id: string
          id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          firm_id: string
          id?: string
          name: string
        }
        Update: {
          created_at?: string
          firm_id?: string
          id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaign_folders_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      campaign_recipients: {
        Row: {
          campaign_id: string
          channel: string
          firm_id: string
          id: string
          lead_id: string | null
          name: string
          opened: boolean
          provider_id: string | null
          replied: boolean
          score: number | null
          sent_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          campaign_id: string
          channel: string
          firm_id: string
          id?: string
          lead_id?: string | null
          name: string
          opened?: boolean
          provider_id?: string | null
          replied?: boolean
          score?: number | null
          sent_at?: string | null
          status: string
        }
        Update: {
          campaign_id?: string
          channel?: string
          firm_id?: string
          id?: string
          lead_id?: string | null
          name?: string
          opened?: boolean
          provider_id?: string | null
          replied?: boolean
          score?: number | null
          sent_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaign_recipients_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_recipients_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_recipients_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      campaigns: {
        Row: {
          active: boolean
          audience: string | null
          body: string
          channel: string
          created_at: string
          draft: boolean
          firm_id: string
          folder_id: string | null
          id: string
          kind: string
          metric: string | null
          name: string
          sent_at: string | null
          steps: number
          subject: string
          tags: NonNullable<Json>
          trigger: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          audience?: string | null
          body: string
          channel: string
          created_at?: string
          draft?: boolean
          firm_id: string
          folder_id?: string | null
          id?: string
          kind: string
          metric?: string | null
          name: string
          sent_at?: string | null
          steps?: number
          subject?: string
          tags?: NonNullable<Json>
          trigger?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          audience?: string | null
          body?: string
          channel?: string
          created_at?: string
          draft?: boolean
          firm_id?: string
          folder_id?: string | null
          id?: string
          kind?: string
          metric?: string | null
          name?: string
          sent_at?: string | null
          steps?: number
          subject?: string
          tags?: NonNullable<Json>
          trigger?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaigns_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaigns_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "campaign_folders"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_messages: {
        Row: {
          action: Json | null
          conversation_id: string
          created_at: string
          firm_id: string
          id: string
          input_tokens: number | null
          model: string | null
          output_tokens: number | null
          role: string
          steps: string[]
          text: string
        }
        ComputedFields: never
        Insert: {
          action?: Json | null
          conversation_id: string
          created_at?: string
          firm_id: string
          id?: string
          input_tokens?: number | null
          model?: string | null
          output_tokens?: number | null
          role: string
          steps?: string[]
          text?: string
        }
        Update: {
          action?: Json | null
          conversation_id?: string
          created_at?: string
          firm_id?: string
          id?: string
          input_tokens?: number | null
          model?: string | null
          output_tokens?: number | null
          role?: string
          steps?: string[]
          text?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_messages_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      connector_secrets: {
        Row: {
          connected_at: string
          connected_by: string | null
          data: NonNullable<Json>
          firm_id: string
          hook: string
          provider: string
        }
        ComputedFields: never
        Insert: {
          connected_at?: string
          connected_by?: string | null
          data?: NonNullable<Json>
          firm_id: string
          hook?: string
          provider: string
        }
        Update: {
          connected_at?: string
          connected_by?: string | null
          data?: NonNullable<Json>
          firm_id?: string
          hook?: string
          provider?: string
        }
        Relationships: [
          {
            foreignKeyName: "connector_secrets_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          bot_id: string | null
          created_at: string
          firm_id: string
          id: string
          title: string
          unread: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          bot_id?: string | null
          created_at?: string
          firm_id: string
          id?: string
          title?: string
          unread?: boolean
          updated_at?: string
          user_id?: string
        }
        Update: {
          bot_id?: string | null
          created_at?: string
          firm_id?: string
          id?: string
          title?: string
          unread?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversations_bot_id_fkey"
            columns: ["bot_id"]
            isOneToOne: false
            referencedRelation: "bots"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      documents: {
        Row: {
          active: boolean
          category: string
          created_at: string
          description: string
          fields: NonNullable<Json>
          file_name: string | null
          file_path: string | null
          file_size: number | null
          file_type: string | null
          firm_id: string
          id: string
          name: string
          updated_at: string
          updated_by: string | null
          uploaded_at: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          category?: string
          created_at?: string
          description?: string
          fields?: NonNullable<Json>
          file_name?: string | null
          file_path?: string | null
          file_size?: number | null
          file_type?: string | null
          firm_id: string
          id?: string
          name: string
          updated_at?: string
          updated_by?: string | null
          uploaded_at?: string | null
        }
        Update: {
          active?: boolean
          category?: string
          created_at?: string
          description?: string
          fields?: NonNullable<Json>
          file_name?: string | null
          file_path?: string | null
          file_size?: number | null
          file_type?: string | null
          firm_id?: string
          id?: string
          name?: string
          updated_at?: string
          updated_by?: string | null
          uploaded_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "documents_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      email_logs: {
        Row: {
          attachments: NonNullable<Json>
          attempt_count: number
          bcc_emails: NonNullable<Json>
          cc_emails: NonNullable<Json>
          created_at: string
          created_by: string | null
          delivered_at: string | null
          entity_id: string | null
          entity_type: string | null
          error_message: string | null
          event_type: string
          firm_id: string
          id: string
          idempotency_key: string | null
          metadata: NonNullable<Json>
          provider: string
          provider_message_id: string | null
          queued_at: string
          sent_at: string | null
          status: string
          subject: string
          to_emails: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attachments?: NonNullable<Json>
          attempt_count?: number
          bcc_emails?: NonNullable<Json>
          cc_emails?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          delivered_at?: string | null
          entity_id?: string | null
          entity_type?: string | null
          error_message?: string | null
          event_type: string
          firm_id: string
          id?: string
          idempotency_key?: string | null
          metadata?: NonNullable<Json>
          provider: string
          provider_message_id?: string | null
          queued_at?: string
          sent_at?: string | null
          status?: string
          subject: string
          to_emails?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          attachments?: NonNullable<Json>
          attempt_count?: number
          bcc_emails?: NonNullable<Json>
          cc_emails?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          delivered_at?: string | null
          entity_id?: string | null
          entity_type?: string | null
          error_message?: string | null
          event_type?: string
          firm_id?: string
          id?: string
          idempotency_key?: string | null
          metadata?: NonNullable<Json>
          provider?: string
          provider_message_id?: string | null
          queued_at?: string
          sent_at?: string | null
          status?: string
          subject?: string
          to_emails?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_logs_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      email_outbox: {
        Row: {
          attachment_refs: NonNullable<Json>
          created_at: string
          email_log_id: string
          from_email: string
          html_body: string
          reply_to: string | null
          text_body: string | null
        }
        ComputedFields: never
        Insert: {
          attachment_refs?: NonNullable<Json>
          created_at?: string
          email_log_id: string
          from_email: string
          html_body: string
          reply_to?: string | null
          text_body?: string | null
        }
        Update: {
          attachment_refs?: NonNullable<Json>
          created_at?: string
          email_log_id?: string
          from_email?: string
          html_body?: string
          reply_to?: string | null
          text_body?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "email_outbox_email_log_id_fkey"
            columns: ["email_log_id"]
            isOneToOne: true
            referencedRelation: "email_logs"
            referencedColumns: ["id"]
          },
        ]
      }
      engagement_packets: {
        Row: {
          amount: number | null
          auto: boolean
          currency: string | null
          document_hash: string | null
          firm_id: string
          id: string
          items: NonNullable<Json>
          last_emailed_at: string | null
          lead_id: string
          link_expires_at: string | null
          link_version: number
          meeting_id: string | null
          paid_at: string | null
          payment_reminders: number
          payment_requested_at: string | null
          payment_status: string
          provider_ref: string | null
          reminders: number
          sent_at: string
          sent_to: string | null
          signed_at: string | null
          signed_by: string | null
          signed_file_path: string | null
          signed_ip: string | null
          signed_user_agent: string | null
          status: string
          stripe_payment_intent: string | null
          stripe_session_id: string | null
          viewed_at: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          auto?: boolean
          currency?: string | null
          document_hash?: string | null
          firm_id: string
          id?: string
          items?: NonNullable<Json>
          last_emailed_at?: string | null
          lead_id: string
          link_expires_at?: string | null
          link_version?: number
          meeting_id?: string | null
          paid_at?: string | null
          payment_reminders?: number
          payment_requested_at?: string | null
          payment_status?: string
          provider_ref?: string | null
          reminders?: number
          sent_at?: string
          sent_to?: string | null
          signed_at?: string | null
          signed_by?: string | null
          signed_file_path?: string | null
          signed_ip?: string | null
          signed_user_agent?: string | null
          status?: string
          stripe_payment_intent?: string | null
          stripe_session_id?: string | null
          viewed_at?: string | null
        }
        Update: {
          amount?: number | null
          auto?: boolean
          currency?: string | null
          document_hash?: string | null
          firm_id?: string
          id?: string
          items?: NonNullable<Json>
          last_emailed_at?: string | null
          lead_id?: string
          link_expires_at?: string | null
          link_version?: number
          meeting_id?: string | null
          paid_at?: string | null
          payment_reminders?: number
          payment_requested_at?: string | null
          payment_status?: string
          provider_ref?: string | null
          reminders?: number
          sent_at?: string
          sent_to?: string | null
          signed_at?: string | null
          signed_by?: string | null
          signed_file_path?: string | null
          signed_ip?: string | null
          signed_user_agent?: string | null
          status?: string
          stripe_payment_intent?: string | null
          stripe_session_id?: string | null
          viewed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "engagement_packets_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "engagement_packets_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "engagement_packets_meeting_fk"
            columns: ["meeting_id"]
            isOneToOne: false
            referencedRelation: "meetings"
            referencedColumns: ["id"]
          },
        ]
      }
      firm_automations: {
        Row: {
          bot_id: string | null
          consult_events: string[]
          currency: string
          documents: string[]
          enabled: boolean
          firm_id: string
          onboarding_body: string
          onboarding_enabled: boolean
          onboarding_link: string
          onboarding_subject: string
          payment_amount: string
          payment_enabled: boolean
          review_first: boolean
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          bot_id?: string | null
          consult_events?: string[]
          currency?: string
          documents?: string[]
          enabled?: boolean
          firm_id: string
          onboarding_body?: string
          onboarding_enabled?: boolean
          onboarding_link?: string
          onboarding_subject?: string
          payment_amount?: string
          payment_enabled?: boolean
          review_first?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          bot_id?: string | null
          consult_events?: string[]
          currency?: string
          documents?: string[]
          enabled?: boolean
          firm_id?: string
          onboarding_body?: string
          onboarding_enabled?: boolean
          onboarding_link?: string
          onboarding_subject?: string
          payment_amount?: string
          payment_enabled?: boolean
          review_first?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "firm_automations_bot_id_fkey"
            columns: ["bot_id"]
            isOneToOne: false
            referencedRelation: "bots"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "firm_automations_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: true
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      firm_events: {
        Row: {
          duration_min: number
          firm_id: string
          id: string
          starts_at: string
          title: string
          who: string
        }
        ComputedFields: never
        Insert: {
          duration_min?: number
          firm_id: string
          id?: string
          starts_at: string
          title: string
          who?: string
        }
        Update: {
          duration_min?: number
          firm_id?: string
          id?: string
          starts_at?: string
          title?: string
          who?: string
        }
        Relationships: [
          {
            foreignKeyName: "firm_events_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      firm_members: {
        Row: {
          created_at: string
          firm_id: string
          full_name: string
          role: string
          title: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          firm_id: string
          full_name?: string
          role?: string
          title?: string
          user_id: string
        }
        Update: {
          created_at?: string
          firm_id?: string
          full_name?: string
          role?: string
          title?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "firm_members_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      firms: {
        Row: {
          addons: string[]
          created_at: string
          domain: string | null
          domain_checked_at: string | null
          domain_records: NonNullable<Json>
          domain_status: string
          email_brand_color: string
          email_footer: string
          email_logo_url: string | null
          email_signature: string
          id: string
          name: string
          phone_number: string | null
          practice_areas: string[]
          resend_domain_id: string | null
          text_status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          addons?: string[]
          created_at?: string
          domain?: string | null
          domain_checked_at?: string | null
          domain_records?: NonNullable<Json>
          domain_status?: string
          email_brand_color?: string
          email_footer?: string
          email_logo_url?: string | null
          email_signature?: string
          id?: string
          name: string
          phone_number?: string | null
          practice_areas?: string[]
          resend_domain_id?: string | null
          text_status?: string
          updated_at?: string
        }
        Update: {
          addons?: string[]
          created_at?: string
          domain?: string | null
          domain_checked_at?: string | null
          domain_records?: NonNullable<Json>
          domain_status?: string
          email_brand_color?: string
          email_footer?: string
          email_logo_url?: string | null
          email_signature?: string
          id?: string
          name?: string
          phone_number?: string | null
          practice_areas?: string[]
          resend_domain_id?: string | null
          text_status?: string
          updated_at?: string
        }
        Relationships: []
      }
      google_calendar_connections: {
        Row: {
          access_token: string | null
          connected_at: string
          email: string
          expires_at: string | null
          firm_id: string
          refresh_token: string
          scopes: string[]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          access_token?: string | null
          connected_at?: string
          email: string
          expires_at?: string | null
          firm_id: string
          refresh_token: string
          scopes?: string[]
          user_id: string
        }
        Update: {
          access_token?: string | null
          connected_at?: string
          email?: string
          expires_at?: string | null
          firm_id?: string
          refresh_token?: string
          scopes?: string[]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "google_calendar_connections_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      google_connections: {
        Row: {
          access_token: string | null
          connected_at: string
          connected_by: string | null
          email: string
          expires_at: string | null
          firm_id: string
          provider: string
          refresh_token: string
          scopes: string[]
        }
        ComputedFields: never
        Insert: {
          access_token?: string | null
          connected_at?: string
          connected_by?: string | null
          email: string
          expires_at?: string | null
          firm_id: string
          provider?: string
          refresh_token: string
          scopes?: string[]
        }
        Update: {
          access_token?: string | null
          connected_at?: string
          connected_by?: string | null
          email?: string
          expires_at?: string | null
          firm_id?: string
          provider?: string
          refresh_token?: string
          scopes?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "google_connections_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      installments: {
        Row: {
          amount_paid: number
          balance_due: number | null
          created_at: string
          due_date: string
          firm_id: string
          id: string
          installment_number: number
          installment_type: string
          notes: string | null
          original_due_date: string | null
          paid_at: string | null
          payment_plan_id: string
          scheduled_amount: number
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_paid?: number
          balance_due?: never
          created_at?: string
          due_date: string
          firm_id: string
          id?: string
          installment_number: number
          installment_type?: string
          notes?: string | null
          original_due_date?: string | null
          paid_at?: string | null
          payment_plan_id: string
          scheduled_amount: number
          status?: string
          updated_at?: string
        }
        Update: {
          amount_paid?: number
          balance_due?: never
          created_at?: string
          due_date?: string
          firm_id?: string
          id?: string
          installment_number?: number
          installment_type?: string
          notes?: string | null
          original_due_date?: string | null
          paid_at?: string | null
          payment_plan_id?: string
          scheduled_amount?: number
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "installments_firm_fk"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "installments_plan_fk"
            columns: ["payment_plan_id", "firm_id"]
            isOneToOne: false
            referencedRelation: "payment_plans"
            referencedColumns: ["id", "firm_id"]
          },
        ]
      }
      integrations: {
        Row: {
          connected_at: string | null
          enabled: boolean
          firm_id: string
          provider: string
          settings: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          connected_at?: string | null
          enabled?: boolean
          firm_id: string
          provider: string
          settings?: NonNullable<Json>
        }
        Update: {
          connected_at?: string | null
          enabled?: boolean
          firm_id?: string
          provider?: string
          settings?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "integrations_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_email_logs: {
        Row: {
          created_at: string
          created_by: string | null
          error_message: string | null
          firm_id: string
          id: string
          invoice_id: string
          provider: string
          recipient_email: string
          sent_at: string | null
          status: string
          subject: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          error_message?: string | null
          firm_id: string
          id?: string
          invoice_id: string
          provider: string
          recipient_email: string
          sent_at?: string | null
          status: string
          subject: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          error_message?: string | null
          firm_id?: string
          id?: string
          invoice_id?: string
          provider?: string
          recipient_email?: string
          sent_at?: string | null
          status?: string
          subject?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_email_logs_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_email_logs_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_items: {
        Row: {
          created_at: string
          description: string
          firm_id: string
          id: string
          invoice_id: string
          line_subtotal: number | null
          line_tax: number | null
          line_total: number | null
          quantity: number
          tax_rate: number
          unit_price: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description: string
          firm_id: string
          id?: string
          invoice_id: string
          line_subtotal?: never
          line_tax?: never
          line_total?: never
          quantity?: number
          tax_rate?: number
          unit_price?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string
          firm_id?: string
          id?: string
          invoice_id?: string
          line_subtotal?: never
          line_tax?: never
          line_total?: never
          quantity?: number
          tax_rate?: number
          unit_price?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_items_firm_fk"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_items_invoice_firm_fk"
            columns: ["invoice_id", "firm_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id", "firm_id"]
          },
        ]
      }
      invoices: {
        Row: {
          amount_paid: number
          balance_due: number | null
          created_at: string
          created_by: string | null
          currency_code: string
          customer_email: string | null
          customer_name: string | null
          discount_amount: number
          due_date: string | null
          firm_id: string
          id: string
          invoice_number: string
          issue_date: string
          lead_id: string | null
          notes: string | null
          payment_terms: string | null
          status: string
          subtotal: number
          tax_amount: number
          total_amount: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_paid?: number
          balance_due?: never
          created_at?: string
          created_by?: string | null
          currency_code?: string
          customer_email?: string | null
          customer_name?: string | null
          discount_amount?: number
          due_date?: string | null
          firm_id: string
          id?: string
          invoice_number: string
          issue_date?: string
          lead_id?: string | null
          notes?: string | null
          payment_terms?: string | null
          status?: string
          subtotal?: number
          tax_amount?: number
          total_amount?: number
          updated_at?: string
        }
        Update: {
          amount_paid?: number
          balance_due?: never
          created_at?: string
          created_by?: string | null
          currency_code?: string
          customer_email?: string | null
          customer_name?: string | null
          discount_amount?: number
          due_date?: string | null
          firm_id?: string
          id?: string
          invoice_number?: string
          issue_date?: string
          lead_id?: string | null
          notes?: string | null
          payment_terms?: string | null
          status?: string
          subtotal?: number
          tax_amount?: number
          total_amount?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoices_firm_fk"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_lead_firm_fk"
            columns: ["lead_id", "firm_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id", "firm_id"]
          },
        ]
      }
      late_fees: {
        Row: {
          amount: number
          amount_paid: number
          assessed_date: string
          balance_due: number | null
          created_at: string
          created_by: string | null
          due_date: string | null
          fee_number: string
          fee_period_end: string
          fee_period_start: string
          firm_id: string
          id: string
          invoice_id: string
          notes: string | null
          reason: string | null
          status: string
          updated_at: string
          waived_at: string | null
          waived_by: string | null
          waiver_reason: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          amount_paid?: number
          assessed_date?: string
          balance_due?: never
          created_at?: string
          created_by?: string | null
          due_date?: string | null
          fee_number: string
          fee_period_end: string
          fee_period_start: string
          firm_id: string
          id?: string
          invoice_id: string
          notes?: string | null
          reason?: string | null
          status?: string
          updated_at?: string
          waived_at?: string | null
          waived_by?: string | null
          waiver_reason?: string | null
        }
        Update: {
          amount?: number
          amount_paid?: number
          assessed_date?: string
          balance_due?: never
          created_at?: string
          created_by?: string | null
          due_date?: string | null
          fee_number?: string
          fee_period_end?: string
          fee_period_start?: string
          firm_id?: string
          id?: string
          invoice_id?: string
          notes?: string | null
          reason?: string | null
          status?: string
          updated_at?: string
          waived_at?: string | null
          waived_by?: string | null
          waiver_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "late_fees_firm_fk"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "late_fees_invoice_fk"
            columns: ["invoice_id", "firm_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id", "firm_id"]
          },
        ]
      }
      lead_activities: {
        Row: {
          at: string
          cls: string
          created_by: string | null
          firm_id: string
          id: string
          lead_id: string
          quote: string | null
          text: string | null
          title: string
          type: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          cls?: string
          created_by?: string | null
          firm_id: string
          id?: string
          lead_id: string
          quote?: string | null
          text?: string | null
          title: string
          type: string
        }
        Update: {
          at?: string
          cls?: string
          created_by?: string | null
          firm_id?: string
          id?: string
          lead_id?: string
          quote?: string | null
          text?: string | null
          title?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_activities_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_activities_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_services: {
        Row: {
          firm_id: string
          lead_id: string
          service_id: string
        }
        ComputedFields: never
        Insert: {
          firm_id: string
          lead_id: string
          service_id: string
        }
        Update: {
          firm_id?: string
          lead_id?: string
          service_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_services_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_services_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_services_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          created_at: string
          email: string
          firm_id: string
          id: string
          lost_reason: string | null
          matter: string
          name: string
          notes: string
          opted_out: boolean
          owner_id: string | null
          phone: string
          practice: string
          source: string
          stage: string
          unsubscribe_token: string
          updated_at: string
          value: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string
          firm_id: string
          id?: string
          lost_reason?: string | null
          matter?: string
          name: string
          notes?: string
          opted_out?: boolean
          owner_id?: string | null
          phone?: string
          practice?: string
          source?: string
          stage?: string
          unsubscribe_token?: string
          updated_at?: string
          value?: number
        }
        Update: {
          created_at?: string
          email?: string
          firm_id?: string
          id?: string
          lost_reason?: string | null
          matter?: string
          name?: string
          notes?: string
          opted_out?: boolean
          owner_id?: string | null
          phone?: string
          practice?: string
          source?: string
          stage?: string
          unsubscribe_token?: string
          updated_at?: string
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "leads_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      meetings: {
        Row: {
          answers: NonNullable<Json>
          calendly_event: string | null
          calendly_invitee: string | null
          created_at: string
          ends_at: string | null
          event_type: string | null
          extracted: Json | null
          fireflies_id: string | null
          firm_id: string
          id: string
          invitee_email: string | null
          invitee_name: string | null
          invitee_phone: string | null
          is_consult: boolean
          lead_id: string | null
          note: string | null
          packet_id: string | null
          starts_at: string | null
          status: string
          summary: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          answers?: NonNullable<Json>
          calendly_event?: string | null
          calendly_invitee?: string | null
          created_at?: string
          ends_at?: string | null
          event_type?: string | null
          extracted?: Json | null
          fireflies_id?: string | null
          firm_id: string
          id?: string
          invitee_email?: string | null
          invitee_name?: string | null
          invitee_phone?: string | null
          is_consult?: boolean
          lead_id?: string | null
          note?: string | null
          packet_id?: string | null
          starts_at?: string | null
          status?: string
          summary?: string | null
          title?: string
          updated_at?: string
        }
        Update: {
          answers?: NonNullable<Json>
          calendly_event?: string | null
          calendly_invitee?: string | null
          created_at?: string
          ends_at?: string | null
          event_type?: string | null
          extracted?: Json | null
          fireflies_id?: string | null
          firm_id?: string
          id?: string
          invitee_email?: string | null
          invitee_name?: string | null
          invitee_phone?: string | null
          is_consult?: boolean
          lead_id?: string | null
          note?: string | null
          packet_id?: string | null
          starts_at?: string | null
          status?: string
          summary?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "meetings_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meetings_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meetings_packet_id_fkey"
            columns: ["packet_id"]
            isOneToOne: false
            referencedRelation: "engagement_packets"
            referencedColumns: ["id"]
          },
        ]
      }
      message_templates: {
        Row: {
          body: string
          channel: string
          created_at: string
          firm_id: string
          id: string
          name: string
          subject: string | null
          tags: NonNullable<Json>
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          body: string
          channel: string
          created_at?: string
          firm_id: string
          id?: string
          name: string
          subject?: string | null
          tags?: NonNullable<Json>
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          body?: string
          channel?: string
          created_at?: string
          firm_id?: string
          id?: string
          name?: string
          subject?: string | null
          tags?: NonNullable<Json>
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "message_templates_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          body: string
          campaign_id: string | null
          channel: string
          created_at: string
          created_by: string | null
          direction: string
          error: string | null
          firm_id: string
          from_address: string | null
          id: string
          lead_id: string | null
          provider: string | null
          provider_id: string | null
          status: string
          subject: string | null
          to_address: string
        }
        ComputedFields: never
        Insert: {
          body: string
          campaign_id?: string | null
          channel: string
          created_at?: string
          created_by?: string | null
          direction?: string
          error?: string | null
          firm_id: string
          from_address?: string | null
          id?: string
          lead_id?: string | null
          provider?: string | null
          provider_id?: string | null
          status?: string
          subject?: string | null
          to_address: string
        }
        Update: {
          body?: string
          campaign_id?: string | null
          channel?: string
          created_at?: string
          created_by?: string | null
          direction?: string
          error?: string | null
          firm_id?: string
          from_address?: string | null
          id?: string
          lead_id?: string | null
          provider?: string | null
          provider_id?: string | null
          status?: string
          subject?: string | null
          to_address?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_allocations: {
        Row: {
          allocated_amount: number
          created_at: string
          firm_id: string
          id: string
          installment_id: string | null
          invoice_id: string
          payment_id: string
        }
        ComputedFields: never
        Insert: {
          allocated_amount: number
          created_at?: string
          firm_id: string
          id?: string
          installment_id?: string | null
          invoice_id: string
          payment_id: string
        }
        Update: {
          allocated_amount?: number
          created_at?: string
          firm_id?: string
          id?: string
          installment_id?: string | null
          invoice_id?: string
          payment_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "allocation_firm_fk"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "allocation_invoice_fk"
            columns: ["invoice_id", "firm_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id", "firm_id"]
          },
          {
            foreignKeyName: "allocation_payment_fk"
            columns: ["payment_id", "firm_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id", "firm_id"]
          },
          {
            foreignKeyName: "payment_allocations_installment_fk"
            columns: ["installment_id", "firm_id"]
            isOneToOne: false
            referencedRelation: "installments"
            referencedColumns: ["id", "firm_id"]
          },
        ]
      }
      payment_plans: {
        Row: {
          auto_pay: boolean
          created_at: string
          created_by: string | null
          down_payment_amount: number
          firm_id: string
          frequency: string
          id: string
          installment_amount: number
          installment_count: number
          invoice_id: string
          notes: string | null
          plan_number: string
          start_date: string
          status: string
          total_plan_amount: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          auto_pay?: boolean
          created_at?: string
          created_by?: string | null
          down_payment_amount?: number
          firm_id: string
          frequency?: string
          id?: string
          installment_amount: number
          installment_count: number
          invoice_id: string
          notes?: string | null
          plan_number: string
          start_date: string
          status?: string
          total_plan_amount: number
          updated_at?: string
        }
        Update: {
          auto_pay?: boolean
          created_at?: string
          created_by?: string | null
          down_payment_amount?: number
          firm_id?: string
          frequency?: string
          id?: string
          installment_amount?: number
          installment_count?: number
          invoice_id?: string
          notes?: string | null
          plan_number?: string
          start_date?: string
          status?: string
          total_plan_amount?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_plans_firm_fk"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_plans_invoice_fk"
            columns: ["invoice_id", "firm_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id", "firm_id"]
          },
        ]
      }
      payment_transactions: {
        Row: {
          amount: number | null
          created_at: string
          event_type: string
          firm_id: string
          gateway: string | null
          gateway_transaction_id: string | null
          id: string
          payment_id: string
          response_data: NonNullable<Json>
          transaction_status: string
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          created_at?: string
          event_type: string
          firm_id: string
          gateway?: string | null
          gateway_transaction_id?: string | null
          id?: string
          payment_id: string
          response_data?: NonNullable<Json>
          transaction_status: string
        }
        Update: {
          amount?: number | null
          created_at?: string
          event_type?: string
          firm_id?: string
          gateway?: string | null
          gateway_transaction_id?: string | null
          id?: string
          payment_id?: string
          response_data?: NonNullable<Json>
          transaction_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_transaction_firm_fk"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_transaction_payment_fk"
            columns: ["payment_id", "firm_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id", "firm_id"]
          },
        ]
      }
      payments: {
        Row: {
          account_type: string | null
          amount: number
          client_lead_id: string
          created_at: string
          currency_code: string
          firm_id: string
          gateway: string | null
          id: string
          notes: string | null
          payment_date: string
          payment_method: string
          payment_number: string
          payment_status: string
          processed_by: string | null
          transaction_id: string | null
          transaction_reference: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_type?: string | null
          amount: number
          client_lead_id: string
          created_at?: string
          currency_code?: string
          firm_id: string
          gateway?: string | null
          id?: string
          notes?: string | null
          payment_date?: string
          payment_method: string
          payment_number: string
          payment_status?: string
          processed_by?: string | null
          transaction_id?: string | null
          transaction_reference?: string | null
          updated_at?: string
        }
        Update: {
          account_type?: string | null
          amount?: number
          client_lead_id?: string
          created_at?: string
          currency_code?: string
          firm_id?: string
          gateway?: string | null
          id?: string
          notes?: string | null
          payment_date?: string
          payment_method?: string
          payment_number?: string
          payment_status?: string
          processed_by?: string | null
          transaction_id?: string | null
          transaction_reference?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_client_fk"
            columns: ["client_lead_id", "firm_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id", "firm_id"]
          },
          {
            foreignKeyName: "payments_firm_fk"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      refunds: {
        Row: {
          amount: number
          created_at: string
          currency_code: string
          firm_id: string
          gateway: string | null
          gateway_refund_id: string | null
          id: string
          internal_notes: string | null
          payment_id: string
          processed_at: string | null
          processed_by: string | null
          reason: string
          refund_date: string
          refund_method: string | null
          refund_number: string
          refund_type: string
          requested_by: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          currency_code?: string
          firm_id: string
          gateway?: string | null
          gateway_refund_id?: string | null
          id?: string
          internal_notes?: string | null
          payment_id: string
          processed_at?: string | null
          processed_by?: string | null
          reason: string
          refund_date?: string
          refund_method?: string | null
          refund_number: string
          refund_type?: string
          requested_by?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          created_at?: string
          currency_code?: string
          firm_id?: string
          gateway?: string | null
          gateway_refund_id?: string | null
          id?: string
          internal_notes?: string | null
          payment_id?: string
          processed_at?: string | null
          processed_by?: string | null
          reason?: string
          refund_date?: string
          refund_method?: string | null
          refund_number?: string
          refund_type?: string
          requested_by?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "refunds_firm_fk"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_payment_fk"
            columns: ["payment_id", "firm_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id", "firm_id"]
          },
        ]
      }
      services: {
        Row: {
          active: boolean
          created_at: string
          description: string
          firm_id: string
          id: string
          name: string
          practice: string
          price: number
          pricing_model: string
          retainer: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          description?: string
          firm_id: string
          id?: string
          name: string
          practice: string
          price?: number
          pricing_model?: string
          retainer?: number
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          description?: string
          firm_id?: string
          id?: string
          name?: string
          practice?: string
          price?: number
          pricing_model?: string
          retainer?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "services_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
        ]
      }
      tasks: {
        Row: {
          assigned_to: string | null
          auto: boolean
          completed_at: string | null
          created_at: string
          done: boolean
          due_at: string
          firm_id: string
          id: string
          lead_id: string | null
          notes: string
          title: string
          type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          auto?: boolean
          completed_at?: string | null
          created_at?: string
          done?: boolean
          due_at: string
          firm_id: string
          id?: string
          lead_id?: string | null
          notes?: string
          title: string
          type?: string
          updated_at?: string
        }
        Update: {
          assigned_to?: string | null
          auto?: boolean
          completed_at?: string | null
          created_at?: string
          done?: boolean
          due_at?: string
          firm_id?: string
          id?: string
          lead_id?: string | null
          notes?: string
          title?: string
          type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tasks_firm_id_fkey"
            columns: ["firm_id"]
            isOneToOne: false
            referencedRelation: "firms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      bump_bot_runs: { Args: { p_bot: string }; Returns: undefined }
      check_runner_secret: { Args: { t: string }; Returns: boolean }
      claim_due_bots: {
        Args: Record<PropertyKey, never>
        Returns: {
          actions: string[]
          active: boolean
          created_at: string
          deliver_pdf: boolean
          deliver_to: string[]
          description: string
          external: string[]
          firm_id: string
          id: string
          instructions: string
          last_run_at: string | null
          model: string
          name: string
          runs: number
          schedule_days: number[]
          schedule_enabled: boolean
          schedule_time: string
          schedule_tz: string
          tools: string[]
          updated_at: string
          updated_by: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "bots"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      firm_member_status: {
        Args: { f: string }
        Returns: {
          accepted: boolean
          email: string
          invited_at: string
          user_id: string
        }[]
      }
      onboard_firm: {
        Args: { admin_email: string; admin_name?: string; firm_name: string }
        Returns: string
      }
      run_agent_action: {
        Args: {
          p_bot: string
          p_firm: string
          p_kind: string
          p_params: Json
          p_user: string
        }
        Returns: Json
      }
      sign_link_secret: { Args: Record<PropertyKey, never>; Returns: string }
      unsubscribe_by_token: { Args: { t: string }; Returns: Json }
      unsubscribe_info: { Args: { t: string }; Returns: Json }
      update_my_profile: {
        Args: { f: string; new_name: string; new_title: string }
        Returns: undefined
      }
      user_id_by_email: { Args: { p_email: string }; Returns: string }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
