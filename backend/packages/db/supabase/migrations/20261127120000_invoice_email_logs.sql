
CREATE TABLE IF NOT EXISTS public.invoice_email_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id uuid NOT NULL REFERENCES public.firms(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  recipient_email text NOT NULL,
  subject text NOT NULL,
  provider text NOT NULL,
  status text NOT NULL CHECK (status IN ('sent', 'failed')),
  error_message text,
  sent_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS invoice_email_logs_invoice_idx
  ON public.invoice_email_logs (firm_id, invoice_id, created_at DESC);

ALTER TABLE public.invoice_email_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY invoice_email_logs_select
  ON public.invoice_email_logs
  FOR SELECT
  TO authenticated
  USING (private.is_member(firm_id));
