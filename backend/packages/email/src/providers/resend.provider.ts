
import { Resend } from 'resend';
import type {
  EmailMessage,
  EmailProvider,
  EmailSendResult,
} from '../types';

export class ResendProvider implements EmailProvider {
  readonly name = 'resend' as const;

  constructor(private readonly apiKey: string) {}

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const client = new Resend(this.apiKey);

    const { data, error } = await client.emails.send({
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

    if (error || !data) {
      throw new Error(`Resend email failed: ${error?.message ?? 'No message ID returned'}`);
    }

    return {
      success: true,
      provider: this.name,
      providerMessageId: data.id,
    };
  }
}
