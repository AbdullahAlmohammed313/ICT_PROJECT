import { ForbiddenException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { roles,rolePermissions,users } from '../../database/schema/index.js';
import type { StaffPrincipal } from './principal.js';
export type AdminTx = Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0];
export function requireAll(actor:StaffPrincipal,permission:string){
  if(!actor.permissions.some(p=>p.code===permission&&p.scope==='ALL'))throw new ForbiddenException();
}
export async function lockAdmin(tx:AdminTx,actor:StaffPrincipal,permission:string){
  requireAll(actor,permission);
  await tx.execute(sql`select pg_advisory_xact_lock(873202601)`);
  const [row]=await tx.select({id:users.id}).from(users).innerJoin(roles,eq(users.role,roles.code)).innerJoin(rolePermissions,eq(roles.code,rolePermissions.roleCode)).where(and(eq(users.id,actor.id),eq(users.banned,false),eq(roles.isActive,true),eq(rolePermissions.permissionCode,permission),eq(rolePermissions.scope,'ALL'))).limit(1);
  if(!row)throw new ForbiddenException();
}
