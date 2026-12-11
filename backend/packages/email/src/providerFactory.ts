
import { NodemailerProvider } from './providers/nodemailer.provider';
import { ResendProvider } from './providers/resend.provider';
import type {
  EmailProvider,
  EmailProviderConfig,
} from './types';

export function createEmailProvider(
  config: EmailProviderConfig,
): EmailProvider {
  switch (config.provider) {
    case 'gmail_smtp':
    case 'amazon_ses_smtp':
    case 'custom_smtp': {
      if (!config.smtp) {
        throw new Error('SMTP configuration is missing');
      }

      return new NodemailerProvider(config.provider, config.smtp);
    }

    case 'resend': {
      if (!config.resendApiKey) {
        throw new Error('RESEND_API_KEY is missing');
      }

      return new ResendProvider(config.resendApiKey);
    }

    default:
      throw new Error('Unsupported email provider');
  }
}
