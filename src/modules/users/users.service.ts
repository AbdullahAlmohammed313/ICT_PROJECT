import { createStaffNotification } from '../notifications/notification-writer.js';
import { loadTransactionActor } from '../transactions/transaction-actor.js';
import { ForbiddenException,Injectable,NotFoundException } from '@nestjs/common';
import { and,asc,count,eq,or,sql } from 'drizzle-orm';
import { hashPassword } from 'better-auth/crypto';
import { DatabaseService } from '../../database/database.service.js';
import { accounts,assignments,auditLogs,departments,directorates,rolePermissions,roles,sessions,users } from '../../database/schema/index.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { requireAll,lockAdmin,type AdminTx } from '../../common/auth/admin-transaction.js';
import { databaseConflict } from '../../common/errors/database-conflict.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { paginated } from '../../common/http/api-response.js';
import type { UserQueryDto } from './dto/user-query.dto.js';
import type { CreateUserDto,UpdateUserDto } from './dto/user.dto.js';
const selection={id:users.id,name:users.name,username:users.username,roleCode:users.role,departmentId:users.departmentId,directorateId:users.directorateId,banned:users.banned};
type Placement={roleCode:string;departmentId:string|null;directorateId:string|null};
@Injectable()
export class UsersService {
  constructor(private readonly database:DatabaseService){}
  async list(actor:StaffPrincipal,q:UserQueryDto){
    const search=q.search?.trim();
    const where=and(search?or(sql`strpos(lower(${users.name}),lower(${search}))>0`,sql`strpos(lower(${users.username}),lower(${search}))>0`):undefined,q.departmentId?eq(users.departmentId,q.departmentId):undefined,q.directorateId?or(eq(users.directorateId,q.directorateId),sql`exists (select 1 from ${departments} where ${departments.id}=${users.departmentId} and ${departments.directorateId}=${q.directorateId})`):undefined);
    return this.database.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'user.manage');
      const [{total}]=await tx.select({total:count()}).from(users).where(where);
      const data=await tx.select(selection).from(users).where(where).orderBy(asc(users.name),asc(users.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async get(actor:StaffPrincipal,id:string){
    return this.database.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'user.manage');
    const [row]=await tx.select(selection).from(users).where(eq(users.id,id)).limit(1);
    if(!row)throw new NotFoundException();
    return row;
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  private async authorizeRole(tx:AdminTx,actor:StaffPrincipal,code:string){
    if(code==='ADMIN'&&(await loadTransactionActor(tx,actor)).roleCode!=='ADMIN')throw new ForbiddenException();
    // Do not allow delegated user managers to assign or reset a more privileged account.
    const grants=await tx.select({code:rolePermissions.permissionCode,scope:rolePermissions.scope}).from(rolePermissions).where(eq(rolePermissions.roleCode,code));
    const current=await tx.select({code:rolePermissions.permissionCode,scope:rolePermissions.scope}).from(users).innerJoin(rolePermissions,eq(users.role,rolePermissions.roleCode)).where(eq(users.id,actor.id));
    if(grants.some(g=>!current.some(p=>p.code===g.code&&(p.scope==='ALL'||p.scope===g.scope))))throw new ForbiddenException();
  }
  private async placement(tx:AdminTx,actor:StaffPrincipal,p:Placement){
    const [role]=await tx.select({anchor:roles.anchor,active:roles.isActive}).from(roles).where(eq(roles.code,p.roleCode)).limit(1);
    if(!role?.active)throw new ApiException('INACTIVE_DESTINATION');
    await this.authorizeRole(tx,actor,p.roleCode);
    if(role.anchor==='DEPARTMENT'){
      if(!p.departmentId||p.directorateId)throw new ApiException('INVALID_PLACEMENT');
      const [d]=await tx.select({active:departments.isActive,parent:directorates.isActive,window:departments.isSingleWindow}).from(departments).innerJoin(directorates,eq(departments.directorateId,directorates.id)).where(eq(departments.id,p.departmentId)).limit(1);
      if(!d?.active||!d.parent||(p.roleCode==='WINDOW_CLERK'&&!d.window))throw new ApiException('INVALID_PLACEMENT');
    }else if(role.anchor==='DIRECTORATE'){
      if(!p.directorateId||p.departmentId)throw new ApiException('INVALID_PLACEMENT');
      const [d]=await tx.select({active:directorates.isActive}).from(directorates).where(eq(directorates.id,p.directorateId)).limit(1);
      if(!d?.active)throw new ApiException('INVALID_PLACEMENT');
    }else if(p.departmentId||p.directorateId)throw new ApiException('INVALID_PLACEMENT');
  }
  async create(actor:StaffPrincipal,dto:CreateUserDto){
    requireAll(actor,'user.manage');
    const password=await hashPassword(dto.password);
    try{return await this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'user.manage');await this.placement(tx,actor,dto);
      const [row]=await tx.insert(users).values({name:dto.name,username:dto.username,displayUsername:dto.username,email:dto.username+'@masar.local',role:dto.roleCode,departmentId:dto.departmentId,directorateId:dto.directorateId}).returning(selection);
      await tx.insert(accounts).values({userId:row.id,accountId:row.id,providerId:'credential',password,updatedAt:new Date()});
      await tx.insert(auditLogs).values({actorId:actor.id,action:'user.create',entityType:'user',entityId:row.id,after:{roleCode:row.roleCode}});
      return row;
    });}catch(e){databaseConflict(e)}
  }
  async update(actor:StaffPrincipal,id:string,dto:UpdateUserDto){
    try{return await this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'user.manage');
      const [old]=await tx.select(selection).from(users).where(eq(users.id,id)).for('update');
      if(!old)throw new NotFoundException();
      await this.authorizeRole(tx,actor,old.roleCode);
      const next={...old,...Object.fromEntries(Object.entries(dto).filter(([,v])=>v!==undefined))} as typeof old;
      const changed=old.roleCode!==next.roleCode||old.departmentId!==next.departmentId||old.directorateId!==next.directorateId;
      if(changed){
        if(id===actor.id)throw new ForbiddenException();
        const [holder]=await tx.select({id:assignments.id}).from(assignments).where(and(eq(assignments.userId,id),sql`${assignments.endedAt} is null`)).limit(1);
        const [head]=await tx.select({id:departments.id}).from(departments).where(eq(departments.headUserId,id)).limit(1);
        if(holder||head)throw new ApiException('USER_HAS_RESPONSIBILITIES');
        await this.placement(tx,actor,next);
      }
      const [row]=await tx.update(users).set({name:next.name,role:next.roleCode,departmentId:next.departmentId,directorateId:next.directorateId,updatedAt:new Date()}).where(eq(users.id,id)).returning(selection);
      if(changed){
        const [remaining]=await tx.select({id:users.id}).from(users).innerJoin(roles,eq(users.role,roles.code)).innerJoin(rolePermissions,eq(users.role,rolePermissions.roleCode)).where(and(eq(users.banned,false),eq(users.role,'ADMIN'),eq(roles.isActive,true),eq(rolePermissions.permissionCode,'user.manage'),eq(rolePermissions.scope,'ALL'))).limit(1);
        if(!remaining)throw new ApiException('LAST_ADMIN');
        await tx.delete(sessions).where(eq(sessions.userId,id));
        await createStaffNotification(tx,id,'admin.placement_changed');
      }
      await tx.insert(auditLogs).values({actorId:actor.id,action:'user.update',entityType:'user',entityId:id,after:{roleCode:row.roleCode,departmentId:row.departmentId,directorateId:row.directorateId}});
      return row;
    });}catch(e){databaseConflict(e)}
  }
  async resetPassword(actor:StaffPrincipal,id:string,password:string){
    requireAll(actor,'user.manage');
    if(actor.id===id)throw new ForbiddenException(); // Self-service change with current password is P07.
    const hash=await hashPassword(password);
    return this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'user.manage');
      const [user]=await tx.select(selection).from(users).where(eq(users.id,id)).for('update');
      if(!user)throw new NotFoundException();
      await this.authorizeRole(tx,actor,user.roleCode);
      const credential=await tx.update(accounts).set({password:hash,updatedAt:new Date()}).where(and(eq(accounts.userId,id),eq(accounts.providerId,'credential'))).returning({id:accounts.id});
      if(credential.length!==1)throw new ApiException('RELATED_RECORD_CONFLICT');
      await tx.delete(sessions).where(eq(sessions.userId,id));
      await createStaffNotification(tx,id,'security.password_reset');
      await tx.insert(auditLogs).values({actorId:actor.id,action:'user.password_reset',entityType:'user',entityId:id});
      return user;
    });
  }
}