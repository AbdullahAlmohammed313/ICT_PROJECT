import { createStaffNotification } from '../notifications/notification-writer.js';
import { loadTransactionActor } from '../transactions/transaction-actor.js';
import { ForbiddenException,Injectable,NotFoundException } from '@nestjs/common';
import { and,asc,count,eq,inArray,or,sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { assignments,auditLogs,departments,permissions,rolePermissions,roles,sessions,users } from '../../database/schema/index.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { lockAdmin,requireAll,type AdminTx } from '../../common/auth/admin-transaction.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { databaseConflict } from '../../common/errors/database-conflict.js';
import { paginated } from '../../common/http/api-response.js';
import type { PageQueryDto } from '../../common/http/page-query.dto.js';
import type { CreateRoleDto,UpdateRoleDto,GrantDto } from './dto/role.dto.js';
const selection={code:roles.code,nameAr:roles.nameAr,description:roles.description,anchor:roles.anchor,isActive:roles.isActive,isSystem:roles.isSystem};
type Row=Pick<typeof roles.$inferSelect,keyof typeof selection>;
@Injectable()
export class RbacService{
  constructor(private readonly database:DatabaseService){}
  private async grants(tx:AdminTx,rows:Row[]){
    const values=rows.length?await tx.select({roleCode:rolePermissions.roleCode,code:rolePermissions.permissionCode,scope:rolePermissions.scope}).from(rolePermissions).where(inArray(rolePermissions.roleCode,rows.map(r=>r.code))).orderBy(asc(rolePermissions.permissionCode)):[];
    return rows.map(r=>({...r,permissions:values.filter(g=>g.roleCode===r.code).map(({code,scope})=>({code,scope}))}));
  }
  async list(actor:StaffPrincipal,q:PageQueryDto){
    // Catalog of roles is needed by authorized employee administrators.
    const search=q.search?.trim(),where=search?or(sql`strpos(lower(${roles.code}),lower(${search}))>0`,sql`strpos(${roles.nameAr},${search})>0`):undefined;
    return this.database.db.transaction(async tx=>{
      const live=await loadTransactionActor(tx,actor);
      if(!live.permissions.some(p=>['role.manage','user.manage'].includes(p.code)&&p.scope==='ALL'))throw new ForbiddenException();
      const [{total}]=await tx.select({total:count()}).from(roles).where(where);
      const rows=await tx.select(selection).from(roles).where(where).orderBy(asc(roles.nameAr),asc(roles.code)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(await this.grants(tx,rows),q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async get(actor:StaffPrincipal,code:string){
    return this.database.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'role.manage');
      const [row]=await tx.select(selection).from(roles).where(eq(roles.code,code)).limit(1);
      if(!row)throw new NotFoundException();
      return (await this.grants(tx,[row]))[0];
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async permissionList(actor:StaffPrincipal,q:PageQueryDto){
    const search=q.search?.trim(),where=search?or(sql`strpos(lower(${permissions.code}),lower(${search}))>0`,sql`strpos(${permissions.nameAr},${search})>0`):undefined;
    return this.database.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'role.manage');
      const [{total}]=await tx.select({total:count()}).from(permissions).where(where);
      const data=await tx.select({code:permissions.code,nameAr:permissions.nameAr,category:permissions.category,description:permissions.description}).from(permissions).where(where).orderBy(asc(permissions.category),asc(permissions.code)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  private async validate(tx:AdminTx,actor:StaffPrincipal,anchor:Row['anchor'],grants:GrantDto[]){
    // Preserve the seeded ADMIN role as a non-editable recovery authority.
    const [manager]=await tx.select({role:users.role}).from(users).where(eq(users.id,actor.id)).limit(1);
    if(manager?.role!=='ADMIN')throw new ForbiddenException();
    const codes=grants.map(g=>g.code);
    if(new Set(codes).size!==codes.length)throw new ApiException('INVALID_GRANTS');
    const known=codes.length?await tx.select({code:permissions.code}).from(permissions).where(inArray(permissions.code,codes)):[];
    if(known.length!==codes.length)throw new ApiException('INVALID_GRANTS');
    const live=await tx.select({code:rolePermissions.permissionCode,scope:rolePermissions.scope}).from(users).innerJoin(rolePermissions,eq(users.role,rolePermissions.roleCode)).where(eq(users.id,actor.id));
    for(const g of grants){
      if(!live.some(p=>p.code===g.code&&(p.scope==='ALL'||p.scope===g.scope)))throw new ForbiddenException();
      if((anchor==='NONE'&&['DEPARTMENT','DIRECTORATE'].includes(g.scope))||(anchor==='DIRECTORATE'&&g.scope==='DEPARTMENT'))throw new ApiException('INVALID_GRANTS');
      if(['user.manage','role.manage','org.manage','type.manage','citizen.manage','citizen.view_full','settings.manage','audit.view','external_entity.manage','transaction.create','access_token.issue','daily_limit.override'].includes(g.code)&&g.scope!=='ALL')throw new ApiException('INVALID_GRANTS');
    }
  }
  async create(actor:StaffPrincipal,dto:CreateRoleDto){
    try{return await this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'role.manage');await this.validate(tx,actor,dto.anchor,dto.permissions);
      const [row]=await tx.insert(roles).values({code:dto.code,nameAr:dto.nameAr,description:dto.description,anchor:dto.anchor,isActive:dto.isActive}).returning(selection);
      if(dto.permissions.length)await tx.insert(rolePermissions).values(dto.permissions.map(g=>({roleCode:row.code,permissionCode:g.code,scope:g.scope})));
      await tx.insert(auditLogs).values({actorId:actor.id,action:'role.create',entityType:'role',entityId:row.code,after:{...row,permissions:dto.permissions}});
      return (await this.grants(tx,[row]))[0];
    });}catch(e){databaseConflict(e)}
  }
  async update(actor:StaffPrincipal,code:string,dto:UpdateRoleDto){
    try{return await this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'role.manage');
      const [old]=await tx.select(selection).from(roles).where(eq(roles.code,code)).for('update');
      if(!old)throw new NotFoundException();
      if(code==='ADMIN')throw new ApiException('PROTECTED_ROLE');
      const before=(await this.grants(tx,[old]))[0];
      const next={...old,...Object.fromEntries(Object.entries(dto).filter(([,v])=>v!==undefined))} as Row;
      if(old.isSystem&&(next.anchor!==old.anchor||next.nameAr!==old.nameAr||!next.isActive))throw new ApiException('PROTECTED_ROLE');
      const grants=dto.permissions??before.permissions;
      await this.validate(tx,actor,next.anchor,grants);
      const changed=JSON.stringify([...grants].sort((a,b)=>a.code.localeCompare(b.code)))!==JSON.stringify([...before.permissions].sort((a,b)=>a.code.localeCompare(b.code)));
      const members=await tx.select({id:users.id,banned:users.banned}).from(users).where(eq(users.role,code));
      if((!next.isActive&&members.some(u=>!u.banned))||(next.anchor!==old.anchor&&members.length))throw new ApiException('ACTIVE_DEPENDENCIES');
      if(changed&&members.length){
        const ids=members.map(u=>u.id);
        const [holder]=await tx.select({id:assignments.id}).from(assignments).where(and(inArray(assignments.userId,ids),sql`${assignments.endedAt} is null`)).limit(1);
        const [head]=await tx.select({id:departments.id}).from(departments).where(inArray(departments.headUserId,ids)).limit(1);
        if(holder||head)throw new ApiException('USER_HAS_RESPONSIBILITIES');
      }
      const [row]=await tx.update(roles).set({nameAr:next.nameAr,description:next.description,anchor:next.anchor,isActive:next.isActive,updatedAt:new Date()}).where(eq(roles.code,code)).returning(selection);
      if(changed){
        await tx.delete(rolePermissions).where(eq(rolePermissions.roleCode,code));
        if(grants.length)await tx.insert(rolePermissions).values(grants.map(g=>({roleCode:code,permissionCode:g.code,scope:g.scope})));
      }
      if(members.length&&(changed||next.isActive!==old.isActive||next.anchor!==old.anchor))await tx.delete(sessions).where(inArray(sessions.userId,members.map(u=>u.id)));
      if(changed)for(const member of members)if(!member.banned&&member.id!==actor.id)await createStaffNotification(tx,member.id,'admin.permissions_changed');
      const result=(await this.grants(tx,[row]))[0];
      // Protect the final active authorized administrator even if a custom role held the last grant.
      const [remaining]=await tx.select({id:users.id}).from(users).innerJoin(roles,eq(users.role,roles.code)).innerJoin(rolePermissions,eq(users.role,rolePermissions.roleCode)).where(and(eq(users.banned,false),eq(users.role,'ADMIN'),eq(roles.isActive,true),eq(rolePermissions.permissionCode,'user.manage'),eq(rolePermissions.scope,'ALL'))).limit(1);
      if(!remaining)throw new ApiException('LAST_ADMIN');
      await tx.insert(auditLogs).values({actorId:actor.id,action:'role.update',entityType:'role',entityId:code,before,after:result});
      return result;
    });}catch(e){databaseConflict(e)}
  }
}