
-- Private email payload storage.
-- The queue will contain only email_log_id, never the email body.

CREATE TABLE IF NOT EXISTS public.email_outbox (
  email_log_id uuid PRIMARY KEY
    REFERENCES public.email_logs(id) ON DELETE CASCADE,

  from_email text NOT NULL,
  reply_to text,

  html_body text NOT NULL,
  text_body text,

  -- Attachment references, preferably private Supabase Storage paths.
  attachment_refs jsonb NOT NULL DEFAULT '[]'::jsonb,

  created_at timestamptz NOT NULL DEFAULT now()
);

-- Only the server-side service-role client may access this table.
ALTER TABLE public.email_outbox ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.email_outbox IS
  'Private email payloads consumed by the background email worker.';
