export function gatewayReadiness(services?: Array<{ binding: string }>): {
  expectedOrderHealthStatus: number;
  orderBusinessBinding: boolean;
  paymentBinding: boolean;
};
