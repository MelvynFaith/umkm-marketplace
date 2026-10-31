-- Auth-only schema. Migration runner owns the transaction.
CREATE TABLE auth_users (
  id text PRIMARY KEY CHECK (char_length(id) BETWEEN 1 AND 200),
  google_sub text NOT NULL UNIQUE CHECK (char_length(google_sub) BETWEEN 1 AND 255),
  email text NOT NULL CHECK (char_length(email) BETWEEN 1 AND 320),
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 120),
  role text NOT NULL DEFAULT 'buyer' CHECK (role IN ('buyer', 'seller', 'admin')),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (updated_at >= created_at)
);

-- Email can change; it is neither a login key nor an authority for role/ownership.
-- google_sub is immutable; internal id stays stable when roles change.
CREATE TABLE auth_seller_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES auth_users(id) ON DELETE RESTRICT,
  shop_name text NOT NULL CHECK (shop_name = btrim(shop_name) AND char_length(shop_name) BETWEEN 1 AND 120),
  shop_description text NOT NULL CHECK (shop_description = btrim(shop_description) AND char_length(shop_description) BETWEEN 1 AND 2000),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by text REFERENCES auth_users(id) ON DELETE RESTRICT,
  reason text CHECK (reason = btrim(reason) AND char_length(reason) BETWEEN 1 AND 500),
  CHECK (reviewed_at IS NULL OR reviewed_at >= created_at),
  CHECK (reviewed_by IS NULL OR reviewed_by <> user_id),
  CONSTRAINT auth_application_decision CHECK (
    (status = 'PENDING' AND reviewed_at IS NULL AND reviewed_by IS NULL AND reason IS NULL)
    OR (status = 'APPROVED' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL AND reason IS NULL)
    OR (status = 'REJECTED' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL AND reason IS NOT NULL)
  )
);

CREATE UNIQUE INDEX auth_one_pending_application_per_user
  ON auth_seller_applications(user_id) WHERE status = 'PENDING';
CREATE INDEX auth_applications_status_page
  ON auth_seller_applications(status, created_at DESC, id DESC);
CREATE INDEX auth_applications_user_history
  ON auth_seller_applications(user_id, created_at DESC, id DESC);

CREATE TABLE auth_onboarding_lock (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton)
);
INSERT INTO auth_onboarding_lock(singleton) VALUES (true);
