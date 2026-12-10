import { randomUUID } from 'node:crypto';
import { createTestDb, errorOf, inTx, type TestDb } from './db';
import { insertUser, seedFixture, type Fixture } from './fixtures';
import { actions } from './actions';

let db: TestDb;
let f: Fixture;

beforeAll(async () => {
  db = await createTestDb();
  f = await seedFixture(db.app);
});
afterAll(() => db.drop());

const q = (sql: string, params: unknown[] = []) => db.app.query(sql, params);

describe('migrations', () => {
  it('apply cleanly on an empty PostgreSQL database', async () => {
    const v = await q(`SELECT current_setting('server_version_num')::int AS v`);
    expect(v.rows[0].v).toBeGreaterThanOrEqual(170000);
    const tables = await q(
      `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
    );
    expect(tables.rows[0].n).toBe(30);
    const ext = await q(
      `SELECT extname FROM pg_extension WHERE extname IN ('pg_trgm', 'btree_gist') ORDER BY 1`,
    );
    expect(ext.rows.map((r) => r.extname)).toEqual(['btree_gist', 'pg_trgm']);
  });

  it('seed the five system roles and the permission catalogue', async () => {
    const roles = await q(
      `SELECT code FROM roles WHERE is_system ORDER BY code`,
    );
    expect(roles.rows.map((r) => r.code)).toEqual([
      'ADMIN',
      'DEPT_EMPLOYEE',
      'DEPT_HEAD',
      'DIRECTORATE_MANAGER',
      'WINDOW_CLERK',
    ]);
    const perms = await q(`SELECT count(*)::int AS n FROM permissions`);
    expect(perms.rows[0].n).toBe(29);
    const adminAll = await q(
      `SELECT count(*)::int AS n FROM role_permissions WHERE role_code = 'ADMIN' AND scope = 'ALL'`,
    );
    expect(adminAll.rows[0].n).toBe(29);
  });
});

describe('single-row constraints', () => {
  const citizen = (
    nid: string,
    phone = '0912345678',
    wa: string | null = null,
  ) =>
    q(
      `INSERT INTO citizens (full_name, full_name_normalized, national_id, phone, whatsapp_phone, created_by)
       VALUES ('x y z', 'x y z', $1, $2, $3, $4)`,
      [nid, phone, wa, f.user.clerk],
    );

  it('rejects a duplicate national id', async () => {
    expect(await errorOf(citizen('01234567891'))).toMatch(
      /citizens_national_id_unique/,
    );
  });
  it('rejects a malformed national id, phone and WhatsApp number', async () => {
    expect(await errorOf(citizen('0123456789A'))).toMatch(
      /citizens_national_id_format/,
    );
    expect(await errorOf(citizen('09999999999', '0812345678'))).toMatch(
      /citizens_phone_format/,
    );
    expect(
      await errorOf(citizen('09999999998', '0912345678', '12345')),
    ).toMatch(/citizens_whatsapp_format/);
  });
  it('rejects an unknown role (FK to roles)', async () => {
    expect(
      await errorOf(
        inTx(db.app, (c) => insertUser(c, 'boss', 'BOSS', f.dept.legal)),
      ),
    ).toMatch(/users_role_roles_code_fk/);
  });
  it('rejects a transaction type without a target or initial department', async () => {
    expect(
      await errorOf(
        q(
          `INSERT INTO transaction_types (name, target_days, initial_department_id) VALUES ('t0', 0, $1)`,
          [f.dept.legal],
        ),
      ),
    ).toMatch(/transaction_types_target_days_positive/);
    expect(
      await errorOf(
        q(`INSERT INTO transaction_types (name, target_days) VALUES ('t1', 2)`),
      ),
    ).toMatch(/initial_department_id/);
  });
});

describe('role and organization guards', () => {
  it('a department-anchored role requires a department', async () => {
    expect(
      await errorOf(
        inTx(db.app, (c) => insertUser(c, 'nodept', 'DEPT_EMPLOYEE', null)),
      ),
    ).toMatch(/requires a department/);
  });
  it('a directorate manager requires a directorate', async () => {
    expect(
      await errorOf(
        inTx(db.app, (c) =>
          insertUser(c, 'nodir', 'DIRECTORATE_MANAGER', null, null),
        ),
      ),
    ).toMatch(/requires a directorate/);
  });
  it('an inactive role cannot be given to new users', async () => {
    await q(
      `INSERT INTO roles (code, name_ar, anchor, is_active) VALUES ('ARCHIVIST', 'x', 'DEPARTMENT', false)`,
    );
    expect(
      await errorOf(
        inTx(db.app, (c) => insertUser(c, 'arch', 'ARCHIVIST', f.dept.legal)),
      ),
    ).toMatch(/role ARCHIVIST is inactive/);
  });
  it('a department head must be a member of that department', async () => {
    expect(
      await errorOf(
        q(`UPDATE departments SET head_user_id = $2 WHERE id = $1`, [
          f.dept.finance,
          f.user.ahmad,
        ]),
      ),
    ).toMatch(/head must be an active member/);
  });
  it('at most one head per department, and one person heads one department', async () => {
    expect(
      await errorOf(
        q(`UPDATE departments SET head_user_id = $2 WHERE id = $1`, [
          f.dept.finance,
          f.user.legalHead,
        ]),
      ),
    ).toMatch(/departments_head_user_id_unique|head must be/);
  });
  it('a department head cannot be disabled before another head is appointed', async () => {
    expect(
      await errorOf(
        q(`UPDATE users SET banned = true WHERE id = $1`, [f.user.financeHead]),
      ),
    ).toMatch(/is a department head/);
  });
  it('the last active administrator cannot be disabled or demoted', async () => {
    expect(
      await errorOf(
        q(`UPDATE users SET banned = true WHERE id = $1`, [f.user.admin]),
      ),
    ).toMatch(/last active administrator/);
    expect(
      await errorOf(
        q(
          `UPDATE users SET role = 'WINDOW_CLERK', department_id = $2 WHERE id = $1`,
          [f.user.admin, f.dept.window],
        ),
      ),
    ).toMatch(/last active administrator/);
  });
  it('only one single-window department', async () => {
    expect(
      await errorOf(
        q(
          `INSERT INTO departments (directorate_id, name, is_single_window) VALUES ($1, 'Window 2', true)`,
          [f.directorateId],
        ),
      ),
    ).toMatch(/departments_single_window_unique/);
  });
});

describe('holders of open work are protected', () => {
  let txId: string;
  beforeAll(async () => {
    const a = actions(db.app);
    txId = (
      await a.create({
        citizenId: f.citizen.other,
        typeId: f.typeId,
        clerk: f.user.clerk,
      })
    ).id;
    await a.assign(txId, f.user.legalHead, f.user.sara);
  });
  it('a user with an open assignment cannot be disabled or moved', async () => {
    expect(
      await errorOf(
        q(`UPDATE users SET banned = true WHERE id = $1`, [f.user.sara]),
      ),
    ).toMatch(/holds open transactions/);
    expect(
      await errorOf(
        q(`UPDATE users SET department_id = $2 WHERE id = $1`, [
          f.user.sara,
          f.dept.finance,
        ]),
      ),
    ).toMatch(/holds open transactions/);
  });
  it('a department with open transactions cannot be deactivated', async () => {
    expect(
      await errorOf(
        q(`UPDATE departments SET is_active = false WHERE id = $1`, [
          f.dept.legal,
        ]),
      ),
    ).toMatch(/department holds open transactions/);
  });
  it('the type routes the new transaction to its initial department head (no user yet)', async () => {
    const t = await q(
      `SELECT current_department_id, current_user_id FROM transactions WHERE id = $1`,
      [txId],
    );
    expect(t.rows[0].current_department_id).toBe(f.dept.legal);
  });
});

describe('append-only history and runtime privileges', () => {
  let eventId: number;
  beforeAll(async () => {
    const r = await q(`SELECT id FROM transaction_events LIMIT 1`);
    eventId = Number(r.rows[0].id);
    await q(
      `INSERT INTO audit_logs (actor_id, action) VALUES ($1, 'test.action')`,
      [f.user.admin],
    );
  });
  it('the runtime role has no UPDATE / DELETE / TRUNCATE on history', async () => {
    for (const sql of [
      `UPDATE transaction_events SET note = 'x' WHERE id = ${eventId}`,
      `DELETE FROM transaction_events WHERE id = ${eventId}`,
      `TRUNCATE transaction_events`,
      `UPDATE audit_logs SET action = 'x'`,
      `DELETE FROM audit_logs`,
    ]) {
      expect(await errorOf(q(sql))).toMatch(/permission denied/);
    }
  });
  it('even the schema owner is stopped by the append-only trigger', async () => {
    expect(
      await errorOf(
        db.owner.query(
          `UPDATE transaction_events SET note = 'x' WHERE id = $1`,
          [eventId],
        ),
      ),
    ).toMatch(/append-only/);
    expect(await errorOf(db.owner.query(`DELETE FROM audit_logs`))).toMatch(
      /append-only/,
    );
  });
  it('the runtime role cannot disable triggers (not the table owner)', async () => {
    expect(
      await errorOf(
        q(
          `ALTER TABLE transaction_events DISABLE TRIGGER transaction_events_append_only`,
        ),
      ),
    ).toMatch(/must be owner/);
  });
  it('the runtime role cannot delete core records', async () => {
    expect(
      await errorOf(q(`DELETE FROM citizens WHERE id = $1`, [f.citizen.owner])),
    ).toMatch(/permission denied/);
    expect(await errorOf(q(`DELETE FROM transactions`))).toMatch(
      /permission denied/,
    );
  });
  it('the runtime role can delete expired sessions (Better Auth)', async () => {
    await q(
      `INSERT INTO sessions (expires_at, token, user_id, updated_at) VALUES (now(), $1, $2, now())`,
      [randomUUID(), f.user.clerk],
    );
    expect(
      await errorOf(q(`DELETE FROM sessions WHERE expires_at <= now()`)),
    ).toBeNull();
  });
});
