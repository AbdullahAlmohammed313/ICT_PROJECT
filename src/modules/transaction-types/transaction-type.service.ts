import { loadTransactionActor } from '../transactions/transaction-actor.js';
import { Injectable,NotFoundException } from '@nestjs/common';
import { asc,count,eq,sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { transactionTypes,auditLogs,departments, directorates } from '../../database/schema/index.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { requireAll,lockAdmin,type AdminTx } from '../../common/auth/admin-transaction.js';
import { paginated } from '../../common/http/api-response.js';
import type { PageQueryDto } from '../../common/http/page-query.dto.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { databaseConflict } from '../../common/errors/database-conflict.js';
import type { CreateTransactionTypeDto,UpdateTransactionTypeDto } from './dto/transaction-type.dto.js';
const selection={id:transactionTypes.id,name:transactionTypes.name,description:transactionTypes.description,targetDays:transactionTypes.targetDays,initialDepartmentId:transactionTypes.initialDepartmentId,isActive:transactionTypes.isActive};
type Row=Pick<typeof transactionTypes.$inferSelect, keyof typeof selection>;
@Injectable()
export class TransactionTypeService {
  constructor(private readonly database:DatabaseService){}
  async list(actor:StaffPrincipal,q:PageQueryDto){
    const where=q.search?.trim()?sql`strpos(lower(${transactionTypes.name}),lower(${q.search.trim()}))>0`:undefined;
    return this.database.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'type.manage');
      const [{total}]=await tx.select({total:count()}).from(transactionTypes).where(where);
      const data=await tx.select(selection).from(transactionTypes).where(where).orderBy(asc(transactionTypes.name),asc(transactionTypes.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async get(actor:StaffPrincipal,id:string){
    return this.database.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'type.manage');
    const [row]=await tx.select(selection).from(transactionTypes).where(eq(transactionTypes.id,id)).limit(1);
    if(!row)throw new NotFoundException();
    return row;
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  private async validate(tx:AdminTx, _id:string, next:CreateTransactionTypeDto, _old?:Row){
    const [destination]=await tx.select({id:departments.id,active:departments.isActive,parentActive:directorates.isActive}).from(departments).innerJoin(directorates,eq(departments.directorateId,directorates.id)).where(eq(departments.id,next.initialDepartmentId)).limit(1);
    if(!destination||next.isActive&&(!destination.active||!destination.parentActive))throw new ApiException('INACTIVE_DESTINATION');
  }
  async create(actor:StaffPrincipal,dto:CreateTransactionTypeDto){
    try{return await this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'type.manage');
      await this.validate(tx,'00000000-0000-0000-0000-000000000000',dto);
      const [row]=await tx.insert(transactionTypes).values(dto).returning(selection);
      await tx.insert(auditLogs).values({actorId:actor.id,action:'transaction-type.create',entityType:'transaction-type',entityId:row.id});
      return row;
    });}catch(error){databaseConflict(error)}
  }
  async update(actor:StaffPrincipal,id:string,dto:UpdateTransactionTypeDto){
    try{return await this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'type.manage');
      const [old]=await tx.select(selection).from(transactionTypes).where(eq(transactionTypes.id,id)).for('update');
      if(!old)throw new NotFoundException();
      if(!Object.keys(dto).some(k=>dto[k as keyof UpdateTransactionTypeDto]!==undefined))return old;
      const patch={...(dto.name!==undefined?{name:dto.name}:{}),...(dto.description!==undefined?{description:dto.description}:{}),...(dto.targetDays!==undefined?{targetDays:dto.targetDays}:{}),...(dto.initialDepartmentId!==undefined?{initialDepartmentId:dto.initialDepartmentId}:{}),...(dto.isActive!==undefined?{isActive:dto.isActive}:{})};
      await this.validate(tx,id,{...old,...patch},old);
      const [row]=await tx.update(transactionTypes).set({...patch,updatedAt:new Date()}).where(eq(transactionTypes.id,id)).returning(selection);
      await tx.insert(auditLogs).values({actorId:actor.id,action:'transaction-type.update',entityType:'transaction-type',entityId:id,before:old,after:row});
      return row;
    });}catch(error){databaseConflict(error)}
  }
}
