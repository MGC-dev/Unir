-- From consultation to onboarding, by itself. A firm switches it on in Settings → Automation, or asks one of its
-- agents to set it up in chat:
--
--   1. A client books a consultation in Calendly → the ticket is created (or found) with their booking answers.
--   2. The call ends and Fireflies finishes the transcript → the agent reads it with the booking details, fills in the
--      firm's contract documents and either sends them for signature or leaves them for review (a switch).
--   3. The client signs → they're emailed a Stripe payment link for the services (Stripe Connect: the money goes to
--      the firm's own Stripe account) and the ticket moves to Payment Pending.
--   4. They pay → the ticket moves to the new Onboarding stage and they get the onboarding email with the firm's
--      Calendly link.

-- ---------- stages, sources ----------

alter table public.leads drop constraint leads_stage_check;
alter table public.leads add constraint leads_stage_check
  check (stage in ('new', 'contacted', 'consult', 'contract', 'signed', 'payment', 'onboarding', 'delivered', 'lost'));
alter table public.leads drop constraint leads_source_check;
alter table public.leads add constraint leads_source_check
  check (source in ('web', 'email', 'text', 'manual', 'referral', 'ads', 'calendly'));

-- ---------- packets: drafts and payment ----------

-- 'draft': prepared from a call and waiting for someone to review it and send it.
alter table public.engagement_packets drop constraint engagement_packets_status_check;
alter table public.engagement_packets add constraint engagement_packets_status_check check (status in ('draft', 'sent', 'signed', 'void'));
alter table public.engagement_packets
  -- Made by the automation from a meeting (not by a person).
  add column auto              boolean not null default false,
  add column meeting_id        uuid,
  -- Payment, after signing. Written only by the server.
  add column payment_status    text not null default 'none' check (payment_status in ('none', 'requested', 'paid')),
  add column amount            numeric(12, 2),
  add column currency          text,
  add column payment_requested_at timestamptz,
  add column payment_reminders integer not null default 0,
  add column paid_at           timestamptz,
  add column stripe_session_id text,
  add column stripe_payment_intent text;

-- The payment record joins the signing record as something only the server can write.
create or replace function private.protect_signing_record() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(auth.role(), '') = 'service_role' or current_user in ('postgres', 'supabase_admin') then return new; end if;
  if tg_op = 'INSERT' then
    new.link_version := 0; new.link_expires_at := null; new.sent_to := null; new.last_emailed_at := null; new.reminders := 0;
    new.viewed_at := null; new.signed_ip := null; new.signed_user_agent := null; new.document_hash := null; new.signed_file_path := null;
    new.auto := false; new.meeting_id := null; new.payment_status := 'none'; new.amount := null; new.currency := null;
    new.payment_requested_at := null; new.payment_reminders := 0; new.paid_at := null; new.stripe_session_id := null; new.stripe_payment_intent := null;
  else
    new.link_version := old.link_version; new.link_expires_at := old.link_expires_at; new.sent_to := old.sent_to;
    new.last_emailed_at := old.last_emailed_at; new.reminders := old.reminders; new.viewed_at := old.viewed_at;
    new.signed_ip := old.signed_ip; new.signed_user_agent := old.signed_user_agent; new.document_hash := old.document_hash;
    new.signed_file_path := old.signed_file_path;
    new.auto := old.auto; new.meeting_id := old.meeting_id; new.payment_status := old.payment_status; new.amount := old.amount;
    new.currency := old.currency; new.payment_requested_at := old.payment_requested_at; new.payment_reminders := old.payment_reminders;
    new.paid_at := old.paid_at; new.stripe_session_id := old.stripe_session_id; new.stripe_payment_intent := old.stripe_payment_intent;
    -- A packet signed through the signing page stays signed.
    if old.signed_file_path is not null then
      new.status := old.status; new.signed_at := old.signed_at; new.signed_by := old.signed_by; new.items := old.items;
    end if;
  end if;
  return new;
end $$;

-- ---------- the firm's automation settings ----------

create table public.firm_automations (
  firm_id             uuid primary key references public.firms (id) on delete cascade,
  enabled             boolean not null default false,
  -- The agent that set it up and does the work (reads the call, fills the documents). Its instructions apply.
  bot_id              uuid references public.bots (id) on delete set null,
  -- Calendly event types that are consultations, by name. Empty: every booking.
  consult_events      text[] not null default '{}',
  -- The documents sent after the call (from the document library).
  documents           uuid[] not null default '{}',
  -- true: the contract waits on the ticket for someone to check and send it. false: it's sent straight away.
  review_first        boolean not null default true,
  payment_enabled     boolean not null default true,
  -- What the client pays: the services' fees, or their retainers.
  payment_amount      text not null default 'services' check (payment_amount in ('services', 'retainer')),
  currency            text not null default 'usd' check (currency ~ '^[a-z]{3}$'),
  onboarding_enabled  boolean not null default true,
  -- The firm's Calendly link for the onboarding call.
  onboarding_link     text not null default '' check (onboarding_link = '' or onboarding_link ~ '^https://'),
  onboarding_subject  text not null default 'Welcome to {firm}: book your onboarding call',
  onboarding_body     text not null default 'Hi {first},

Thank you, your payment has been received and we’re ready to get started on your {matter}.

The next step is a short onboarding call with our team. Please choose a time that suits you using the link below.',
  updated_at          timestamptz not null default now(),
  updated_by          uuid default auth.uid() references auth.users (id) on delete set null
);
create trigger firm_automations_touch before update on public.firm_automations for each row execute function private.touch_updated_at();
create trigger firm_automations_audit after insert or update or delete on public.firm_automations for each row execute function private.audit_row();
alter table public.firm_automations enable row level security;
create policy "firm members read automations" on public.firm_automations for select to authenticated using (private.is_member(firm_id));
create policy "admins manage automations" on public.firm_automations for all to authenticated using (private.is_admin(firm_id)) with check (private.is_admin(firm_id));

-- ---------- meetings (Calendly bookings and Fireflies calls) ----------

create table public.meetings (
  id              uuid primary key default gen_random_uuid(),
  firm_id         uuid not null references public.firms (id) on delete cascade,
  lead_id         uuid references public.leads (id) on delete set null,
  -- Calendly's scheduled event and invitee, once booked.
  calendly_event  text,
  calendly_invitee text unique,
  event_type      text,
  is_consult      boolean not null default true,
  -- Fireflies' transcript, once the call is transcribed.
  fireflies_id    text unique,
  title           text not null default '',
  starts_at       timestamptz,
  ends_at         timestamptz,
  invitee_name    text,
  invitee_email   text,
  invitee_phone   text,
  -- Calendly's booking questions: [{ question, answer }]
  answers         jsonb not null default '[]',
  -- booked → canceled | transcribed → drafted (waiting for review) | sent | skipped | failed
  status          text not null default 'booked' check (status in ('booked', 'canceled', 'transcribed', 'drafted', 'sent', 'skipped', 'failed')),
  summary         text,
  -- What the agent took from the call: client details, services, document values.
  extracted       jsonb,
  packet_id       uuid references public.engagement_packets (id) on delete set null,
  note            text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index meetings_firm_idx on public.meetings (firm_id, starts_at desc);
create index meetings_lead_idx on public.meetings (lead_id);
create index meetings_email_idx on public.meetings (firm_id, lower(invitee_email));
create trigger meetings_touch before update on public.meetings for each row execute function private.touch_updated_at();
create trigger meetings_audit after insert or update or delete on public.meetings for each row execute function private.audit_row();
alter table public.meetings enable row level security;
-- Written only by the server functions.
create policy "firm members read meetings" on public.meetings for select to authenticated using (private.is_member(firm_id));

alter table public.engagement_packets add constraint engagement_packets_meeting_fk foreign key (meeting_id) references public.meetings (id) on delete set null;

-- ---------- connected accounts: Calendly, Fireflies, Stripe ----------

-- Tokens and webhook keys. Row level security on with no policies: only the Edge Functions (service role) can read
-- them. The firm sees what is connected through public.integrations.
create table public.connector_secrets (
  firm_id       uuid not null references public.firms (id) on delete cascade,
  provider      text not null check (provider in ('calendly', 'fireflies', 'stripe')),
  -- calendly: { token, signing_key, webhook, user, organization } · fireflies: { api_key, hook, secret } · stripe: { account }
  data          jsonb not null default '{}',
  -- The random key in this firm's webhook address, so addresses can't be guessed.
  hook          text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  connected_by  uuid references auth.users (id) on delete set null,
  connected_at  timestamptz not null default now(),
  primary key (firm_id, provider)
);
alter table public.connector_secrets enable row level security;
revoke all on public.connector_secrets from anon, authenticated;

-- Payment reminders use the hourly reminder job (sign → remind), which now also reminds about unpaid links.
create index engagement_packets_payment_idx on public.engagement_packets (payment_requested_at) where payment_status = 'requested';
