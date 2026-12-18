// Explicit owner-run one-time bootstrap; no default passwords, no automatic seeding.
import 'dotenv/config';
import { Pool } from 'pg';
import { hashPassword } from 'better-auth/crypto';
import { randomUUID } from 'node:crypto';
const username=process.env.MASAR_BOOTSTRAP_USERNAME?.trim().toLowerCase();
const password=process.env.MASAR_BOOTSTRAP_PASSWORD;
const name=process.env.MASAR_BOOTSTRAP_NAME?.trim();
if(!username || !/^[a-z0-9_.-]{3,30}$/.test(username) || !password || password.length<12 || password.length>128 || !name || !process.env.DATABASE_URL) throw Error('Set bootstrap username, name, password (12–128 chars) and DATABASE_URL via environment.');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
try {
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(873202601)');
    const {rows}=await client.query('SELECT id FROM users LIMIT 1');
    if(rows.length) throw Error('Bootstrap refused: users already exist.');
    const id=randomUUID();
    const hash=await hashPassword(password);
    await client.query('INSERT INTO users (id,name,email,username,display_username,role,banned) VALUES ($1,$2,$3,$4,$4,$5,false)',[id,name,username+'@masar.local',username,'ADMIN']);
    await client.query('INSERT INTO accounts (id,account_id,provider_id,user_id,password) VALUES ($1,$2::text,$3,$2::uuid,$4)',[randomUUID(),id,'credential',hash]);
    await client.query('INSERT INTO audit_logs (actor_id,action,entity_type,entity_id) VALUES ($1,$2,$3,$1::text)',[id,'user.bootstrap','user']);
    await client.query('COMMIT');
    console.log('First administrator created. Remove bootstrap credentials from environment.');
  } catch(error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
} catch { console.error('Bootstrap failed or existing users prevent bootstrap. No credentials logged.'); process.exitCode=1; } finally { await pool.end(); }
