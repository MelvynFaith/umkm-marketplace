import { createHash } from 'node:crypto';

// Git may change line endings; substantive SQL changes must still be rejected.
export function migrationChecksumMatches(sql: string, recorded: string): boolean {
  return [sql, sql.replace(/\r\n/g, '\n'), sql.replace(/\r?\n/g, '\r\n')]
    .some(text => createHash('sha256').update(text).digest('hex') === recorded);
}
