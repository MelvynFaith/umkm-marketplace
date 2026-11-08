// Health-only routing must not imply that checkout is connected.
export function gatewayReadiness(services = []) {
  const has = name => services.some(row => row.binding === name);
  return {
    expectedOrderHealthStatus: has('ORDER_HEALTH') || has('ORDER') ? 200 : 503,
    orderBusinessBinding: has('ORDER'),
    paymentBinding: has('PAYMENT'),
  };
}
