
import { createEmailProvider } from './providerFactory';
import type {
  EmailMessage,
  EmailProviderConfig,
  EmailSendResult,
} from './types';

export * from './types';
export { createEmailProvider } from './providerFactory';

export async function sendEmail(
  message: EmailMessage,
  config: EmailProviderConfig,
): Promise<EmailSendResult> {
  const provider = createEmailProvider(config);
  return provider.send(message);
}
