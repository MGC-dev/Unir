
import 'server-only';

import {
  queueEmail,
  type QueueEmailInput,
} from './queueEmail';

/**
 * The single entry point for CRM email events.
 * All CRM modules should use this instead of sending emails directly.
 */
export async function sendCrmEmail(input: QueueEmailInput): Promise<void> {
  try {
    const result = await queueEmail(input);

    console.info('[CRM Email]', {
      emailLogId: result.emailLogId,
      eventType: input.eventType,
      duplicate: result.duplicate,
    });
  } catch (error) {
    // Email failure must never roll back a successful business operation.
    console.error('[CRM Email] Could not queue email:', {
      eventType: input.eventType,
      entityId: input.entityId,
      error: error instanceof Error ? error.message : error,
    });
  }
}
