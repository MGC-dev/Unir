
import 'server-only';

import { createEmailProvider } from './providerFactory';
import type {
  EmailMessage,
  EmailProviderName,
  EmailSendResult,
} from './types';

const SUPPORTED_PROVIDERS: EmailProviderName[] = [
  'gmail_smtp',
  'amazon_ses_smtp',
  'custom_smtp',
  'resend',
];

function getConfiguredProvider(): EmailProviderName {
  // SMTP is the default. Resend remains optional.
  const configuredProvider = process.env.EMAIL_PROVIDER || 'custom_smtp';

  if (!SUPPORTED_PROVIDERS.includes(configuredProvider as EmailProviderName)) {
    throw new Error(`Unsupported EMAIL_PROVIDER: ${configuredProvider}`);
  }

  return configuredProvider as EmailProviderName;
}

export async function sendEmail(
  message: EmailMessage,
  providerName?: EmailProviderName,
): Promise<EmailSendResult> {
  const selectedProvider = providerName || getConfiguredProvider();
  const provider = createEmailProvider(selectedProvider);

  return provider.send(message);
}

// import 'server-only';

// import { createEmailProvider } from './providerFactory';
// import type {
//   EmailMessage,
//   EmailProviderName,
//   EmailSendResult,
// } from './types';

// const SUPPORTED_PROVIDERS: EmailProviderName[] = [
//   'gmail_smtp',
//   'amazon_ses_smtp',
//   'custom_smtp',
//   'resend',
// ];

// function getConfiguredProvider(): EmailProviderName {
//   const configuredProvider = process.env.EMAIL_PROVIDER || 'resend';

//   if (
//     !SUPPORTED_PROVIDERS.includes(
//       configuredProvider as EmailProviderName,
//     )
//   ) {
//     throw new Error(
//       `Unsupported EMAIL_PROVIDER: ${configuredProvider}`,
//     );
//   }

//   return configuredProvider as EmailProviderName;
// }

// export async function sendEmail(
//   message: EmailMessage,
//   providerName?: EmailProviderName,
// ): Promise<EmailSendResult> {
//   const selectedProvider = providerName || getConfiguredProvider();

//   const provider = createEmailProvider(selectedProvider);

//   return provider.send(message);
// }
