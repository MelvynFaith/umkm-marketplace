# Payment State and Coverage Report

## Callback decision table

Rows are the Payment status before the callback; columns are the status confirmed by the Xendit
Invoice API. `PAID` and `SETTLED` are equivalent. A `409` caused by an invoice/record mismatch is
handled before this table.

| Payment status | `PAID` / `SETTLED` | `PENDING` / unknown | `EXPIRED` | `FAILED` |
|---|---|---|---|---|
| `PENDING` | `SUCCEEDED`, emit `payment.succeeded` | unchanged | `EXPIRED`, emit `payment.expired` | `FAILED`, emit `payment.failed` |
| `READY` | `SUCCEEDED`, emit `payment.succeeded` | unchanged | `EXPIRED`, emit `payment.expired` | `FAILED`, emit `payment.failed` |
| `SUCCEEDED` | unchanged | unchanged | unchanged | unchanged |
| `FAILED` | unchanged, set `requires_reconciliation` | unchanged | unchanged | unchanged |
| `EXPIRED` | unchanged, set `requires_reconciliation` | unchanged | unchanged | unchanged |
| `CANCELLED` | unchanged, set `requires_reconciliation` | unchanged | unchanged | unchanged |

`tests/payment-xendit.test.ts` exercises all 30 status pairs. The provider API status, rather than
the callback body status, determines the transition. A paid amount mismatch preserves the current
payment status, sets `requires_reconciliation`, emits no payment event, and returns `409`.

## Payment state-transition table

| Current state | Trigger | Next state / side effect |
|---|---|---|
| `PENDING` | Invoice creation succeeds | `READY`; save provider reference and checkout URL |
| `PENDING` | Provider permanently rejects or retries are exhausted | `FAILED`; emit `payment.failed` |
| `PENDING` | `expiresAt` has passed before invoice creation | `EXPIRED`; emit `payment.expired`; do not call provider |
| `PENDING` / `READY` | Buyer cancels order | `CANCELLED`; queue Xendit invoice expiry if an invoice exists |
| `PENDING` / `READY` | Order expiry event | `EXPIRED`; emit `payment.expired`; queue invoice expiry if needed |
| `PENDING` / `READY` | Confirmed provider payment | `SUCCEEDED`; emit `payment.succeeded` |
| `PENDING` / `READY` | Confirmed provider failure/expiry | `FAILED` / `EXPIRED`; emit matching event |
| `SUCCEEDED` / `FAILED` / `EXPIRED` / `CANCELLED` | Later non-paid callback | Preserve terminal state |
| `FAILED` / `EXPIRED` / `CANCELLED` | Confirmed `PAID` / `SETTLED` or paid amount mismatch | Preserve terminal state; set `requires_reconciliation`; operator reviews and, if needed, refunds through Xendit Dashboard |

The worker's invoice-expiry job retries transient failures. If it cannot expire an invoice, it
sets `requires_reconciliation` and records a failed provider job for operator review. It never
reopens the order or changes a terminal Payment state automatically.

## Coverage

Command:

```text
node --experimental-test-coverage --import tsx --test tests/payment-*.test.ts
```

Result: 85 tests passed, 0 failed. Node's report for the Payment-focused suite:

| Module | Line | Branch | Function |
|---|---:|---:|---:|
| `services/payment/src/index.ts` | 55.04% | 73.33% | 66.67% |
| `services/payment/src/consumers/order-events.ts` | 97.13% | 82.86% | 100.00% |
| `services/payment/src/jobs/provider-worker.ts` | 86.70% | 75.61% | 75.00% |
| `services/payment/src/lib/db.ts` | 72.50% | 66.67% | 37.50% |
| `services/payment/src/lib/event-validator.ts` | 81.21% | 42.55% | 100.00% |
| `services/payment/src/lib/idempotency.ts` | 100.00% | 100.00% | 100.00% |
| `services/payment/src/lib/outbox.ts` | 100.00% | 90.00% | 100.00% |
| `services/payment/src/lib/xendit-client.ts` | 87.19% | 63.27% | 78.95% |
| `services/payment/src/relay/outbox-relay.ts` | 73.18% | 71.43% | 87.50% |
| `services/payment/src/routes/payments.ts` | 95.93% | 86.49% | 85.71% |
| `services/payment/src/routes/webhooks.ts` | 93.67% | 72.81% | 85.71% |

The Node summary across all loaded files (including shared security and Order parser code) was
84.34% line, 72.20% branch, and 76.43% function coverage. Midtrans implementation coverage is
lower because it is retained only for legacy callbacks; new invoice creation uses Xendit and
fails closed when its key is missing.
