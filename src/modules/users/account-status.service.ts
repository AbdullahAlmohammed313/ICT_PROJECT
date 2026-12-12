import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { users, roles, rolePermissions, sessions, assignments, departments, auditLogs } from '../../database/schema/index.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { ApiException } from '../../common/errors/api-exception.js';

@Injectable()
export class AccountStatusService {
  constructor(private readonly database: DatabaseService) {}
  async setDisabled(actor: StaffPrincipal, id: string, disabled: boolean, reason?: string) {
    if (!actor.permissions.some(p=>p.code==='user.manage' && p.scope==='ALL')) throw new ForbiddenException();
    if (disabled && actor.id===id) throw new ApiException('CANNOT_DISABLE_SELF');
    if (disabled && !reason?.trim()) throw new ApiException('REASON_REQUIRED');
    try {
      return await this.database.db.transaction(async tx=>{
        // All later P04 user/role permission mutations must share this lock.
        await tx.execute(sql`select pg_advisory_xact_lock(873202601)`);
        const [authorized]=await tx.select({id:users.id}).from(users).innerJoin(roles,eq(roles.code,users.role)).innerJoin(rolePermissions,eq(rolePermissions.roleCode,users.role)).where(and(eq(users.id,actor.id),eq(users.banned,false),eq(roles.isActive,true),eq(rolePermissions.permissionCode,'user.manage'),eq(rolePermissions.scope,'ALL'))).limit(1);
        if(!authorized) throw new ForbiddenException();
        const [target]=await tx.select({id:users.id,banned:users.banned}).from(users).where(eq(users.id,id)).for('update');
        if(!target) throw new NotFoundException();
        if(disabled && !target.banned){
          const [holder]=await tx.select({id:assignments.id}).from(assignments).where(and(eq(assignments.userId,id),sql`${assignments.endedAt} is null`)).limit(1);
          const [head]=await tx.select({id:departments.id}).from(departments).where(eq(departments.headUserId,id)).limit(1);
          if(holder||head) throw new ApiException('USER_HAS_RESPONSIBILITIES');
          const [other]=await tx.select({id:users.id}).from(users).innerJoin(roles,eq(roles.code,users.role)).innerJoin(rolePermissions,eq(rolePermissions.roleCode,users.role)).where(and(ne(users.id,id),eq(users.banned,false),eq(roles.isActive,true),eq(rolePermissions.permissionCode,'user.manage'),eq(rolePermissions.scope,'ALL'))).limit(1);
          if(!other) throw new ApiException('LAST_ADMIN');
        }
        const [result]=await tx.update(users).set({banned:disabled,banReason:disabled?reason!.trim():null,banExpires:null}).where(eq(users.id,id)).returning({id:users.id,name:users.name,username:users.username,roleCode:users.role,departmentId:users.departmentId,directorateId:users.directorateId,banned:users.banned});
        if(disabled) await tx.delete(sessions).where(eq(sessions.userId,id));
        await tx.insert(auditLogs).values({actorId:actor.id,action:disabled?'user.ban':'user.reactivate',entityType:'user',entityId:id,before:{banned:target.banned},after:{banned:disabled}});
        return result;
      });
    } catch(error) {
      const e=error as {code?:string;cause?:{code?:string}};
      if(['23001','23514'].includes(e?.cause?.code ?? e?.code ?? '')) throw new ApiException('USER_STATE_CONFLICT');
      throw error;
    }
  }
}
