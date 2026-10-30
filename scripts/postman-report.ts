export interface PostmanRunReport {
  checkedAt: string;
  credentialMode: 'local-demo-not-google-login';
  stage: 'configuration' | 'preflight' | 'collection' | 'completed';
  storage: string | null;
  requests: number;
  assertions: number;
  failedAssertions: number;
  failures: number;
  passed: boolean;
  errorCode?: string;
}

// Own the report lifecycle before configuration/preflight so a failed attempt
// replaces a previous successful result. Never serialize the original error.
export async function recordPostmanRun(
  execute: (report: PostmanRunReport) => Promise<void>,
  save: (report: PostmanRunReport) => Promise<void>,
  describeError: (error: unknown) => string,
): Promise<PostmanRunReport> {
  const report: PostmanRunReport = {
    checkedAt: new Date().toISOString(), credentialMode: 'local-demo-not-google-login',
    stage: 'configuration', storage: null, requests: 0, assertions: 0,
    failedAssertions: 0, failures: 0, passed: false,
  };
  try {
    await execute(report);
  } catch (error) {
    report.passed = false;
    report.errorCode = describeError(error);
    throw error;
  } finally {
    report.checkedAt = new Date().toISOString();
    await save(report);
  }
  return report;
}
