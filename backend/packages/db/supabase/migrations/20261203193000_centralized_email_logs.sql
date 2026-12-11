
CREATE TABLE IF NOT EXISTS public.email_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id uuid NOT NULL
    REFERENCES public.firms(id) ON DELETE CASCADE,

  event_type text NOT NULL,
  entity_type text,
  entity_id uuid,

  to_emails jsonb NOT NULL DEFAULT '[]'::jsonb,
  cc_emails jsonb NOT NULL DEFAULT '[]'::jsonb,
  bcc_emails jsonb NOT NULL DEFAULT '[]'::jsonb,

  subject text NOT NULL,

  provider text NOT NULL,
  provider_message_id text,

  status text NOT NULL DEFAULT 'queued'
    CHECK (
      status IN (
        'queued',
        'processing',
        'sent',
        'delivered',
        'bounced',
        'failed',
        'cancelled'
      )
    ),

  error_message text,

  idempotency_key text,

  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,

  attempt_count integer NOT NULL DEFAULT 0,

  created_by uuid,

  queued_at timestamptz,
  sent_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS email_logs_idempotency_idx
  ON public.email_logs (firm_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS email_logs_firm_created_idx
  ON public.email_logs (firm_id, created_at DESC);

CREATE INDEX IF NOT EXISTS email_logs_entity_idx
  ON public.email_logs (firm_id, entity_type, entity_id);

CREATE INDEX IF NOT EXISTS email_logs_status_idx
  ON public.email_logs (status, created_at);

ALTER TABLE public.email_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY email_logs_select
  ON public.email_logs
  FOR SELECT
  TO authenticated
  USING (private.is_member(firm_id));

CREATE TRIGGER email_logs_updated_at
  BEFORE UPDATE ON public.email_logs
  FOR EACH ROW
  EXECUTE FUNCTION private.touch_updated_at();
