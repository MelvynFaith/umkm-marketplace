CREATE TABLE auth_reactivation_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL UNIQUE,
  user_id text NOT NULL REFERENCES auth_users(id),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by text REFERENCES auth_users(id),
  review_reason text,
  CHECK (reviewed_by IS NULL OR reviewed_by <> user_id),
  CHECK ((status='PENDING' AND reviewed_at IS NULL AND reviewed_by IS NULL AND review_reason IS NULL)
    OR (status='APPROVED' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL AND review_reason IS NULL)
    OR (status='REJECTED' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL AND review_reason IS NOT NULL AND char_length(review_reason) BETWEEN 1 AND 500))
);
CREATE UNIQUE INDEX auth_one_pending_reactivation ON auth_reactivation_requests(user_id) WHERE status='PENDING';
CREATE INDEX auth_reactivation_queue ON auth_reactivation_requests(status,created_at,id);
