/** Organization, users, citizens and types used by the schema tests. */
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { inTx } from './db';

export interface Fixture {
  directorateId: string;
  dept: { window: string; legal: string; finance: string };
  user: {
    admin: string;
    clerk: string;
    windowHead: string;
    legalHead: string;
    ahmad: string;
    sara: string;
    financeHead: string;
    financeEmp: string;
    dirManager: string;
  };
  citizen: { owner: string; other: string };
  typeId: string;
  externalEntityId: string;
}

export async function insertUser(
  c: PoolClient,
  username: string,
  role: string,
  departmentId: string | null,
  directorateId: string | null = null,
): Promise<string> {
  const id = randomUUID();
  await c.query(
    `INSERT INTO users (id, name, email, username, role, department_id, directorate_id, updated_at)
     VALUES ($1, $2, $3, $2, $4, $5, $6, now())`,
    [
      id,
      username,
      `${username}@masar.local`,
      role,
      departmentId,
      directorateId,
    ],
  );
  return id;
}

export async function seedFixture(pool: Pool): Promise<Fixture> {
  return inTx(pool, async (c) => {
    const directorateId = randomUUID();
    await c.query(
      `INSERT INTO directorates (id, name) VALUES ($1, 'General Secretariat')`,
      [directorateId],
    );
    const dept = {
      window: randomUUID(),
      legal: randomUUID(),
      finance: randomUUID(),
    };
    await c.query(
      `INSERT INTO departments (id, directorate_id, name, is_single_window) VALUES
        ($1, $4, 'Single Window', true), ($2, $4, 'Legal', false), ($3, $4, 'Finance', false)`,
      [dept.window, dept.legal, dept.finance, directorateId],
    );
    const user = {
      admin: await insertUser(c, 'admin', 'ADMIN', null),
      clerk: await insertUser(c, 'clerk', 'WINDOW_CLERK', dept.window),
      windowHead: await insertUser(c, 'window_head', 'DEPT_HEAD', dept.window),
      legalHead: await insertUser(c, 'legal_head', 'DEPT_HEAD', dept.legal),
      ahmad: await insertUser(c, 'ahmad', 'DEPT_EMPLOYEE', dept.legal),
      sara: await insertUser(c, 'sara', 'DEPT_EMPLOYEE', dept.legal),
      financeHead: await insertUser(
        c,
        'finance_head',
        'DEPT_HEAD',
        dept.finance,
      ),
      financeEmp: await insertUser(
        c,
        'finance_emp',
        'DEPT_EMPLOYEE',
        dept.finance,
      ),
      dirManager: await insertUser(
        c,
        'dir_manager',
        'DIRECTORATE_MANAGER',
        null,
        directorateId,
      ),
    };
    await c.query(`UPDATE departments SET head_user_id = $2 WHERE id = $1`, [
      dept.window,
      user.windowHead,
    ]);
    await c.query(`UPDATE departments SET head_user_id = $2 WHERE id = $1`, [
      dept.legal,
      user.legalHead,
    ]);
    await c.query(`UPDATE departments SET head_user_id = $2 WHERE id = $1`, [
      dept.finance,
      user.financeHead,
    ]);

    const citizen = { owner: randomUUID(), other: randomUUID() };
    await c.query(
      `INSERT INTO citizens (id, full_name, full_name_normalized, national_id, phone, created_by) VALUES
        ($1, 'Osama Mohammad Ali', 'osama mohammad ali', '01234567891', '0912345678', $3),
        ($2, 'Rami Khaled Saleh', 'rami khaled saleh', '01234567892', '0933333333', $3)`,
      [citizen.owner, citizen.other, user.clerk],
    );
    const typeId = randomUUID();
    await c.query(
      `INSERT INTO transaction_types (id, name, target_days, initial_department_id) VALUES ($1, 'Civil record statement', 2, $2)`,
      [typeId, dept.legal],
    );
    const externalEntityId = randomUUID();
    await c.query(
      `INSERT INTO external_entities (id, name) VALUES ($1, 'Civil Court')`,
      [externalEntityId],
    );
    return { directorateId, dept, user, citizen, typeId, externalEntityId };
  });
}
