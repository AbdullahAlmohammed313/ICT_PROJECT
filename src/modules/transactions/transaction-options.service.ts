import { Injectable,ForbiddenException } from '@nestjs/common';
import { and,asc,count,countDistinct,eq,sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { departments,directorates,transactionTypes,roles,users,transactions } from '../../database/schema/index.js';
import { paginated } from '../../common/http/api-response.js';
import { transactionReadScope } from '../../common/auth/scope.js';
import { assignedRecipientPredicate } from './transaction-recipient.js';
import { loadTransactionActor } from './transaction-actor.js';
import { requireAll } from '../../common/auth/admin-transaction.js';
import type { AssigneeQueryDto } from './dto/assignee-query.dto.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import type { PageQueryDto } from '../../common/http/page-query.dto.js';
@Injectable()
export class TransactionOptionsService{
  constructor(private readonly database:DatabaseService){}
  async assignees(actor:StaffPrincipal,q:AssigneeQueryDto){
    return this.database.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'transaction.create');
      const [dept]=await tx.select({id:departments.id}).from(departments).innerJoin(directorates,eq(departments.directorateId,directorates.id)).where(and(eq(departments.id,q.departmentId),eq(departments.isActive,true),eq(directorates.isActive,true),sql`exists (select 1 from ${transactionTypes} where ${transactionTypes.initialDepartmentId}=${departments.id} and ${transactionTypes.isActive}=true)`)).limit(1);
      if(!dept)throw new ForbiddenException();
      const where=and(eq(users.departmentId,q.departmentId),eq(users.banned,false),eq(roles.isActive,true),assignedRecipientPredicate(),q.search?.trim()?sql`strpos(${users.name},${q.search.trim()})>0`:undefined);
      const [{total}]=await tx.select({total:count()}).from(users).innerJoin(roles,eq(users.role,roles.code)).where(where);
      const data=await tx.select({id:users.id,name:users.name,departmentId:users.departmentId}).from(users).innerJoin(roles,eq(users.role,roles.code)).where(where).orderBy(asc(users.name),asc(users.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async currentUsers(actor:StaffPrincipal,q:PageQueryDto){
    return this.database.db.transaction(async tx=>{
      const where=and(transactionReadScope(await loadTransactionActor(tx,actor)),q.search?.trim()?sql`strpos(${users.name},${q.search.trim()})>0`:undefined);
      const [{total}]=await tx.select({total:countDistinct(users.id)}).from(users).innerJoin(transactions,eq(transactions.currentUserId,users.id)).where(where);
      const data=await tx.selectDistinct({id:users.id,name:users.name}).from(users).innerJoin(transactions,eq(transactions.currentUserId,users.id)).where(where).orderBy(asc(users.name),asc(users.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async types(actor:StaffPrincipal,q:PageQueryDto){
    if(!actor.permissions.some(p=>p.code==='transaction.create'||p.code==='transaction.view'||p.code==='report.view'))throw new ForbiddenException();
    const where=q.search?.trim()?sql`strpos(${transactionTypes.name},${q.search.trim()})>0`:undefined;
    return this.database.db.transaction(async tx=>{
      const [{total}]=await tx.select({total:count()}).from(transactionTypes).where(where);
      const data=await tx.select({id:transactionTypes.id,name:transactionTypes.name,initialDepartmentId:transactionTypes.initialDepartmentId,targetDays:transactionTypes.targetDays,isActive:transactionTypes.isActive}).from(transactionTypes).where(where).orderBy(asc(transactionTypes.name),asc(transactionTypes.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async departments(actor:StaffPrincipal,q:PageQueryDto){
    if(!actor.permissions.some(p=>p.code==='transaction.create'||p.code==='transaction.view'||p.code==='report.view'))throw new ForbiddenException();
    const where=q.search?.trim()?sql`strpos(${departments.name},${q.search.trim()})>0`:undefined;
    return this.database.db.transaction(async tx=>{
      const [{total}]=await tx.select({total:count()}).from(departments).where(where);
      const data=await tx.select({id:departments.id,name:departments.name,isActive:sql<boolean>`${departments.isActive} and ${directorates.isActive}`.as('is_active')}).from(departments).innerJoin(directorates,eq(departments.directorateId,directorates.id)).where(where).orderBy(asc(departments.name),asc(departments.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
}
