// Minimal typing for the part of Newman the tests use; the package ships no declarations.
declare module 'newman' {
  export interface Failure { source?: { name?: string }; error?: { test?: string; message?: string } }
  export interface Summary { run: { failures: Failure[]; stats: { requests: { total: number }; assertions: { total: number } } } }
  export interface RunOptions { collection: unknown; environment?: unknown; reporters?: string[] }
  const newman: { run(options: RunOptions, callback: (error: Error | null, summary: Summary) => void): void };
  export default newman;
}
