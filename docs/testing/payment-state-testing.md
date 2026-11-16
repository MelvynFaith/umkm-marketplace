# Payment State and Coverage Report

## Callback decision table

Rows are the stored Payment status; columns are the status confirmed by the
Xendit Invoice API. Callback body status is not authoritative.

| Payment status | PAID / SETTLED | PENDING | EXPIRED |
|---|---|---|---|
| PENDING | SUCCEEDED; emit payment.succeeded | unchanged | EXPIRED; emit payment.expired |
| READY | SUCCEEDED; emit payment.succeeded | unchanged | EXPIRED; emit payment.expired |
| SUCCEEDED | unchanged | unchanged | unchanged |
| FAILED | unchanged; mark reconciliation | unchanged | unchanged |
| EXPIRED | unchanged; mark reconciliation | unchanged | unchanged |
| CANCELLED | unchanged; mark reconciliation | unchanged | unchanged |

The Xendit tests exercise all 24 supported status pairs, testing PAID and SETTLED
separately. Unsupported API statuses return 400. The table assumes matching
invoice identity, currency and amount, complete paid amount data and payment
before the local deadline.

- Invoice or external ID mismatch returns 400 without a payment transition.
- Amount mismatch or late payment preserves the status, marks reconciliation,
  emits no success event and returns 200. Invalid provider currency returns 400.
- Missing authoritative paid amount or unavailable provider/database returns 503
  for retry. Wrong callback token returns 401 before provider API access.
- Repeated callbacks are idempotent; success follows SQL commit.

## Payment state transitions

| Current state | Trigger | Next state / side effect |
|---|---|---|
| PENDING | Invoice creation succeeds | READY; save invoice ID and checkout URL |
| PENDING | Permanent rejection or exhausted retries | FAILED; emit payment.failed |
| PENDING | Order deadline passed | EXPIRED; emit payment.expired; no new invoice |
| PENDING / READY | Buyer cancellation | CANCELLED; enqueue invoice expiry if needed |
| PENDING / READY | Order expiry | EXPIRED; emit payment.expired; enqueue invoice expiry |
| PENDING / READY | Verified paid invoice | SUCCEEDED; emit payment.succeeded |
| PENDING / READY | Verified expired invoice | EXPIRED; emit payment.expired |
| Terminal state | Later non-paid callback | Preserve state |
| FAILED / EXPIRED / CANCELLED | Verified paid invoice | Preserve state; mark reconciliation |

Invoice closure uses durable EXPIRE_INVOICE jobs and requires migration 002.
Transient errors retry; permanent failure or exhausted retries requires manual
reconciliation. An invoice created concurrently with cancellation is recorded
and queued for closure. Automatic refunds are outside this implementation.
Lost creation responses are recovered using external_id before a retry.

## Validation

After combining the Xendit implementation, main and Benaya's hardening changes,
npm run typecheck passed and npm run test:coverage passed 329 backend tests with
zero failures. Coverage across services, Gateway and shared packages was 91.05%
lines, 86.29% branches and 90.11% functions, above the 88% / 85% / 85% thresholds.

These isolated tests use fake provider responses and PGlite. They do not prove
deployed checkout, actual webhook delivery or stock commitment.
