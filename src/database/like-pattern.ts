/** Build a `LIKE`/`ILIKE` "contains" pattern that treats `%`, `_` and `\` in user input as plain text. */
export function containsPattern(value: string): string {
  return '%' + value.replace(/[\\%_]/g, '\\$&') + '%';
}
