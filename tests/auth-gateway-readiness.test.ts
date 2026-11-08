import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gatewayReadiness } from '../scripts/auth-gateway-readiness.mjs';

test('Online readiness distinguishes missing, health-only and business Order bindings', () => {
  for (const health of [false, true]) {
    for (const order of [false, true]) {
      for (const payment of [false, true]) {
        const services = [
          ...(health ? [{ binding: 'ORDER_HEALTH' }] : []),
          ...(order ? [{ binding: 'ORDER' }] : []),
          ...(payment ? [{ binding: 'PAYMENT' }] : []),
        ];
        assert.deepEqual(gatewayReadiness(services), {
          expectedOrderHealthStatus: health || order ? 200 : 503,
          orderBusinessBinding: order,
          paymentBinding: payment,
        });
      }
    }
  }
  assert.equal(gatewayReadiness().expectedOrderHealthStatus, 503);
});
