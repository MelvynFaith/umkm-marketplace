import type { QueueProducer } from '../relay/outbox-relay.js';

export interface QueueAdapter extends QueueProducer {}

export interface CloudflareQueueBinding {
  send(message: unknown, options?: { contentType?: string }): Promise<void>;
}

export function createCloudflareQueueAdapter(
  binding: CloudflareQueueBinding
): QueueAdapter {
  return {
    send: (message, options) => binding.send(message, options),
  };
}

export interface MockQueueOptions {
  failFirstN?: number;
  failEventTypes?: string[];
}

export class MockQueue implements QueueAdapter {
  readonly calls: Array<{
    message: unknown;
    options?: { contentType?: string };
  }> = [];
  readonly failures: Set<string>;
  private remainingFailures: number;

  constructor(options: MockQueueOptions = {}) {
    this.remainingFailures = options.failFirstN ?? 0;
    this.failures = new Set(options.failEventTypes ?? []);
  }

  async send(
    message: unknown,
    options?: { contentType?: string }
  ): Promise<void> {
    this.calls.push({ message, options });

    const type =
      typeof message === 'object' &&
      message !== null &&
      'type' in message &&
      typeof message.type === 'string'
        ? message.type
        : undefined;
    if (this.remainingFailures > 0) {
      this.remainingFailures--;
      throw new Error('SIMULATED_QUEUE_FAILURE');
    }
    if (type && this.failures.has(type)) {
      throw new Error(`SIMULATED_QUEUE_FAILURE: ${type}`);
    }
  }
}
