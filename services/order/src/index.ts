import { Hono } from 'hono';

export interface OrderEnv {
  APP_ENV: 'development' | 'test' | 'production';
}
interface Variables { correlationId: string }

export function createOrderApp() {
  const app = new Hono<{ Bindings: OrderEnv; Variables: Variables }>();
  app.use('*', async (c, next) => {
    const provided = c.req.header('X-Correlation-ID');
    c.set('correlationId', provided && /^[a-f\d-]{36}$/i.test(provided) ? provided : crypto.randomUUID());
    await next();
    c.header('X-Correlation-ID', c.get('correlationId'));
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cache-Control', 'no-store');
  });
  const error = (code: string, message: string, id: string) => ({ error: { code, message, correlationId: id } });
  // Liveness only; it does not prove Neon, Catalog or Queues are reachable.
  app.get('/health', c => c.json({ service: 'order', status: 'ok' }));
  app.notFound(c => c.json(error('NOT_FOUND', 'Route tidak ditemukan', c.get('correlationId')), 404));
  app.onError((_err, c) => c.json(error('INTERNAL_SERVER_ERROR', 'Kesalahan internal', c.get('correlationId')), 500));
  return app;
}

export default createOrderApp();
