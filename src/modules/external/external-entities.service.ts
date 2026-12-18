import { loadTransactionActor } from '../transactions/transaction-actor.js';
import { Injectable,NotFoundException,ForbiddenException } from '@nestjs/common';
import { and,asc,count,eq,isNull,sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { externalEntities,externalTransfers,auditLogs } from '../../database/schema/index.js';
import { lockAdmin,requireAll } from '../../common/auth/admin-transaction.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import type { PageQueryDto } from '../../common/http/page-query.dto.js';
import { paginated } from '../../common/http/api-response.js';
import { databaseConflict } from '../../common/errors/database-conflict.js';
import { ApiException } from '../../common/errors/api-exception.js';
import type { ExternalEntityInputDto,ExternalEntityUpdateDto } from './dto/external.dto.js';
const selection={id:externalEntities.id,name:externalEntities.name,kind:externalEntities.kind,contactInfo:externalEntities.contactInfo,isActive:externalEntities.isActive};
@Injectable()
export class ExternalEntitiesService{
  constructor(private readonly database:DatabaseService){}
  async list(actor:StaffPrincipal,q:PageQueryDto){
    const where=q.search?.trim()?sql`strpos(lower(${externalEntities.name}),lower(${q.search.trim()}))>0`:undefined;
    return this.database.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'external_entity.manage');
      const [{total}]=await tx.select({total:count()}).from(externalEntities).where(where);
      const data=await tx.select(selection).from(externalEntities).where(where).orderBy(asc(externalEntities.name),asc(externalEntities.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async options(actor:StaffPrincipal,q:PageQueryDto){
    const where=and(eq(externalEntities.isActive,true),q.search?.trim()?sql`strpos(lower(${externalEntities.name}),lower(${q.search.trim()}))>0`:undefined);
    return this.database.db.transaction(async tx=>{
      const live=await loadTransactionActor(tx,actor);
      if(!live.permissions.some(g=>g.code==='transaction.send_external'))throw new ForbiddenException();
      const [{total}]=await tx.select({total:count()}).from(externalEntities).where(where);
      const data=await tx.select({id:externalEntities.id,name:externalEntities.name}).from(externalEntities).where(where).orderBy(asc(externalEntities.name),asc(externalEntities.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async get(actor:StaffPrincipal,id:string){
    return this.database.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'external_entity.manage');
    const [row]=await tx.select(selection).from(externalEntities).where(eq(externalEntities.id,id)).limit(1);
    if(!row)throw new NotFoundException();return row;
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async create(actor:StaffPrincipal,dto:ExternalEntityInputDto){
    try{return await this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'external_entity.manage');
      const [row]=await tx.insert(externalEntities).values(dto).returning(selection);
      await tx.insert(auditLogs).values({actorId:actor.id,action:'external-entity.create',entityType:'external-entity',entityId:row.id});return row;
    });}catch(e){databaseConflict(e)}
  }
  async update(actor:StaffPrincipal,id:string,dto:ExternalEntityUpdateDto){
    try{return await this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'external_entity.manage');
      const [old]=await tx.select(selection).from(externalEntities).where(eq(externalEntities.id,id)).for('update');
      if(!old)throw new NotFoundException();
      if(dto.isActive===false){
        const [open]=await tx.select({id:externalTransfers.id}).from(externalTransfers).where(and(eq(externalTransfers.externalEntityId,id),isNull(externalTransfers.returnedAt))).limit(1);
        if(open)throw new ApiException('ACTIVE_DEPENDENCIES');
      }
      const [row]=await tx.update(externalEntities).set({name:dto.name,kind:dto.kind,contactInfo:dto.contactInfo,isActive:dto.isActive,updatedAt:new Date()}).where(eq(externalEntities.id,id)).returning(selection);
      await tx.insert(auditLogs).values({actorId:actor.id,action:'external-entity.update',entityType:'external-entity',entityId:id,before:old,after:row});return row;
    });}catch(e){databaseConflict(e)}
  }
}
