export interface Counter { count: number; resetAt: number }
export interface Decision { allowed: boolean; retryAfter: number }

export function consumeWindow(previous: Counter | undefined, now: number, limit: number, windowMs: number) {
  const counter = previous && previous.resetAt > now ? previous : { count: 0, resetAt: now + windowMs };
  const allowed = counter.count < limit;
  return {
    counter: { ...counter, count: allowed ? counter.count + 1 : counter.count },
    decision: { allowed, retryAfter: Math.max(1, Math.ceil((counter.resetAt - now) / 1000)) },
  };
}

// One object per hashed bucket. A storage transaction serializes concurrent requests
// across gateway instances; a process-local Map is deliberately not used in production.
export class GatewayRateLimiter {
  constructor(private readonly state: DurableObjectState) {}

  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    const { limit, windowMs } = await request.json() as { limit: number; windowMs: number };
    if (!Number.isInteger(limit) || limit < 1 || limit > 10000 ||
      !Number.isInteger(windowMs) || windowMs < 1000 || windowMs > 60000) return new Response(null, { status: 400 });
    const decision = await this.state.storage.transaction(async transaction => {
      const result = consumeWindow(await transaction.get<Counter>('counter'), Date.now(), limit, windowMs);
      await transaction.put('counter', result.counter);
      await transaction.setAlarm(result.counter.resetAt);
      return result.decision;
    });
    return Response.json(decision);
  }

  async alarm(): Promise<void> {
    await this.state.storage.transaction(async transaction => {
      const counter = await transaction.get<Counter>('counter');
      if (!counter || counter.resetAt <= Date.now()) await transaction.delete('counter');
      else await transaction.setAlarm(counter.resetAt);
    });
  }
}
