export interface RequestLogEntry {
  service: string;
  correlationId: string;
  method: string;
  route: string;
  status: number;
  durationMs: number;
}

export type RequestLogger = (entry: RequestLogEntry) => void;

// One JSON line per request. Only the path is logged, never the query string,
// headers or body, so OAuth codes, tokens and e-mail addresses cannot leak.
export const consoleRequestLog: RequestLogger = entry => console.log(JSON.stringify({ level: 'info', ...entry }));
