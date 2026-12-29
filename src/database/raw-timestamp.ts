/**
 * Convert a timestamptz read through raw `tx.execute(sql...)` into a Date.
 * Drizzle returns those columns as PostgreSQL text (only typed selects are mapped),
 * so type the row field as `string` and convert it here before using it.
 */
export function rawTimestamp(value: string | Date): Date {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid database timestamp');
  return date;
}
