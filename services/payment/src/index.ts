import { Hono } from 'hono';
import { getPool, type Env } from './lib/db.js';
import { validateEnvelope } from './lib/event-validator.js';
import { handleOrderCreated, handleOrderCancelled } from './consumers/order-events.js';
import { createXenditClient } from './lib/xendit-client.js';
import { runProviderWorker } from './jobs/provider-worker.js';
import { registerPaymentsRoute } from './routes/payments.js';
import { registerWebhooksRoute } from './routes/webhooks.js';
import { createCloudflareQueueAdapter } from './lib/queue-adapter.js';
import { runOutboxRelay } from './relay/outbox-relay.js';

export type PaymentEnv = Env;

interface RequestLog {
  requestId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
}

function validRequestId(value: string | undefined): value is string {
  return !!value && /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(value);
}

export function createPaymentApp(dependencies: { log?: (entry: RequestLog) => void } = {}) {
  const app = new Hono<{ Bindings: PaymentEnv }>();
  const log = dependencies.log ?? (entry => console.log(JSON.stringify(entry)));

  app.use('*', async (c, next) => {
    const started = Date.now();
    await next();
    const responseRequestId = c.res.headers.get('X-Correlation-ID') ?? undefined;
    const requestIdHeader = c.req.header('X-Correlation-ID');
    const requestId = validRequestId(responseRequestId)
      ? responseRequestId
      : validRequestId(requestIdHeader)
        ? requestIdHeader
        : crypto.randomUUID();
    c.header('X-Correlation-ID', requestId);
    c.header('Cache-Control', 'no-store');
    log({
      requestId,
      method: c.req.method,
      path: new URL(c.req.url).pathname,
      status: c.res.status,
      durationMs: Math.max(0, Date.now() - started),
    });
  });

  app.get('/health', c =>
    c.json({
      status: 'ok',
      service: 'payment-service',
      env: c.env?.APP_ENV ?? 'development',
      timestamp: new Date().toISOString(),
    })
  );

  registerPaymentsRoute(app);
  registerWebhooksRoute(app);

  // Development-only endpoint to trigger provider worker manually.
  app.post('/dev/run-provider-worker', async c => {
  if (c.env?.APP_ENV !== 'development') {
    return c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: 'Route tidak ditemukan',
          correlationId: c.req.header('X-Correlation-ID') ?? null,
        },
      },
      404
    );
  }

  const db = getPool(c.env);
  if (!db) {
    return c.json(
      {
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Database tidak terkonfigurasi',
          correlationId: c.req.header('X-Correlation-ID') ?? null,
        },
      },
      503
    );
  }

    const client = createXenditClient(c.env);
    const result = await runProviderWorker(db, client);
    return c.json(result);
  });

  app.post('/dev/run-outbox-relay', async c => {
  if (c.env?.APP_ENV !== 'development') {
    return c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: 'Route tidak ditemukan',
          correlationId: c.req.header('X-Correlation-ID') ?? null,
        },
      },
      404
    );
  }

  const db = getPool(c.env);
  if (!db) {
    return c.json(
      {
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Database tidak terkonfigurasi',
          correlationId: c.req.header('X-Correlation-ID') ?? null,
        },
      },
      503
    );
  }
  if (!c.env.PAYMENT_QUEUE) {
    return c.json(
      {
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Payment queue tidak terkonfigurasi',
          correlationId: c.req.header('X-Correlation-ID') ?? null,
        },
      },
      503
    );
  }

  const queue = createCloudflareQueueAdapter(c.env.PAYMENT_QUEUE);
  return c.json(await runOutboxRelay(db, queue));
  });

  app.notFound(c => {
    const requestIdHeader = c.req.header('X-Correlation-ID');
    const requestId = validRequestId(requestIdHeader) ? requestIdHeader : crypto.randomUUID();
    c.header('X-Correlation-ID', requestId);
    return c.json({
      error: {
        code: 'NOT_FOUND',
        message: 'Resource not found.',
        correlationId: requestId,
      },
    }, 404);
  });

  app.onError((err, c) => {
    const existingId = c.req.header('X-Correlation-ID') ?? c.res.headers.get('X-Correlation-ID') ?? undefined;
    const correlationId = validRequestId(existingId) ? existingId : crypto.randomUUID();
    console.error(JSON.stringify({
      service: 'payment-service',
      requestId: correlationId,
      outcome: 'unhandled-error',
      error: err instanceof Error ? err.name : 'UNKNOWN',
    }));
    c.header('X-Correlation-ID', correlationId);
    return c.json(
      {
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Internal server error.',
          correlationId,
        },
      },
      500
    );
  });
  return app;
}

// Worker entrypoint supporting HTTP, Cloudflare Queues, and Scheduled cron triggers
const app = createPaymentApp();
export default {
  fetch: app.fetch,

  // Cloudflare Queues consumer handler for asynchronous order events.
  async queue(batch: MessageBatch<any>, env: PaymentEnv, ctx?: ExecutionContext): Promise<void> {
    for (const msg of batch.messages) {
      try {
        const event = msg.body;
        const v = validateEnvelope(event);
        if (!v.ok) {
          console.error(JSON.stringify({
            service: 'payment-service',
            requestId: crypto.randomUUID(),
            messageId: msg.id,
            outcome: 'invalid-event-envelope',
          }));
          msg.ack(); // Poison message - ack to avoid infinite retries
          continue;
        }

        const db = getPool(env);
        if (!db) {
          console.error(JSON.stringify({
            service: 'payment-service',
            requestId: v.value.correlationId,
            messageId: msg.id,
            outcome: 'database-unavailable',
          }));
          msg.retry();
          continue;
        }

        if (event.type === 'order.created') {
          await handleOrderCreated(db, event);
        } else if (event.type === 'order.cancelled') {
          await handleOrderCancelled(db, event);
        } else {
          console.warn('Unknown event type:', event.type);
          msg.ack();
          continue;
        }

        msg.ack();
      } catch (err) {
        const event = msg.body as { correlationId?: unknown; type?: unknown };
        console.error(JSON.stringify({
          service: 'payment-service',
          requestId: typeof event?.correlationId === 'string' ? event.correlationId : crypto.randomUUID(),
          eventType: typeof event?.type === 'string' ? event.type : 'unknown',
          outcome: 'consumer-retry',
          error: err instanceof Error ? err.name : 'UNKNOWN',
        }));
        msg.retry(); // Allow Cloudflare Queues retry with exponential backoff
      }
    }
  },

  // Cloudflare Cron scheduled trigger for provider jobs and outbox relay.
  async scheduled(event: ScheduledEvent, env: PaymentEnv, ctx?: ExecutionContext): Promise<void> {
    const db = getPool(env);
    const requestId = crypto.randomUUID();
    if (!db) {
      console.error(JSON.stringify({ service: 'payment-service', requestId, outcome: 'scheduled-database-unavailable' }));
      return;
    }
    const client = createXenditClient(env);
    const result = await runProviderWorker(db, client);
    console.log(JSON.stringify({ service: 'payment-service', requestId, outcome: 'provider-worker-complete', result }));

    if (!env.PAYMENT_QUEUE) {
      console.error(JSON.stringify({ service: 'payment-service', requestId, outcome: 'queue-unavailable' }));
      return;
    }

    const queue = createCloudflareQueueAdapter(env.PAYMENT_QUEUE);
    const relayStats = await runOutboxRelay(db, queue);
    console.log(JSON.stringify({ service: 'payment-service', requestId, outcome: 'outbox-relay-complete', result: relayStats }));
  },
};
