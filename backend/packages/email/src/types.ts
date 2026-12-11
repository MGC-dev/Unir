
export type EmailProviderName =
  | 'gmail_smtp'
  | 'amazon_ses_smtp'
  | 'custom_smtp'
  | 'resend';

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
  cid?: string;
  contentDisposition?: 'attachment' | 'inline';
}

export interface EmailMessage {
  from: string;
  to: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  replyTo?: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: EmailAttachment[];
}

export interface EmailSendResult {
  success: boolean;
  provider: EmailProviderName;
  providerMessageId?: string;
}

export interface EmailProvider {
  readonly name: EmailProviderName;
  send(message: EmailMessage): Promise<EmailSendResult>;
}

export interface EmailProviderConfig {
  provider: EmailProviderName;
  smtp?: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    password: string;
  };
  resendApiKey?: string;
}
