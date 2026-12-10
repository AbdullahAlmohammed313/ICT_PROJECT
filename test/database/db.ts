/**
 * Test database harness for the schema tests (npm run test:db).
 *
 * Each test file gets a brand-new PostgreSQL database, migrated from the
 * committed ./drizzle migrations exactly as production would be:
 *   - the schema is owned by masar_owner (runs migrations),
 *   - tests act as masar_app (the runtime role) via SET ROLE.
 *
 * TEST_DATABASE_ADMIN_URL must point to a superuser connection, e.g.
 *   postgres://postgres:postgres@localhost:5432/postgres
 */
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client, Pool, type PoolClient } from 'pg';

const ADMIN_URL =
  process.env.TEST_DATABASE_ADMIN_URL ??
  'postgres://postgres:postgres@localhost:5432/postgres';

export interface TestDb {
  name: string;
  /** Pool acting as the runtime role masar_app. */
  app: Pool;
  /** Pool acting as the schema owner masar_owner. */
  owner: Pool;
  drop(): Promise<void>;
}

function urlFor(db: string): string {
  const u = new URL(ADMIN_URL);
  u.pathname = `/${db}`;
  return u.toString();
}

function rolePool(db: string, role: 'masar_app' | 'masar_owner'): Pool {
  // The role is set at connection start, before any query runs.
  return new Pool({
    connectionString: urlFor(db),
    max: 10,
    options: `-c role=${role}`,
  });
}

export async function createTestDb(): Promise<TestDb> {
  const name = `masar_test_${Date.now()}_${randomBytes(3).toString('hex')}`;
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'masar_owner') THEN CREATE ROLE masar_owner NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'masar_app') THEN CREATE ROLE masar_app NOLOGIN; END IF;
    END $$;`);
  await admin.query(`CREATE DATABASE ${name} OWNER masar_owner`);
  await admin.end();

  // Same steps as src/database/sql/roles.sql, scoped to this database.
  const su = new Client({ connectionString: urlFor(name) });
  await su.connect();
  await su.query(`
    REVOKE ALL ON SCHEMA public FROM PUBLIC;
    ALTER SCHEMA public OWNER TO masar_owner;
    GRANT USAGE ON SCHEMA public TO masar_app;
    ALTER DEFAULT PRIVILEGES FOR ROLE masar_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE ON TABLES TO masar_app;
    ALTER DEFAULT PRIVILEGES FOR ROLE masar_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO masar_app;
    SET ROLE masar_owner;`);
  await migrate(drizzle(su), {
    migrationsFolder: path.join(__dirname, '..', '..', 'drizzle'),
  });
  await su.end();

  const app = rolePool(name, 'masar_app');
  const owner = rolePool(name, 'masar_owner');
  return {
    name,
    app,
    owner,
    async drop() {
      await app.end();
      await owner.end();
      const c = new Client({ connectionString: ADMIN_URL });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await c.end();
    },
  };
}

/** Run fn inside BEGIN/COMMIT on one connection; ROLLBACK and rethrow on error. */
export async function inTx<T>(
  pool: Pool,
  fn: (c: PoolClient) => Promise<T>,
): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/** Resolves to the error message, or null if the promise succeeded. */
export async function errorOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}
