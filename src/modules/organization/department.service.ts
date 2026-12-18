import { loadTransactionActor } from '../transactions/transaction-actor.js';
import { Injectable,NotFoundException } from '@nestjs/common';
import { asc,count,eq,and,sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { departments,auditLogs,directorates, users, transactionTypes, departmentVisits, transactions } from '../../database/schema/index.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { requireAll,lockAdmin,type AdminTx } from '../../common/auth/admin-transaction.js';
import { paginated } from '../../common/http/api-response.js';
import type { DepartmentQueryDto } from './dto/department-query.dto.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { eligibleRecipient } from '../transactions/transaction-recipient.js';
import { databaseConflict } from '../../common/errors/database-conflict.js';
import type { CreateDepartmentDto,UpdateDepartmentDto } from './dto/department.dto.js';
const selection={id:departments.id,name:departments.name,directorateId:departments.directorateId,headUserId:departments.headUserId,isSingleWindow:departments.isSingleWindow,isActive:departments.isActive};
type Row=Pick<typeof departments.$inferSelect, keyof typeof selection>;
@Injectable()
export class DepartmentService {
  constructor(private readonly database:DatabaseService){}
  async list(actor:StaffPrincipal,q:DepartmentQueryDto){
    const where=and(q.search?.trim()?sql`strpos(lower(${departments.name}),lower(${q.search.trim()}))>0`:undefined,q.directorateId?eq(departments.directorateId,q.directorateId):undefined);
    return this.database.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'org.manage');
      const [{total}]=await tx.select({total:count()}).from(departments).where(where);
      const data=await tx.select(selection).from(departments).where(where).orderBy(asc(departments.name),asc(departments.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async get(actor:StaffPrincipal,id:string){
    return this.database.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'org.manage');
    const [row]=await tx.select(selection).from(departments).where(eq(departments.id,id)).limit(1);
    if(!row)throw new NotFoundException();
    return row;
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  private async validate(tx:AdminTx, id:string, next:CreateDepartmentDto, old?:Row){
    const [parent]=await tx.select({active:directorates.isActive}).from(directorates).where(eq(directorates.id,next.directorateId)).limit(1);
    if(!parent||next.isActive&&!parent.active)throw new ApiException('INACTIVE_DESTINATION');
    if(next.headUserId){
      if(!old)throw new ApiException('INVALID_DEPARTMENT_HEAD');
      if(!await eligibleRecipient(tx,id,next.headUserId,true))throw new ApiException('INVALID_DEPARTMENT_HEAD');
    }else if(old?.headUserId){
      const [queue]=await tx.select({id:transactions.id}).from(transactions).where(and(eq(transactions.currentDepartmentId,id),eq(transactions.status,'TRANSFERRED'),sql`${transactions.currentUserId} is null`)).limit(1);
      if(queue)throw new ApiException('ACTIVE_DEPENDENCIES');
    }
    if(old && old.directorateId!==next.directorateId){
      const [history]=await tx.select({id:departmentVisits.id}).from(departmentVisits).where(eq(departmentVisits.departmentId,id)).limit(1);
      const [member]=await tx.select({id:users.id}).from(users).where(eq(users.departmentId,id)).limit(1);
      if(history||member)throw new ApiException('ACTIVE_DEPENDENCIES');
    }
    if(old && (!next.isActive || old.directorateId!==next.directorateId || old.isSingleWindow!==next.isSingleWindow)){
      const [member]=await tx.select({id:users.id}).from(users).where(and(eq(users.departmentId,id),eq(users.banned,false))).limit(1);
      const [type]=await tx.select({id:transactionTypes.id}).from(transactionTypes).where(and(eq(transactionTypes.initialDepartmentId,id),eq(transactionTypes.isActive,true))).limit(1);
      const [visit]=await tx.select({id:departmentVisits.id}).from(departmentVisits).where(and(eq(departmentVisits.departmentId,id),sql`${departmentVisits.leftAt} is null`)).limit(1);
      if(member||type||visit||old.headUserId||old.isSingleWindow)throw new ApiException('ACTIVE_DEPENDENCIES');
    }
  }
  async create(actor:StaffPrincipal,dto:CreateDepartmentDto){
    try{return await this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'org.manage');
      await this.validate(tx,'00000000-0000-0000-0000-000000000000',dto);
      const [row]=await tx.insert(departments).values(dto).returning(selection);
      await tx.insert(auditLogs).values({actorId:actor.id,action:'department.create',entityType:'department',entityId:row.id});
      return row;
    });}catch(error){databaseConflict(error)}
  }
  async update(actor:StaffPrincipal,id:string,dto:UpdateDepartmentDto){
    try{return await this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'org.manage');
      const [old]=await tx.select(selection).from(departments).where(eq(departments.id,id)).for('update');
      if(!old)throw new NotFoundException();
      if(!Object.keys(dto).some(k=>dto[k as keyof UpdateDepartmentDto]!==undefined))return old;
      const patch={...(dto.name!==undefined?{name:dto.name}:{}),...(dto.directorateId!==undefined?{directorateId:dto.directorateId}:{}),...(dto.headUserId!==undefined?{headUserId:dto.headUserId}:{}),...(dto.isSingleWindow!==undefined?{isSingleWindow:dto.isSingleWindow}:{}),...(dto.isActive!==undefined?{isActive:dto.isActive}:{})};
      await this.validate(tx,id,{...old,...patch},old);
      const [row]=await tx.update(departments).set({...patch,updatedAt:new Date()}).where(eq(departments.id,id)).returning(selection);
      await tx.insert(auditLogs).values({actorId:actor.id,action:'department.update',entityType:'department',entityId:id,before:old,after:row});
      return row;
    });}catch(error){databaseConflict(error)}
  }
}
