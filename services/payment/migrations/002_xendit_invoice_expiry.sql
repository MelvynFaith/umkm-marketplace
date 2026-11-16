ALTER TABLE provider_jobs
  DROP CONSTRAINT IF EXISTS provider_jobs_job_type_check;

ALTER TABLE provider_jobs
  ADD CONSTRAINT provider_jobs_job_type_check
  CHECK (job_type IN ('CREATE_SNAP', 'CHECK_STATUS', 'EXPIRE_INVOICE'));
