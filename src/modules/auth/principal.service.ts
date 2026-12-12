import { Injectable, UnauthorizedException } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { users, roles, rolePermissions, departments, directorates } from '../../database/schema/index.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';

@Injectable()
export class PrincipalService {
  constructor(private readonly database: DatabaseService) {}
  async load(id: string): Promise<StaffPrincipal> {
    // One consistent snapshot prevents mixing an old role/placement with new grants.
    return this.database.db.transaction(async db=>{
    const [u] = await db.select({
      id: users.id, name: users.name, username: users.username, roleCode: users.role,
      departmentId: users.departmentId, directorateId: users.directorateId,
      anchor: roles.anchor, active: roles.isActive, banned: users.banned,
    }).from(users).innerJoin(roles, eq(users.role, roles.code)).where(eq(users.id,id)).limit(1);
    if (!u || u.banned || !u.active) throw new UnauthorizedException();
    let directorateId = u.directorateId;
    if (u.anchor === 'DEPARTMENT') {
      if (!u.departmentId || u.directorateId) throw new UnauthorizedException();
      const [department] = await db.select({ directorateId: departments.directorateId }).from(departments)
        .innerJoin(directorates, eq(directorates.id, departments.directorateId))
        .where(and(eq(departments.id,u.departmentId), eq(departments.isActive,true), eq(directorates.isActive,true))).limit(1);
      if (!department) throw new UnauthorizedException();
      directorateId = department.directorateId;
    } else if (u.anchor === 'DIRECTORATE') {
      if (!directorateId || u.departmentId) throw new UnauthorizedException();
      const [d] = await db.select({id:directorates.id}).from(directorates).where(and(eq(directorates.id,directorateId),eq(directorates.isActive,true))).limit(1);
      if (!d) throw new UnauthorizedException();
    } else if (u.departmentId || u.directorateId) throw new UnauthorizedException();
    const permissions = await db.select({ code: rolePermissions.permissionCode, scope: rolePermissions.scope }).from(rolePermissions).where(eq(rolePermissions.roleCode,u.roleCode)).orderBy(asc(rolePermissions.permissionCode));
    return { id:u.id, name:u.name, username:u.username, roleCode:u.roleCode, departmentId:u.departmentId, directorateId, permissions };
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
}
