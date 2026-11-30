-- Built-in e-signature. "Send for signature" emails the client a private link (the `sign` function); they open the
-- signing page in the portal, check the filled documents, type their name and sign. The signed PDF, with a record of
-- who signed, when, from where and a fingerprint of the document, is kept in the documents bucket, and the ticket moves
-- to Signed by itself. Unsigned links get up to two reminder emails, three days apart.
--
-- Links are never stored: each is an HMAC of the packet id and its link_version, signed with a secret kept in Vault.
-- Sending the link again bumps link_version, so older links stop working.

alter table public.engagement_packets
  add column link_version      integer not null default 0,
  add column link_expires_at   timestamptz,
  add column sent_to           text,
  add column last_emailed_at   timestamptz,
  add column reminders         integer not null default 0,
  add column viewed_at         timestamptz,
  add column signed_ip         text,
  add column signed_user_agent text,
  -- SHA-256 of the filled documents the client signed, printed on the signed copy.
  add column document_hash     text,
  -- The signed PDF in the private documents bucket, at <firm_id>/signed/<packet id>.pdf.
  add column signed_file_path  text;

create index engagement_packets_remind_idx on public.engagement_packets (last_emailed_at) where status = 'sent' and sent_to is not null;

-- The signing record is written only by the sign function (service role). The portal can still create packets and
-- change their status, but can't change or forge the evidence of a signature.
create or replace function private.protect_signing_record() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(auth.role(), '') = 'service_role' or current_user in ('postgres', 'supabase_admin') then return new; end if;
  if tg_op = 'INSERT' then
    new.link_version := 0; new.link_expires_at := null; new.sent_to := null; new.last_emailed_at := null; new.reminders := 0;
    new.viewed_at := null; new.signed_ip := null; new.signed_user_agent := null; new.document_hash := null; new.signed_file_path := null;
  else
    new.link_version := old.link_version; new.link_expires_at := old.link_expires_at; new.sent_to := old.sent_to;
    new.last_emailed_at := old.last_emailed_at; new.reminders := old.reminders; new.viewed_at := old.viewed_at;
    new.signed_ip := old.signed_ip; new.signed_user_agent := old.signed_user_agent; new.document_hash := old.document_hash;
    new.signed_file_path := old.signed_file_path;
    -- A packet signed through the signing page stays signed.
    if old.signed_file_path is not null then
      new.status := old.status; new.signed_at := old.signed_at; new.signed_by := old.signed_by; new.items := old.items;
    end if;
  end if;
  return new;
end $$;
create trigger engagement_packets_protect before insert or update on public.engagement_packets
  for each row execute function private.protect_signing_record();

-- The secret that signs the links. Kept in Vault, readable only by the service role.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'sign_link_secret', 'Signs the private links clients use to sign documents')
where not exists (select 1 from vault.secrets where name = 'sign_link_secret');

create or replace function public.sign_link_secret() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'sign_link_secret'
$$;
revoke all on function public.sign_link_secret() from public, anon, authenticated;
grant execute on function public.sign_link_secret() to service_role;

-- Every hour, email a reminder for documents still waiting for a signature. Uses the same runner secret as agents.
select cron.schedule('remind-unsigned-documents', '20 * * * *', $cron$
  select net.http_post(
    url := 'https://fzpzyftefquczmcydmzz.supabase.co/functions/v1/sign',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-runner-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'agent_runner_secret')),
    body := '{"action": "remind"}'::jsonb,
    timeout_milliseconds := 120000
  )
$cron$);
