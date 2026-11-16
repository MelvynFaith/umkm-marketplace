-- Admin audit log (NFR-SEC-10). One row per administrative decision, written in the same transaction as the
-- decision, so a decision without a record (or a record without a decision) cannot exist.
-- Only internal identifiers are stored: no email, display name or free-text reason, to keep personal data minimal.
CREATE TABLE auth_admin_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  admin_id text NOT NULL REFERENCES auth_users(id),
  action text NOT NULL CHECK (action IN (
    'SELLER_APPLICATION_APPROVED', 'SELLER_APPLICATION_REJECTED',
    'REACTIVATION_REQUEST_APPROVED', 'REACTIVATION_REQUEST_REJECTED',
    'USER_SUSPENDED', 'USER_REACTIVATED')),
  target_user_id text NOT NULL REFERENCES auth_users(id),
  -- The application or reactivation request that was decided; NULL for a direct suspend or reactivate.
  target_ref uuid,
  correlation_id text CHECK (correlation_id IS NULL OR char_length(correlation_id) BETWEEN 1 AND 64)
);
CREATE INDEX auth_admin_audit_by_time ON auth_admin_audit_log(occurred_at, id);
CREATE INDEX auth_admin_audit_by_target ON auth_admin_audit_log(target_user_id, occurred_at);

-- Rows are never changed or removed. The runtime role only gets SELECT and INSERT; this trigger also stops the
-- owner by accident, because a change has to drop the trigger first and that shows up in the migration history.
CREATE FUNCTION auth_admin_audit_log_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'auth_admin_audit_log is append-only' USING ERRCODE = 'integrity_constraint_violation';
END;
$$;
CREATE TRIGGER auth_admin_audit_log_no_change BEFORE UPDATE OR DELETE ON auth_admin_audit_log
  FOR EACH ROW EXECUTE FUNCTION auth_admin_audit_log_immutable();
