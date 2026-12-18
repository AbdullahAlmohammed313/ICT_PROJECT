import { ForbiddenException } from '@nestjs/common';
import { and,eq } from 'drizzle-orm';
import { departments,directorates,roles,rolePermissions,users } from '../../database/schema/index.js';
import type { AdminTx } from '../../common/auth/admin-transaction.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
/** Refresh permissions and organization placement within the command lock. */
export async function loadTransactionActor(tx:AdminTx,actor:StaffPrincipal):Promise<StaffPrincipal>{
  const [u]=await tx.select({id:users.id,name:users.name,username:users.username,roleCode:users.role,departmentId:users.departmentId,directorateId:users.directorateId,anchor:roles.anchor}).from(users).innerJoin(roles,eq(users.role,roles.code)).where(and(eq(users.id,actor.id),eq(users.banned,false),eq(roles.isActive,true))).limit(1);
  if(!u)throw new ForbiddenException();
  let directorateId=u.directorateId;
  if(u.anchor==='DEPARTMENT'){
    if(!u.departmentId||u.directorateId)throw new ForbiddenException();
    const [d]=await tx.select({directorateId:departments.directorateId}).from(departments).innerJoin(directorates,eq(departments.directorateId,directorates.id)).where(and(eq(departments.id,u.departmentId),eq(departments.isActive,true),eq(directorates.isActive,true))).limit(1);
    if(!d)throw new ForbiddenException();directorateId=d.directorateId;
  }else if(u.anchor==='DIRECTORATE'){
    if(!directorateId||u.departmentId)throw new ForbiddenException();
    const [d]=await tx.select({id:directorates.id}).from(directorates).where(and(eq(directorates.id,directorateId),eq(directorates.isActive,true))).limit(1);
    if(!d)throw new ForbiddenException();
  }else if(u.departmentId||u.directorateId)throw new ForbiddenException();
  const permissions=await tx.select({code:rolePermissions.permissionCode,scope:rolePermissions.scope}).from(rolePermissions).where(eq(rolePermissions.roleCode,u.roleCode));
  return {id:u.id,name:u.name,username:u.username,roleCode:u.roleCode,departmentId:u.departmentId,directorateId,permissions};
}
