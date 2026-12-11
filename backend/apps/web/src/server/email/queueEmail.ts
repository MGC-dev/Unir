
import 'server-only';

import { serviceClient } from '@mgc/db';
import { QUEUES } from '@mgc/jobs';
import { apiDeps } from '../deps';
import { env } from '../env';

export interface QueueEmailInput {
  firmId: string;
  eventType: string;
  to: string[];
  subject: string;
  fromEmail: string;
  html: string;
  text?: string;
  cc?: string[];
  bcc?: string[];
  replyTo?: string;
  entityType?: string;
  entityId?: string;
  idempotencyKey: string;
  createdBy?: string;
  metadata?: Record<string, unknown>;
  attachmentRefs?: unknown[];
}

export interface QueueEmailResult {
  emailLogId: string;
  duplicate: boolean;
}

type EmailDb = ReturnType<typeof serviceClient>;

let db: EmailDb | null = null;

function getDb(): EmailDb {
  if (!db) {
    db = serviceClient(env());
  }
  return db;
}

export async function queueEmail(
  input: QueueEmailInput,
): Promise<QueueEmailResult> {
  if (!input.firmId || !input.idempotencyKey) {
    throw new Error('firmId and idempotencyKey are required');
  }

  if (!input.to.length || !input.subject || !input.fromEmail || !input.html) {
    throw new Error('Recipient, subject, sender and HTML body are required');
  }

  const emailDb = getDb() as any;
  const queue = apiDeps().queue;

  // Check whether this email has already been registered.
  const { data: existing, error: lookupError } = await emailDb
    .from('email_logs')
    .select('id, status')
    .eq('firm_id', input.firmId)
    .eq('idempotency_key', input.idempotencyKey)
    .maybeSingle();

  if (lookupError) {
    throw new Error(`Could not check existing email: ${lookupError.message}`);
  }

  if (existing) {
    // Recover a queued email if the original queue operation did not complete.
    if (existing.status === 'queued') {
      await queue.enqueue(
        QUEUES.email,
        'send',
        { emailLogId: existing.id },
        { jobId: `email-${existing.id}` },
      );
    }

    return { emailLogId: existing.id, duplicate: true };
  }

  const provider = process.env.EMAIL_PROVIDER || 'custom_smtp';
  const attachmentRefs = input.attachmentRefs ?? [];

  const { data: log, error: logError } = await emailDb
    .from('email_logs')
    .insert({
      firm_id: input.firmId,
      event_type: input.eventType,
      entity_type: input.entityType ?? null,
      entity_id: input.entityId ?? null,
      to_emails: input.to,
      cc_emails: input.cc ?? [],
      bcc_emails: input.bcc ?? [],
      subject: input.subject,
      provider,
      status: 'queued',
      idempotency_key: input.idempotencyKey,
      attachments: attachmentRefs,
      metadata: input.metadata ?? {},
      created_by: input.createdBy ?? null,
    })
    .select('id')
    .single();

  if (logError || !log) {
    // Handle a concurrent request that inserted the same idempotency key.
    if (logError?.code === '23505') {
      const { data: duplicate } = await emailDb
        .from('email_logs')
        .select('id')
        .eq('firm_id', input.firmId)
        .eq('idempotency_key', input.idempotencyKey)
        .maybeSingle();

      if (duplicate) {
        return { emailLogId: duplicate.id, duplicate: true };
      }
    }

    throw new Error(`Could not create email log: ${logError?.message ?? 'Unknown error'}`);
  }

  const emailLogId = log.id as string;

  // Store the private email body separately from the queue payload.
  const { error: outboxError } = await emailDb
    .from('email_outbox')
    .insert({
      email_log_id: emailLogId,
      from_email: input.fromEmail,
      reply_to: input.replyTo ?? null,
      html_body: input.html,
      text_body: input.text ?? null,
      attachment_refs: attachmentRefs,
    });

  if (outboxError) {
    await emailDb.from('email_logs').delete().eq('id', emailLogId);
    throw new Error(`Could not save email payload: ${outboxError.message}`);
  }

    // Queue only the log ID. Email content stays in the private database.
  try {
    await queue.enqueue(
      QUEUES.email,
      'send',
      { emailLogId },
      { jobId: `email-${emailLogId}` },
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unknown queue error';

    // Keep the email queued in the database.
    // A temporary Redis failure must not mark the email as permanently failed
    // or interrupt the invoice/payment operation.
    await emailDb
      .from('email_logs')
      .update({
        status: 'queued',
        error_message: `Waiting for queue recovery: ${message}`.slice(0, 2000),
      })
      .eq('id', emailLogId);

    // Do not throw: the email record and its private payload are safely stored.
    return { emailLogId, duplicate: false };
  }

  return { emailLogId, duplicate: false };
}
