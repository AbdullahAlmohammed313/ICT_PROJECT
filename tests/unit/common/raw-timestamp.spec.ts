import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { rawTimestamp } from '../../../src/database/raw-timestamp.js';
import { transactions } from '../../../src/database/schema/index.js';

const TIMESTAMPTZ_OID = 1184;
/** Real Drizzle session over a stub pg client that applies Drizzle's own type parser. */
function rawQuery(text: string) {
  const client = { query: async (q: any) => ({ rows: [{ at: q.types.getTypeParser(TIMESTAMPTZ_OID, 'text')(text) }] }) };
  return drizzle(client as any);
}

describe('rawTimestamp (regression D-1)', () => {
  it.each([
    ['2026-12-24 10:00:00.123+00', '2026-12-24T10:00:00.123Z'],
    ['2026-12-24 13:00:00.123+03', '2026-12-24T10:00:00.123Z'],
    ['2026-12-24 15:30:00+05:30', '2026-12-24T10:00:00.000Z'],
    ['2026-12-24 10:00:00.123456+00', '2026-12-24T10:00:00.123Z'],
  ])('converts PostgreSQL text %s', (text, iso) => {
    expect(rawTimestamp(text).toISOString()).toBe(iso);
  });

  it('keeps Date values and rejects invalid ones', () => {
    const date = new Date('2026-12-24T10:00:00.123Z');
    expect(rawTimestamp(date).getTime()).toBe(date.getTime());
    expect(() => rawTimestamp('nope')).toThrow('Invalid database timestamp');
  });

  it('makes a raw execute() result writable to a timestamp column', async () => {
    const db = rawQuery('2026-12-24 10:00:00.123+00');
    const { rows: [{ at }] } = await db.execute<{ at: string }>(sql`select clock_timestamp() as at`);
    expect(db.update(transactions).set({ lastEventAt: rawTimestamp(at) }).toSQL().params).toContain('2026-12-24T10:00:00.123Z');
  });

  it('no source file types a raw execute() column as Date', () => {
    const src = join(process.cwd(), 'src');
    const offenders = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && /execute<\{[^}]*:\s*Date\b/.test(readFileSync(join(src, file), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
