import type { Job } from 'bullmq';
import { QUEUES } from '@mgc/jobs';
import { sendEmail, type EmailMessage, type EmailProviderConfig } from '@mgc/email';

type EmailDb = {
  from: (table: string) => any;
};

type EmailLog = {
  id: string;
  to_emails: unknown;
  cc_emails: unknown;
  bcc_emails: unknown;
  subject: string;
  provider: string | null;
};

type EmailOutbox = {
  from_email: string;
  reply_to: string | null;
  html_body: string;
  text_body: string | null;
  attachment_refs: unknown;
};

function addresses(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
  }

  if (typeof value === 'string' && value.length > 0) {
    return [value];
  }

  return [];
}

function providerConfig(): EmailProviderConfig {
  const provider = process.env.EMAIL_PROVIDER || 'custom_smtp';

  if (!['gmail_smtp', 'amazon_ses_smtp', 'custom_smtp', 'resend'].includes(provider)) {
    throw new Error(`Unsupported EMAIL_PROVIDER: ${provider}`);
  }

  if (provider === 'resend') {
    const resendApiKey = process.env.RESEND_API_KEY;
    if (!resendApiKey) throw new Error('RESEND_API_KEY is not configured');

    return { provider: 'resend', resendApiKey };
  }

  const host = process.env.EMAIL_SMTP_HOST;
  const user = process.env.EMAIL_SMTP_USER;
  const password = process.env.EMAIL_SMTP_PASSWORD;
  const port = Number(process.env.EMAIL_SMTP_PORT || 587);

  if (!host || !user || !password || !Number.isInteger(port) || port <= 0) {
    throw new Error('SMTP configuration is incomplete');
  }

  return {
    provider: provider as EmailProviderConfig['provider'],
    smtp: {
      host,
      port,
      secure: process.env.EMAIL_SMTP_SECURE === 'true',
      user,
      password,
    },
  };
}

export async function recoverQueuedEmails(
  db: any,
  queue: {
    enqueue: (
      queueName: string,
      jobName: string,
      data: { emailLogId: string },
      options?: { jobId?: string },
    ) => Promise<unknown>;
  },
): Promise<number> {
  const { data, error } = await db
    .from('email_logs')
    .select('id')
    .eq('status', 'queued')
    .order('queued_at', { ascending: true })
    .limit(50);

  if (error) {
    throw new Error(`Email recovery query failed: ${error.message}`);
  }

  let recovered = 0;

  for (const email of data ?? []) {
    try {
      await queue.enqueue(
        QUEUES.email,
        'send',
        { emailLogId: email.id },
        { jobId: `email-${email.id}` },
      );

      recovered++;
    } catch (error) {
      console.error(
        `[Email Recovery] Could not enqueue ${email.id}:`,
        error,
      );
    }
  }

  return recovered;
}

export async function onSendEmail(
  db: unknown,
  job: Job<{ emailLogId: string }>,
): Promise<{ emailLogId: string; status: 'sent' }> {
  const emailDb = db as EmailDb;
  const { emailLogId } = job.data;

  if (!emailLogId) throw new Error('Email job is missing emailLogId');

  const { data: logRecord, error: logError } = await emailDb
    .from('email_logs')
    .select('id, to_emails, cc_emails, bcc_emails, subject, provider')
    .eq('id', emailLogId)
    .single();

  if (logError || !logRecord) {
    throw new Error(`Email log not found: ${emailLogId}`);
  }

  const emailLog = logRecord as EmailLog;

  const { data: outboxRecord, error: outboxError } = await emailDb
    .from('email_outbox')
    .select('from_email, reply_to, html_body, text_body, attachment_refs')
    .eq('email_log_id', emailLogId)
    .single();

  if (outboxError || !outboxRecord) {
    throw new Error(`Email outbox payload not found: ${emailLogId}`);
  }

  const outbox = outboxRecord as EmailOutbox;

  // Do not silently send an email without attachments that were requested.
  if (Array.isArray(outbox.attachment_refs) && outbox.attachment_refs.length > 0) {
    throw new Error('Email has attachment references; attachment storage retrieval is not configured yet');
  }

  const to = addresses(emailLog.to_emails);
  if (to.length === 0) throw new Error('Email has no valid recipients');

  const config = providerConfig();

  const message: EmailMessage = {
    from: outbox.from_email,
    to,
    ...(addresses(emailLog.cc_emails).length > 0 && {
      cc: addresses(emailLog.cc_emails),
    }),
    ...(addresses(emailLog.bcc_emails).length > 0 && {
      bcc: addresses(emailLog.bcc_emails),
    }),
    ...(outbox.reply_to && { replyTo: outbox.reply_to }),
    subject: emailLog.subject,
    html: outbox.html_body,
    ...(outbox.text_body && { text: outbox.text_body }),
  };

  const { error: processingError } = await emailDb
    .from('email_logs')
    .update({
      status: 'processing',
      provider: config.provider,
      error_message: null,
    })
    .eq('id', emailLogId);

  if (processingError) {
    throw new Error(`Could not mark email as processing: ${processingError.message}`);
  }

  try {
    const result = await sendEmail(message, config);

    if (!result.success) {
      throw new Error('Email provider reported unsuccessful delivery');
    }

    const { error: updateError } = await emailDb
      .from('email_logs')
      .update({
        status: 'sent',
        provider: result.provider,
        provider_message_id: result.providerMessageId ?? null,
        sent_at: new Date().toISOString(),
        error_message: null,
      })
      .eq('id', emailLogId);

    if (updateError) {
      throw new Error(`Email sent, but its log could not be updated: ${updateError.message}`);
    }

    return { emailLogId, status: 'sent' };
  } catch (error) {
    const messageText = error instanceof Error ? error.message : 'Unknown email delivery error';
    const maxAttempts = job.opts.attempts ?? 5;
    const isFinalAttempt = job.attemptsMade + 1 >= maxAttempts;

    await emailDb
      .from('email_logs')
      .update({
        status: isFinalAttempt ? 'failed' : 'queued',
        attempt_count: job.attemptsMade + 1,
        error_message: messageText.slice(0, 2000),
      })
      .eq('id', emailLogId);

    throw error;
  }
}