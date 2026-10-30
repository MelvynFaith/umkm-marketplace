import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordPostmanRun, type PostmanRunReport } from '../scripts/postman-report.js';

test('configuration and preflight failures replace a stale PASS report without leaking error details', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'umkm-postman-report-'));
  const path = join(directory, 'last-run.json');
  try {
    for (const stage of ['configuration', 'preflight'] as const) {
      await writeFile(path, JSON.stringify({ checkedAt: 'old', passed: true, requests: 17, assertions: 33 }));
      const failure = new Error('raw provider error with SECRET_TOKEN and database password');
      await assert.rejects(recordPostmanRun(async report => {
        report.stage = stage;
        throw failure;
      }, async report => { await writeFile(path, JSON.stringify(report)); }, () => 'LOCAL_CHECK_FAILED'), error => error === failure);
      const saved = await readFile(path, 'utf8');
      const report = JSON.parse(saved) as PostmanRunReport;
      assert.equal(report.passed, false);
      assert.equal(report.stage, stage);
      assert.equal(report.errorCode, 'LOCAL_CHECK_FAILED');
      assert.equal(report.requests, 0);
      assert.equal(report.assertions, 0);
      assert.ok(Number.isFinite(Date.parse(report.checkedAt)));
      assert.doesNotMatch(saved, /SECRET_TOKEN|database password|raw provider/);
    }
  } finally { await rm(path, { force: true }); await rmdir(directory); }
});

test('completed runs retain their statistics when saved', async () => {
  const writes: PostmanRunReport[] = [];
  const report = await recordPostmanRun(async current => {
    Object.assign(current, { stage: 'completed', storage: 'postgres', requests: 17, assertions: 33, passed: true });
  }, async current => { writes.push(structuredClone(current)); }, () => 'UNEXPECTED_ERROR');
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0], report);
  assert.equal(report.passed, true);
  assert.equal(report.requests, 17);
  assert.equal(report.assertions, 33);
  assert.equal(report.errorCode, undefined);
});
