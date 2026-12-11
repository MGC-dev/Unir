
import nodemailer from 'nodemailer';
import type {
  EmailMessage,
  EmailProvider,
  EmailProviderName,
  EmailSendResult,
} from '../types';

export class NodemailerProvider implements EmailProvider {
  readonly name: EmailProviderName;

  constructor(
    private readonly providerName: EmailProviderName,
    private readonly config: {
      host: string;
      port: number;
      secure: boolean;
      user: string;
      password: string;
    },
  ) {
    this.name = providerName;
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const transporter = nodemailer.createTransport({
      host: this.config.host,
      port: this.config.port,
      secure: this.config.secure,
      auth: {
        user: this.config.user,
        pass: this.config.password,
      },
    });

    const result = await transporter.sendMail({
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

    return {
      success: true,
      provider: this.name,
      providerMessageId: result.messageId,
    };
  }
}
