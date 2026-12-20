/**
 * Small structured JSON logger for server-side diagnostics.
 *
 * Logs never contain request bodies, passwords, bearer tokens, service-account keys
 * or database credentials. Errors are reduced to safe fields before serialisation so
 * third-party error objects cannot leak arbitrary properties into log storage.
 */
export type LogLevel = 'info' | 'warn' | 'error';

/** Removes URL credentials and common bearer-token shapes from a log message. */
export function redactLogText(value: string): string {
  return value
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^@\s/]+@/gi, '$1***@')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, '$1***')
    .slice(0, 2000);
}

export interface SafeError {
  name: string;
  message: string;
  stack?: string;
}

export function safeError(err: unknown, includeStack = false): SafeError {
  if (err instanceof Error) {
    const out: SafeError = {
      name: err.name || 'Error',
      message: redactLogText(err.message || ''),
    };
    if (includeStack && err.stack) {
      out.stack = redactLogText(err.stack.split('\n').slice(0, 12).join('\n'));
    }
    return out;
  }
  if (typeof err === 'string') return { name: 'Error', message: redactLogText(err) };
  return { name: 'Error', message: 'Non-error value thrown' };
}

export function logEvent(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...fields,
  };
  let line: string;
  try {
    line = JSON.stringify(entry);
  } catch {
    line = JSON.stringify({ ts: entry.ts, level, event, logSerializationError: true });
  }
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}
