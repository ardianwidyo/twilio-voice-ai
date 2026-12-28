/**
 * Fastify logger options for Neon Functions. Neon collects console output only, and pino writes to
 * the stdout file descriptor directly, so without this the call logs never show up there.
 */
export function consoleLogger(
  level: string,
  write: (line: string) => void = console.log,
): { level: string; stream: { write: (line: string) => void } } {
  return { level, stream: { write: (line) => write(line.trimEnd()) } };
}
