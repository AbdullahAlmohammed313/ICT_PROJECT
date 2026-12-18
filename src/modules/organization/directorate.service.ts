import { loadTransactionActor } from '../transactions/transaction-actor.js';
import { Injectable,NotFoundException } from '@nestjs/common';
import { asc,count,eq,and,sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { directorates,auditLogs,departments, users } from '../../database/schema/index.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { requireAll,lockAdmin,type AdminTx } from '../../common/auth/admin-transaction.js';
import { paginated } from '../../common/http/api-response.js';
import type { PageQueryDto } from '../../common/http/page-query.dto.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { databaseConflict } from '../../common/errors/database-conflict.js';
import type { CreateDirectorateDto,UpdateDirectorateDto } from './dto/directorate.dto.js';
const selection={id:directorates.id,name:directorates.name,isActive:directorates.isActive};
type Row=Pick<typeof directorates.$inferSelect, keyof typeof selection>;
@Injectable()
export class DirectorateService {
  constructor(private readonly database:DatabaseService){}
  async list(actor:StaffPrincipal,q:PageQueryDto){
    const where=q.search?.trim()?sql`strpos(lower(${directorates.name}),lower(${q.search.trim()}))>0`:undefined;
    return this.database.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'org.manage');
      const [{total}]=await tx.select({total:count()}).from(directorates).where(where);
      const data=await tx.select(selection).from(directorates).where(where).orderBy(asc(directorates.name),asc(directorates.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async get(actor:StaffPrincipal,id:string){
    return this.database.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'org.manage');
    const [row]=await tx.select(selection).from(directorates).where(eq(directorates.id,id)).limit(1);
    if(!row)throw new NotFoundException();
    return row;
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  private async validate(tx:AdminTx, id:string, next:CreateDirectorateDto, _old?:Row){
    if(!next.isActive){
      const [department]=await tx.select({id:departments.id}).from(departments).where(and(eq(departments.directorateId,id),eq(departments.isActive,true))).limit(1);
      const [user]=await tx.select({id:users.id}).from(users).where(and(eq(users.directorateId,id),eq(users.banned,false))).limit(1);
      if(department||user)throw new ApiException('ACTIVE_DEPENDENCIES');
    }
  }
  async create(actor:StaffPrincipal,dto:CreateDirectorateDto){
    try{return await this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'org.manage');
      await this.validate(tx,'00000000-0000-0000-0000-000000000000',dto);
      const [row]=await tx.insert(directorates).values(dto).returning(selection);
      await tx.insert(auditLogs).values({actorId:actor.id,action:'directorate.create',entityType:'directorate',entityId:row.id});
      return row;
    });}catch(error){databaseConflict(error)}
  }
  async update(actor:StaffPrincipal,id:string,dto:UpdateDirectorateDto){
    try{return await this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'org.manage');
      const [old]=await tx.select(selection).from(directorates).where(eq(directorates.id,id)).for('update');
      if(!old)throw new NotFoundException();
      if(!Object.keys(dto).some(k=>dto[k as keyof UpdateDirectorateDto]!==undefined))return old;
      const patch={...(dto.name!==undefined?{name:dto.name}:{}),...(dto.isActive!==undefined?{isActive:dto.isActive}:{})};
      await this.validate(tx,id,{...old,...patch},old);
      const [row]=await tx.update(directorates).set({...patch,updatedAt:new Date()}).where(eq(directorates.id,id)).returning(selection);
      await tx.insert(auditLogs).values({actorId:actor.id,action:'directorate.update',entityType:'directorate',entityId:id,before:old,after:row});
      return row;
    });}catch(error){databaseConflict(error)}
  }
}
