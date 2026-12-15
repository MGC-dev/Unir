# MGC CRM backend

The API and worker behind MGC CRM, following the architecture doc: a Next.js API, a Node.js worker on BullMQ,
and Supabase as the single source of truth for firms, contacts, leads and their stage history, tasks, notes,
custom fields, consent, messages and audit. Firm staff never reach the vendors directly; only this backend does.

## Layout

```
backend/
├─ apps/
│  ├─ web/        Next.js API (and later the product UI). Route handlers under src/app/api
│  └─ worker/     BullMQ worker: instant replies, sends, inbound texts, webhook follow-up
├─ packages/
│  ├─ core/       Domain rules: stages, lost reasons, intake validation, consent and quiet hours,
│  │              shared interfaces (ports) and in-memory fakes for tests
│  ├─ flows/      Business flows used by the API and worker (intake, instant reply, send, STOP)
│  ├─ db/         Supabase migrations, RLS tests, typed client, secret encryption
│  ├─ messaging/  Resend and Twilio adapters, webhook signature checks
│  ├─ jobs/       Queue names, job payloads, BullMQ producer
│  └─ config/     Shared TypeScript settings
└─ infra/docker/  Local Redis
```

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Uptime and load balancer check |
| POST | `/api/intake/:firmSlug` | Web form / Quick Intake. JSON or a plain HTML form post, CORS-enabled |
| POST | `/api/webhooks/twilio` | Inbound texts (STOP, START, replies). Twilio-signed |
| POST | `/api/webhooks/documenso` | Signing events. Shared-secret header |

Intake fields: `name` (required), `email` and/or `phone` (US), `matter`, `practiceArea`, `message`, `source`,
`smsConsent` (the text opt-in checkbox), `consentText` (the wording shown), and a hidden `website` honeypot.

## Rules enforced in code

- Lead stages follow the pipeline: Lost needs a reason, Delivered is final, a lost lead can only reopen as New;
  every change is written to `lead_events` by a database trigger, so history can't be skipped.
- One firm never sees another's data: Supabase row-level security on every table, tested in `packages/db/supabase/sql-tests`.
- Texts only to people who opted in; STOP opts out at once; quiet hours 8 AM–9 PM in the contact's time zone.
- Nothing is dropped while a firm's domain or number is unverified: messages are held and sent once verified.
- Every job is idempotent: a retry never sends twice or books the first call twice.
- Webhooks are verified, stored once, acknowledged fast and processed in the queue.

## Supabase

Project **MGC-02-LeadPortal** (`fzpzyftefquczmcydmzz`, us-east-1). All four migrations in
`packages/db/supabase/migrations` are applied (17 tables, row-level security on each); Supabase's security and performance checks are clean
apart from expected notices (server-only tables have no client policies; new indexes are unused until data arrives).

After any schema change: add a migration file, run `pnpm --filter @mgc/db test:sql`, apply it, then
`pnpm --filter @mgc/db gen:types`.

## Running locally

Needs Node 22+, pnpm 10, Docker.

```bash
cd backend
pnpm install
pnpm stack:up                         # Redis
pnpm --filter @mgc/db db:start        # local Supabase; prints the URL and service key
cp .env.example apps/web/.env.local   # fill in values
cp .env.example apps/worker/.env
pnpm dev                              # API on http://localhost:3001 and the worker
```

Try an enquiry once a firm row exists (slug `example-family-law`):

```bash
curl -X POST http://localhost:3001/api/intake/example-family-law \
  -H 'content-type: application/json' \
  -d '{"name":"Rachel Greene","phone":"(555) 213-9364","matter":"Contested divorce","smsConsent":true}'
```

## Checks

```bash
pnpm typecheck                        # every package
pnpm test                             # unit and flow tests (no vendors needed)
DATABASE_URL=postgres://... pnpm --filter @mgc/db test:sql   # migrations + RLS on a throwaway database
pnpm build
```

CI runs all four on every pull request that touches `backend/` (`.github/workflows/backend-ci.yml`).

## Not built yet

- Firm sign-up and invites, sending-setup flows (Resend domains, Twilio subaccounts and A2P), and the product UI on top of leads, tasks, notes and custom fields
- Campaign triggers and one-off sends, Documenso send and signed-PDF storage, email intake
- Rate limiting on the public intake endpoint, AWS infrastructure as code

--- 

# MGC Lead Portal — backend

Supabase is the whole backend: Postgres for the data, Supabase Auth for sign-in, Storage for document files,
and Edge Functions for the work that can't happen in the browser (sending email, calling Claude, inviting people,
webhooks). Everything here is checked in, so the database can be rebuilt from scratch at any time.

```
backend/supabase/
  config.toml                   CLI settings (invite-only auth, webhook without JWT)
  migrations/                   the database, in order
    …_firms_and_members.sql     firms, members, is_member()/is_admin(), onboard_firm()
    …_crm.sql                   leads, activities, tasks, services, documents, campaigns, folders, templates, messages, integrations, storage bucket
    …_agents_chat_audit.sql     agents, conversations, chat messages, append-only audit_log + triggers
    …_agent_actions.sql         run_agent_action(): approved agent changes, recorded as the agent's
  functions/
    invite-member/              a firm admin invites a teammate
    send-email/                 email one lead through Resend
    send-campaign/              send a one-off campaign or survey (Resend batches of 100)
    resend-webhook/             delivery, open, bounce and spam events from Resend
    chat/                       Chat and Agents with Claude, using the firm's data
    chat-action/                approve or decline a change the assistant proposed
    _shared/                    auth, CORS, audit, input filling, Resend client
```

## How firms are kept apart

One database serves every client firm. Each table has `firm_id`, and **row level security** only lets a signed-in
person read or change rows of a firm they belong to (`firm_members`). Triggers also stop a row from pointing at
another firm's lead, campaign, folder or service, and stop a lead or task being given to someone outside the firm.
Document files live in the private `documents` bucket under `<firm_id>/…` with the same rule.

This was tested on Postgres 16 with two firms. One firm can't read or write the other's data, including files.
Only admins read the audit log, nobody can edit or delete it, and only MGC can onboard a firm.

## Audit log

`audit_log` records every insert, update and delete on the firm's tables (with the row before and after), plus named
events from the functions: `chat.message` (model and tokens), `agent.action.done|failed|cancelled`, `email.sent|held`,
`campaign.sent`, `member.invited`. `actor_type` says whether a person, an agent (with `bot_id` and the approving
person) or the system did it. Firm admins can read their firm's log; nobody can change it.

## Set up a project

1. Install the CLI: `brew install supabase/tap/supabase`, then `supabase login`.
2. From this folder: `supabase link --project-ref <your project ref>` (Project Settings → General).
3. Apply the database: `supabase db push`.
4. Secrets: copy `supabase/functions/.env.example` to `supabase/functions/.env`, fill it in, then
   `supabase secrets set --env-file supabase/functions/.env`.
5. Deploy the functions: `supabase functions deploy` (`resend-webhook` deploys without JWT checks, per `config.toml`).
6. In the dashboard, Authentication:
   - turn off "Allow new users to sign up";
   - URL Configuration: set the Site URL (the portal's address) and add `http://localhost:5173/**` as a redirect URL;
   - Email Templates: in **Invite user**, make the link
     `{{ .SiteURL }}/auth/set-password?token_hash={{ .TokenHash }}&type=invite`, and in **Reset password**
     the same with `type=recovery`. People then land on the portal's "Choose a password" page.
7. In Resend: verify each firm's sending domain, and add a webhook to
   `https://<project ref>.supabase.co/functions/v1/resend-webhook` for delivered, opened, bounced and complained events.

## From consultation to onboarding (automation)

Firms switch it on in Settings → Automation, or by asking one of their agents in chat (`set_automation` in `chat`).
A Calendly booking creates the ticket → when the call ends Fireflies sends the transcript → the agent fills in the
contract documents (draft for review, or sent straight away) → once signed, a Stripe payment link → once paid, the
ticket moves to Onboarding and the client gets the onboarding email with the firm's Calendly link.

- `connect`: admins connect Calendly (personal access token; needs a paid Calendly plan for webhooks), Fireflies
  (API key, then they paste the webhook address and signing secret shown into Fireflies) and Stripe (Connect OAuth).
  Tokens are kept in `connector_secrets`, readable only by the functions.
- `meeting-webhook`: Calendly bookings and Fireflies transcripts; `_shared/automation.ts` reads the call.
- `sign`: signing, then the payment request and the Pay button (`pay` makes a Stripe Checkout page on the firm's account).
- `stripe-webhook`: marks the payment, moves the ticket to Onboarding, sends the onboarding email.
- Stripe needs MGC's platform keys (`STRIPE_SECRET_KEY`, `STRIPE_CLIENT_ID`, `STRIPE_WEBHOOK_SECRET`). In the Stripe
  dashboard add the redirect URI `https://<project ref>.supabase.co/functions/v1/connect` under Connect → OAuth, and a
  webhook to `.../functions/v1/stripe-webhook` for events on connected accounts: `checkout.session.completed`,
  `checkout.session.async_payment_succeeded`, `account.updated`, `account.application.deauthorized`.
- To try the call step without a real call (MGC only): POST `.../meeting-webhook?src=test` with the
  `x-runner-secret` header and `{ meeting_id, transcript: { title, text } }`.

## Onboard a firm (MGC)

1. Authentication → Users → **Invite user** with the firm's first admin's email.
2. SQL editor:
   ```sql
   select public.onboard_firm('Example Family Law LLP', 'sarah@examplelaw.com', 'Sarah Mitchell');
   ```
3. Set the firm's domain once Resend has verified it:
   `update firms set domain = 'examplelaw.com', domain_status = 'verified' where name = 'Example Family Law LLP';`

From then on the firm's admin invites their own team from the portal (the `invite-member` function).

## Calling the functions from the portal

```ts
const { data, error } = await supabase.functions.invoke('send-email', { body: { lead_id, subject, body } })
const { data } = await supabase.functions.invoke('chat', { body: { message, conversation_id, bot_id } })
```
Supabase adds the signed-in person's token, and each function checks it and their firm.

## Not done yet

- **Texts:** no texting provider yet (RingCentral or Twilio). Texts are recorded as *held* with the reason.
- **Automatic campaigns** ("when a ticket moves to Signed") need a trigger or a database webhook that calls a sender.
- **Very large sends:** `send-campaign` handles up to 2,000 people per request; bigger audiences need a queue.
- **The portal still uses its mock data** (`src/api/index.ts`). Next step: replace each function there with a Supabase query or function call; the shapes stay the same.
