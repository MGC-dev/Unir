import 'server-only';

import { createTransport, type Transporter } from 'nodemailer';
import type {
  EmailMessage,
  EmailProvider,
  EmailProviderName,
  EmailSendResult,
} from '../types';

export class NodemailerProvider implements EmailProvider {
  readonly name: EmailProviderName;
  private readonly transporter: Transporter;

  constructor(providerName: EmailProviderName) {
    if (
      providerName !== 'gmail_smtp' &&
      providerName !== 'amazon_ses_smtp' &&
      providerName !== 'custom_smtp'
    ) throw new Error('Unsupported Nodemailer provider');

    const host = process.env.EMAIL_SMTP_HOST;
    const port = Number(process.env.EMAIL_SMTP_PORT || 587);
    const user = process.env.EMAIL_SMTP_USER;
    const password = process.env.EMAIL_SMTP_PASSWORD;

    if (!host || !user || !password) throw new Error('SMTP configuration is incomplete');
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid SMTP port');

    this.name = providerName;
    this.transporter = createTransport({
      host,
      port,
      secure: process.env.EMAIL_SMTP_SECURE === 'true',
      auth: { user, pass: password },
    });
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    try {
      const result = await this.transporter.sendMail({
        from: message.from,
        to: message.to,
        cc: message.cc,
        bcc: message.bcc,
        replyTo: message.replyTo,
        subject: message.subject,
        html: message.html,
        text: message.text,
        attachments: message.attachments?.map((attachment) => ({
          filename: attachment.filename,
          content: attachment.content,
          contentType: attachment.contentType,
          cid: attachment.cid,
          contentDisposition: attachment.contentDisposition,
        })),
      });
      return { success: true, provider: this.name, providerMessageId: result.messageId };
    } catch (error) {
      console.error('SMTP email sending failed:', error);
      return {
        success: false,
        provider: this.name,
        error: error instanceof Error ? error.message : 'Unknown SMTP sending error',
      };
    }
  }
}
