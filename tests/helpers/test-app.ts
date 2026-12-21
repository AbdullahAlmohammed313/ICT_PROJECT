/**
 * Boots the real Nest AppModule against a brand-new, isolated PostgreSQL
 * database (migrated from ./drizzle) and exposes an HTTP client.
 *
 * Requires TEST_DATABASE_ADMIN_URL (superuser of a throw-away cluster).
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client, type Pool } from 'pg';
import request from 'supertest';
import { createTestDb, type TestDb } from '../../test/database/db';
import { seed, TEST_PASSWORD, type Seed, type UserKey } from '../fixtures/seed';

export const STAFF_ORIGIN = 'http://localhost:5173';
export const CITIZEN_ORIGIN = 'http://localhost:5174';
/** Non-secret value, valid only for the in-process test app. */
const TEST_AUTH_SECRET = 'masar-integration-tests-secret-0123456789';

export interface TestContext {
  app: INestApplication;
  server: ReturnType<INestApplication['getHttpServer']>;
  db: TestDb;
  seed: Seed;
  /** Superuser connection URL of this test database. */
  adminUrl: string;
  close(): Promise<void>;
}

function adminUrlFor(name: string) {
  const u = new URL(process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres');
  u.pathname = '/' + name;
  return u;
}

export async function startApp(options: { settings?: boolean } = {}): Promise<TestContext> {
  const db = await createTestDb();
  const appUrl = adminUrlFor(db.name);
  appUrl.searchParams.set('options', '-c role=masar_app');
  Object.assign(process.env, {
    NODE_ENV: 'test',
    PORT: '3000',
    DATABASE_URL: appUrl.toString(),
    BETTER_AUTH_SECRET: TEST_AUTH_SECRET,
    BETTER_AUTH_URL: 'http://localhost:3000',
    CORS_ORIGINS: `${STAFF_ORIGIN},${CITIZEN_ORIGIN}`,
    STAFF_ORIGINS: STAFF_ORIGIN,
  });
  const s = await seed(db.owner, options);
  // Required lazily: ConfigModule.forRoot validates process.env at import time.
  const { AppModule } = require('../../src/app.module') as typeof import('../../src/app.module');
  const { DeadlineNotificationsService } = require('../../src/modules/notifications/deadline-notifications.service') as typeof import('../../src/modules/notifications/deadline-notifications.service');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    // The real scanner is exercised directly in its own test; keep API tests deterministic.
    .overrideProvider(DeadlineNotificationsService)
    .useValue({})
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  await app.init();
  return {
    app,
    server: app.getHttpServer(),
    db,
    seed: s,
    adminUrl: adminUrlFor(db.name).toString(),
    async close() {
      await app.close();
      await db.drop();
    },
  };
}

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

/** Supertest wrapper that carries the session cookie and a trusted Origin. */
export class Api {
  constructor(
    readonly server: TestContext['server'],
    readonly cookie: string | null = null,
    readonly userId: string | null = null,
    private readonly origin: string | null = STAFF_ORIGIN,
  ) {}
  private req(method: Method, path: string) {
    let r = request(this.server)[method](path);
    if (this.origin) r = r.set('Origin', this.origin);
    if (this.cookie) r = r.set('Cookie', this.cookie);
    return r;
  }
  get(path: string) { return this.req('get', path); }
  post(path: string, body?: object) { return this.req('post', path).send(body ?? {}); }
  patch(path: string, body?: object) { return this.req('patch', path).send(body ?? {}); }
  put(path: string, body?: unknown) { return this.req('put', path).send(body as object); }
  withOrigin(origin: string | null) { return new Api(this.server, this.cookie, this.userId, origin); }
}

export function cookieFrom(res: request.Response): string {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return (raw ?? []).map((c) => c.split(';')[0]).filter((c) => !c.endsWith('=')).join('; ');
}

export async function login(ctx: TestContext, user: string, password = TEST_PASSWORD): Promise<Api> {
  const res = await request(ctx.server).post('/auth/login').set('Origin', STAFF_ORIGIN).send({ username: user, password });
  if (res.status !== 200) throw new Error(`login ${user} failed: ${res.status} ${JSON.stringify(res.body)}`);
  return new Api(ctx.server, cookieFrom(res), res.body.data.id);
}

export async function loginAll<K extends UserKey>(ctx: TestContext, users: K[]): Promise<Record<K, Api>> {
  const out = {} as Record<K, Api>;
  for (const u of users) out[u] = await login(ctx, u);
  return out;
}

/** Run SQL as the schema owner (assertions / legacy fixtures). */
export async function q<T = Record<string, unknown>>(pool: Pool, text: string, values: unknown[] = []): Promise<T[]> {
  return (await pool.query(text, values)).rows as T[];
}

/**
 * Shift every timestamp of one transaction into the past. Uses a superuser
 * session with triggers disabled, ONLY inside the throw-away test database.
 */
export async function backdate(ctx: TestContext, transactionId: string, seconds: number) {
  const c = new Client({ connectionString: ctx.adminUrl });
  await c.connect();
  const iv = `${seconds} seconds`;
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL session_replication_role = replica');
    const shift = async (table: string, cols: string[], key = 'transaction_id') => {
      const set = cols.map((col) => `${col}=${col}-$2::interval`).join(',');
      await c.query(`UPDATE ${table} SET ${set} WHERE ${key}=$1`, [transactionId, iv]);
    };
    await shift('transactions', ['created_at', 'last_event_at', 'closed_at', 'updated_at'], 'id');
    await shift('transaction_events', ['occurred_at', 'recorded_at']);
    await shift('status_intervals', ['started_at', 'ended_at']);
    await shift('department_visits', ['arrived_at', 'left_at']);
    await shift('assignments', ['assigned_at', 'received_at', 'ended_at']);
    await shift('citizen_access_tokens', ['issued_at', 'expires_at', 'revoked_at']);
    await shift('communications', ['occurred_at', 'recorded_at']);
    await shift('external_transfers', ['sent_at', 'returned_at']);
    await c.query('COMMIT');
  } finally {
    await c.end();
  }
}

/** Register a transaction as the given clerk and return the response body data. */
export async function register(api: Api, body: Record<string, unknown>) {
  const res = await api.post('/transactions', body);
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as { transaction: { id: string; trackingNo: string; lastEventAt: string; status: string }; receipt: { trackingToken: string; expiresAt: string } };
}

/** Run a lifecycle command with the current version. */
export async function command(api: Api, id: string, action: string, body: Record<string, unknown> = {}) {
  const t = await api.get(`/transactions/${id}`);
  return api.post(`/transactions/${id}/${action}`, { expectedLastEventAt: t.body.data?.lastEventAt, ...body });
}
