
import 'server-only';

import type { EmailProvider, EmailProviderName } from './types';
import { NodemailerProvider } from './providers/nodemailer.provider';
import { ResendProvider } from './providers/resend.provider';

export function createEmailProvider(
  providerName: EmailProviderName,
): EmailProvider {
  switch (providerName) {
    case 'gmail_smtp':
    case 'amazon_ses_smtp':
    case 'custom_smtp':
      return new NodemailerProvider(providerName);

    case 'resend':
      return new ResendProvider();

    default: {
      const unsupportedProvider: never = providerName;
      throw new Error(`Unsupported email provider: ${unsupportedProvider}`);
    }
  }
}
