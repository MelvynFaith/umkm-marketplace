export interface WorkerBinding { binding: string; service: string }

// Keep optional services across regeneration; never infer or deploy a Worker.
export function gatewayServiceBindings(previous: unknown, selected: { order?: string; payment?: string; orderHealth?: string } = {}): WorkerBinding[] {
  if (previous !== undefined && !Array.isArray(previous)) throw new Error('GATEWAY_BINDINGS_INVALID');
  const result: WorkerBinding[] = [
    { binding: 'AUTH', service: 'umkm-d-auth-sesi08' },
    { binding: 'CATALOG', service: 'umkm-d-catalog-sesi08' },
  ];
  for (const [binding, choice] of [['ORDER', selected.order], ['PAYMENT', selected.payment], ['ORDER_HEALTH', selected.orderHealth]] as const) {
    const saved = (previous || []).filter((record: any) => record?.binding === binding);
    if (saved.length > 1) throw new Error('GATEWAY_BINDINGS_DUPLICATE');
    const service = choice ?? saved[0]?.service;
    if (service === undefined) continue;
    if (typeof service !== 'string' || !/^[a-zA-Z0-9_-]{1,63}$/.test(service)) throw new Error('GATEWAY_WORKER_NAME_INVALID');
    // Preserve environment/entrypoint settings on existing service bindings.
    result.push({ ...saved[0], binding, service });
  }
  return result;
}
