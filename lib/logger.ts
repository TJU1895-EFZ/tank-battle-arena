/**
 * Structured logger for game actions.
 * Outputs JSON lines to stdout for easy ingestion by log aggregators.
 * In production, pipe to Axiom, Datadog, or any JSON-compatible sink.
 */

type LogLevel = 'info';

interface LogEntry {
  level: LogLevel;
  action: string;
  tankId?: string;
  tankName?: string;
  diceValue?: number;
  result?: string;
  durationMs?: number;
  error?: string;
  [key: string]: unknown;
}

function log(entry: LogEntry): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    ...entry,
  });
  console.log(line);
}

export function logAction(
  action: string,
  details: Omit<LogEntry, 'level' | 'action'> = {}
): void {
  log({ level: 'info', action, ...details });
}

