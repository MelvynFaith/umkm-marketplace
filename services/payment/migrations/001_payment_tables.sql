-- Payment-only schema. Migration runner owns the transaction.

-- ============================================================================
-- A. TABEL PAYMENT (FR-PAY-01, FR-PAY-02, FR-PAY-03, FR-PAY-04, NFR-REL-01)
-- Transaksi pembayaran utama untuk pesanan UMKM.
-- Mencatat pesanan, URL redirect Snap Midtrans, status transaksi, dan expiry.
-- ============================================================================
CREATE TABLE IF NOT EXISTS payment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE,
  buyer_id text NOT NULL CHECK (char_length(buyer_id) BETWEEN 1 AND 200),
  shop_id text NOT NULL CHECK (char_length(shop_id) BETWEEN 1 AND 100),
  amount bigint NOT NULL CHECK (amount >= 0),
  currency text NOT NULL DEFAULT 'IDR' CHECK (currency = 'IDR'),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'READY', 'SUCCEEDED', 'FAILED', 'EXPIRED', 'CANCELLED')),
  provider_ref text,
  payment_url text,
  expires_at timestamptz NOT NULL,
  requires_reconciliation boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (updated_at >= created_at)
);

CREATE INDEX IF NOT EXISTS payment_buyer_id_idx ON payment(buyer_id);
CREATE INDEX IF NOT EXISTS payment_status_idx ON payment(status);
CREATE INDEX IF NOT EXISTS payment_order_id_idx ON payment(order_id);

-- ============================================================================
-- B. TABEL INBOX (NFR-REL-03)
-- Menjamin pemrosesan event asinkron idempotent at-least-once (mis. order.created).
-- Redelivery event yang sama tidak akan memicu efek ganda.
-- ============================================================================
CREATE TABLE IF NOT EXISTS inbox (
  consumer_name text NOT NULL CHECK (char_length(consumer_name) BETWEEN 1 AND 100),
  event_id uuid NOT NULL,
  event_type text NOT NULL CHECK (char_length(event_type) BETWEEN 1 AND 100),
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer_name, event_id)
);

CREATE INDEX IF NOT EXISTS inbox_processed_at_idx ON inbox(processed_at);

-- ============================================================================
-- C. TABEL OUTBOX (NFR-REL-05)
-- Pola Transactional Outbox: Event payment.succeeded / failed / expired disimpan
-- atomik bersama perubahan status di database sebelum di-relay ke Cloudflare Queues.
-- ============================================================================
CREATE TABLE IF NOT EXISTS outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL UNIQUE,
  event_type text NOT NULL CHECK (char_length(event_type) BETWEEN 1 AND 100),
  aggregate_id text NOT NULL CHECK (char_length(aggregate_id) BETWEEN 1 AND 100),
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'FAILED')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_retry_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  CHECK (sent_at IS NULL OR sent_at >= created_at)
);

CREATE INDEX IF NOT EXISTS outbox_pending_relay_idx ON outbox(next_retry_at) WHERE status = 'PENDING';

-- ============================================================================
-- D. TABEL PROVIDER_JOBS (NFR-REL-02)
-- Durable background execution untuk pemanggilan API pihak ketiga (Midtrans Snap / Status).
-- Worker memanggil provider di luar transaksi SQL dengan retry backoff.
-- ============================================================================
CREATE TABLE IF NOT EXISTS provider_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES payment(id) ON DELETE CASCADE,
  job_type text NOT NULL CHECK (job_type IN ('CREATE_SNAP', 'CHECK_STATUS')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text,
  next_retry_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (updated_at >= created_at)
);

CREATE INDEX IF NOT EXISTS provider_jobs_pending_idx ON provider_jobs(next_retry_at) WHERE status IN ('PENDING', 'RUNNING');
CREATE INDEX IF NOT EXISTS provider_jobs_payment_id_idx ON provider_jobs(payment_id);

-- ============================================================================
-- E. TABEL CANCELLED_ORDERS (ADR-0006, NFR-REL-03)
-- Tombstone untuk menangani kondisi race condition di mana event order.cancelled
-- tiba di Payment Service lebih dulu daripada event order.created.
-- ============================================================================
CREATE TABLE IF NOT EXISTS cancelled_orders (
  order_id uuid PRIMARY KEY,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 255),
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cancelled_orders_received_at_idx ON cancelled_orders(received_at);

-- ============================================================================
-- F. TABEL WEBHOOK_EVENTS (NFR-SEC-05, NFR-REL-03)
-- Menyimpan riwayat notifikasi webhook Midtrans untuk mencegah duplikasi pemrosesan
-- (deduplication) saat provider mengirimkan webhook berulang kali.
-- ============================================================================
CREATE TABLE IF NOT EXISTS webhook_events (
  event_id text PRIMARY KEY CHECK (char_length(event_id) BETWEEN 1 AND 255),
  transaction_id text NOT NULL CHECK (char_length(transaction_id) BETWEEN 1 AND 255),
  transaction_status text NOT NULL CHECK (char_length(transaction_status) BETWEEN 1 AND 50),
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS webhook_events_transaction_id_idx ON webhook_events(transaction_id);
