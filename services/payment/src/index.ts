import { probeInvoiceRecovery } from './lib/xendit-diagnostics.js';
import { Hono } from 'hono';
import { getPool, type Env, type DatabasePool } from './lib/db.js';
import { isValidUuid, validateEnvelope } from './lib/event-validator.js';
import { handleOrderCreated, handleOrderCancelled } from './consumers/order-events.js';
import { createXenditClient } from './lib/xendit-client.js';
import { checkPaymentExpiry, runProviderWorker } from './jobs/provider-worker.js';
import { registerPaymentsRoute } from './routes/payments.js';
import { registerWebhooksRoute } from './routes/webhooks.js';
import { createCloudflareQueueAdapter } from './lib/queue-adapter.js';
import { runOutboxRelay } from './relay/outbox-relay.js';
import { runNowForEnv } from './lib/run-now.js';

export type PaymentEnv = Env;

export function createPaymentApp(dependencies: { log?: (entry: { requestId: string; method: string; path: string; status: number; durationMs: number }) => void } = {}) {
const app = new Hono<{ Bindings: PaymentEnv }>();
app.use('*', async (c, next) => {
  const started = Date.now(); await next();
  const requested = c.res.headers.get('X-Correlation-ID') || c.req.header('X-Correlation-ID');
  const requestId = requested && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requested) ? requested : crypto.randomUUID();
  c.header('X-Correlation-ID', requestId); c.header('Cache-Control', 'no-store');
  (dependencies.log ?? (entry => console.log(JSON.stringify(entry))))({ requestId, method: c.req.method, path: new URL(c.req.url).pathname, status: c.res.status, durationMs: Date.now() - started });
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

// Development-only endpoint to trigger provider worker manually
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

app.notFound(c =>
  c.json(
    {
      error: {
        code: 'NOT_FOUND',
        message: 'Resource not found.',
        correlationId: c.req.header('X-Correlation-ID') ?? null,
      },
    },
    404
  )
);

app.onError((err, c) => {
  console.error(JSON.stringify({ service: 'payment-service', code: 'INTERNAL_ERROR' }));
  const correlationId =
    c.req.header('X-Correlation-ID') ||
    c.res.headers.get('X-Correlation-ID') ||
    crypto.randomUUID();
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
const app = createPaymentApp();

// Worker entrypoint supporting HTTP, Cloudflare Queues, and Scheduled cron triggers
export default {
  fetch: app.fetch,

  // Cloudflare Queues consumer handler for asynchronous order events.
  async queue(batch: MessageBatch<any>, env: PaymentEnv, ctx?: ExecutionContext): Promise<void> {
    let handled = false;
    let checkedExpiry = false;
    for (const msg of batch.messages) {
      let db: DatabasePool | null = null;
      const event = msg.body;
      const expiryCheck = event?.type === 'payment.check-expiry';
      try {
        if (expiryCheck) {
          if (!isValidUuid(event.orderId) || !isValidUuid(event.correlationId)) {
            msg.ack();
            continue;
          }
          db = getPool(env);
          const provider = createXenditClient(env);
          if (!db || await checkPaymentExpiry(db, provider, event.orderId, event.correlationId) === 'retry') {
            msg.retry({ delaySeconds: 30 });
            continue;
          }
          checkedExpiry = true;
          msg.ack();
          continue;
        }
        const v = validateEnvelope(event);
        if (!v.ok) {
          console.error('Invalid envelope:', v.error, 'msgId:', msg.id);
          msg.ack(); // Poison message - ack to avoid infinite retries
          continue;
        }

        db = getPool(env);
        if (!db) {
          console.error('DB not configured, message will retry');
          msg.retry();
          continue;
        }

        if (event.type === 'order.created') {
          const { orderId, expiresAt } = await handleOrderCreated(db, v.value);
          handled = true;
          if (env.PAYMENT_EXPIRY_QUEUE) {
            const delaySeconds = Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000));
            await env.PAYMENT_EXPIRY_QUEUE.send(
              { type: 'payment.check-expiry', orderId, correlationId: v.value.correlationId },
              { delaySeconds: Math.min(delaySeconds, 24 * 60 * 60) },
            );
          }
        } else if (event.type === 'order.cancelled') {
          await handleOrderCancelled(db, event);
        } else {
          console.warn('Unknown event type:', event.type);
          msg.ack();
          continue;
        }

        msg.ack();
        handled = true;
      } catch (err) {
        console.error('Consumer error:', err);
        if (expiryCheck) msg.retry({ delaySeconds: 30 });
        else msg.retry();
      } finally { await db?.close(); }
    }
    // Create invoices and publish events now instead of waiting for Cron (NFR-PERF-04).
    if (handled || checkedExpiry) await runNowForEnv(env, { providers: handled, relay: true });
  },

  // Cloudflare Cron scheduled trigger for provider jobs and outbox relay.
  async scheduled(event: ScheduledEvent, env: PaymentEnv, ctx?: ExecutionContext): Promise<void> {
    if (env.XENDIT_SECRET_KEY && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(env.XENDIT_RECOVERY_PROBE_ORDER_ID ?? '')) {
      const result = await probeInvoiceRecovery(env.XENDIT_SECRET_KEY, env.XENDIT_RECOVERY_PROBE_ORDER_ID!);
      console.log(JSON.stringify({ event: 'payment.xendit.readonly-probe', requestId: crypto.randomUUID(), ...result }));
    }
    const db = getPool(env);
    if (!db) {
      console.error('[relay] DB not configured, skipping outbox relay');
      console.error('DB not configured, skipping provider worker');
      return;
    }
    try {
    const client = createXenditClient(env);
    const result = await runProviderWorker(db, client);
    console.log('Provider worker:', result);

    if (!env.PAYMENT_QUEUE) {
      console.error('[relay] PAYMENT_QUEUE binding not configured');
      return;
    }

    const queue = createCloudflareQueueAdapter(env.PAYMENT_QUEUE);
    const relayStats = await runOutboxRelay(db, queue);
    console.log('[relay] stats:', relayStats);
    } finally { await db.close(); }
  },
};
