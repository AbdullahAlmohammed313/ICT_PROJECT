import { ForbiddenException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { loadTransactionActor } from '../../modules/transactions/transaction-actor.js';
import type { StaffPrincipal } from './principal.js';
export type AdminTx = Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0];
export function requireAll(actor:StaffPrincipal,permission:string){
  if(!actor.permissions.some(p=>p.code===permission&&p.scope==='ALL'))throw new ForbiddenException();
}
export async function lockAdmin(tx:AdminTx,actor:StaffPrincipal,permission:string){
  requireAll(actor,permission);
  await tx.execute(sql`select pg_advisory_xact_lock(873202601)`);
  requireAll(await loadTransactionActor(tx,actor),permission);
}
