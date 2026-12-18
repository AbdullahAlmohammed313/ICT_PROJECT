import { and,eq,isNull,sql } from 'drizzle-orm';
import { users,roles,rolePermissions } from '../../database/schema/index.js';
import type { AdminTx } from '../../common/auth/admin-transaction.js';
/** A routed holder must be able to read and receive the transaction. An unassigned
 * department queue additionally requires non-OWN read scope and either receive
 * or a non-OWN assignment grant. The department/role active checks are explicit. */
export const assignedRecipientPredicate=()=>and(eq(roles.anchor,'DEPARTMENT'),isNull(users.directorateId),
  sql`exists(select 1 from ${rolePermissions} where ${rolePermissions.roleCode}=${users.role} and ${rolePermissions.permissionCode}='transaction.view')`,
  sql`exists(select 1 from ${rolePermissions} where ${rolePermissions.roleCode}=${users.role} and ${rolePermissions.permissionCode}='transaction.receive')`);
export async function eligibleRecipient(tx:AdminTx,departmentId:string,userId:string,queue:boolean){
  const [u]=await tx.select({role:users.role}).from(users).innerJoin(roles,eq(users.role,roles.code)).where(and(eq(users.id,userId),eq(users.departmentId,departmentId),isNull(users.directorateId),eq(users.banned,false),eq(roles.isActive,true),eq(roles.anchor,'DEPARTMENT'))).limit(1);
  if(!u)return false;
  const grants=await tx.select({code:rolePermissions.permissionCode,scope:rolePermissions.scope}).from(rolePermissions).where(eq(rolePermissions.roleCode,u.role));
  return grants.some(g=>g.code==='transaction.view'&&(!queue||g.scope!=='OWN'))&&grants.some(g=>g.code==='transaction.receive'||(queue&&g.code==='transaction.assign'&&g.scope!=='OWN'));
}
