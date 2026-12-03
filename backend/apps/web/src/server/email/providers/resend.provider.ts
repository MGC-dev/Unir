
import 'server-only';

import { Resend } from 'resend';
import type {
  EmailMessage,
  EmailProvider,
  EmailProviderName,
  EmailSendResult,
} from '../types';

export class ResendProvider implements EmailProvider {
  readonly name: EmailProviderName = 'resend';

  private readonly client: Resend;

  constructor() {
    const apiKey = process.env.RESEND_API_KEY;

    if (!apiKey) {
      throw new Error('RESEND_API_KEY is not configured');
    }

    this.client = new Resend(apiKey);
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    try {
      const { data, error } = await this.client.emails.send({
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
          content: attachment.content.toString('base64'),
          contentType: attachment.contentType,
        })),
      });

      if (error) {
        return {
          success: false,
          provider: this.name,
          error: error.message,
        };
      }

      return {
        success: true,
        provider: this.name,
        providerMessageId: data?.id,
      };
    } catch (error) {
      console.error('Resend email sending failed:', error);

      return {
        success: false,
        provider: this.name,
        error:
          error instanceof Error
            ? error.message
            : 'Unknown Resend sending error',
      };
    }
  }
}
