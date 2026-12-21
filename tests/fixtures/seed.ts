/**
 * Realistic organization used by the API / workflow tests.
 * Synthetic data only; inserted into a throw-away test database.
 */
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { inTx } from '../../test/database/db';

/** Synthetic test-only credential shared by every seeded account. */
export const TEST_PASSWORD = 'Masar-Test-Pass-2026';

export const USERS = {
  admin: { role: 'ADMIN', dept: null, dir: null, name: 'مدير النظام' },
  clerk: { role: 'WINDOW_CLERK', dept: 'window', dir: null, name: 'موظف النافذة' },
  clerk2: { role: 'WINDOW_CLERK', dept: 'window', dir: null, name: 'موظف النافذة الثاني' },
  winhead: { role: 'DEPT_HEAD', dept: 'window', dir: null, name: 'رئيس النافذة' },
  legalhead: { role: 'DEPT_HEAD', dept: 'legal', dir: null, name: 'رئيس القانونية' },
  legalemp: { role: 'DEPT_EMPLOYEE', dept: 'legal', dir: null, name: 'موظف القانونية' },
  legalemp2: { role: 'DEPT_EMPLOYEE', dept: 'legal', dir: null, name: 'موظف القانونية الثاني' },
  finhead: { role: 'DEPT_HEAD', dept: 'finance', dir: null, name: 'رئيس المالية' },
  finemp: { role: 'DEPT_EMPLOYEE', dept: 'finance', dir: null, name: 'موظف المالية' },
  dirmgr: { role: 'DIRECTORATE_MANAGER', dept: null, dir: 'services', name: 'مدير مديرية الخدمات' },
  findirmgr: { role: 'DIRECTORATE_MANAGER', dept: null, dir: 'finance', name: 'مدير مديرية المالية' },
} as const;
export type UserKey = keyof typeof USERS;

export interface Seed {
  dir: { services: string; finance: string };
  dept: { window: string; legal: string; finance: string; archive: string };
  user: Record<UserKey, string>;
  citizen: { owner: string; submitter: string; other: string };
  citizenData: { owner: { nationalId: string; phone: string; fullName: string } };
  type: { legal: string; finance: string; inactive: string };
  docType: string;
  externalEntity: string;
}

async function insertUser(c: PoolClient, username: string, hash: string, deptIds: Record<string, string>, dirIds: Record<string, string>) {
  const u = USERS[username as UserKey];
  const id = randomUUID();
  await c.query(
    `INSERT INTO users (id,name,email,username,display_username,role,department_id,directorate_id,updated_at)
     VALUES ($1,$2,$3,$4,$4,$5,$6,$7,now())`,
    [id, u.name, `${username}@masar.local`, username, u.role, u.dept ? deptIds[u.dept] : null, u.dir ? dirIds[u.dir] : null],
  );
  await c.query(
    `INSERT INTO accounts (id,account_id,provider_id,user_id,password,updated_at) VALUES ($1,$2::text,'credential',$2::uuid,$3,now())`,
    [randomUUID(), id, hash],
  );
  return id;
}

export async function seed(owner: Pool, options: { settings?: boolean } = {}): Promise<Seed> {
  // better-auth/crypto is the same hasher the API uses for login.
  const { hashPassword } = require('better-auth/crypto') as typeof import('better-auth/crypto');
  const hash = await hashPassword(TEST_PASSWORD);
  return inTx(owner, async (c) => {
    const dir = { services: randomUUID(), finance: randomUUID() };
    await c.query(`INSERT INTO directorates (id,name) VALUES ($1,'مديرية الخدمات'),($2,'مديرية المالية')`, [dir.services, dir.finance]);
    const dept = { window: randomUUID(), legal: randomUUID(), finance: randomUUID(), archive: randomUUID() };
    await c.query(
      `INSERT INTO departments (id,directorate_id,name,is_single_window) VALUES
       ($1,$5,'النافذة الواحدة',true),($2,$5,'الشؤون القانونية',false),($3,$6,'الشؤون المالية',false),($4,$5,'الأرشيف',false)`,
      [dept.window, dept.legal, dept.finance, dept.archive, dir.services, dir.finance],
    );
    const user = {} as Record<UserKey, string>;
    for (const key of Object.keys(USERS) as UserKey[]) user[key] = await insertUser(c, key, hash, dept, dir);
    await c.query(`UPDATE departments SET head_user_id=$2 WHERE id=$1`, [dept.window, user.winhead]);
    await c.query(`UPDATE departments SET head_user_id=$2 WHERE id=$1`, [dept.legal, user.legalhead]);
    await c.query(`UPDATE departments SET head_user_id=$2 WHERE id=$1`, [dept.finance, user.finhead]);

    const citizen = { owner: randomUUID(), submitter: randomUUID(), other: randomUUID() };
    const citizenData = { owner: { nationalId: '01234567890', phone: '0912345678', fullName: 'أحمد محمد العلي' } };
    await c.query(
      `INSERT INTO citizens (id,full_name,full_name_normalized,national_id,phone,whatsapp_phone,created_by) VALUES
       ($1,'أحمد محمد العلي','احمد محمد العلي','01234567890','0912345678','0998765432',$4),
       ($2,'سارة خالد الحسن','ساره خالد الحسن','11111111111','0933333333',NULL,$4),
       ($3,'محمود علي الأحمد','محمود علي الاحمد','22222222222','0944444444',NULL,$4)`,
      [citizen.owner, citizen.submitter, citizen.other, user.admin],
    );

    const type = { legal: randomUUID(), finance: randomUUID(), inactive: randomUUID() };
    await c.query(
      `INSERT INTO transaction_types (id,name,target_days,initial_department_id,is_active) VALUES
       ($1,'استشارة قانونية',5,$4,true),($2,'معاملة مالية',1,$5,true),($3,'نوع متوقف',3,$4,false)`,
      [type.legal, type.finance, type.inactive, dept.legal, dept.finance],
    );
    const docType = randomUUID();
    await c.query(
      `INSERT INTO document_types (id,name,allowed_mime_types,max_size_bytes) VALUES ($1,'صورة الهوية','{application/pdf,image/jpeg}',1048576)`,
      [docType],
    );
    const externalEntity = randomUUID();
    await c.query(`INSERT INTO external_entities (id,name,kind) VALUES ($1,'المحكمة الابتدائية','محكمة')`, [externalEntity]);

    if (options.settings !== false) {
      await c.query(
        `INSERT INTO settings (key,value,updated_by) VALUES
         ('daily_limit.per_owner','3'::jsonb,$1),('daily_limit.per_submitter','2'::jsonb,$1),('access_token.tracking_ttl_days','30'::jsonb,$1)`,
        [user.admin],
      );
    }
    return { dir, dept, user, citizen, citizenData, type, docType, externalEntity };
  });
}
