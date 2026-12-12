import { loadTransactionActor } from '../transactions/transaction-actor.js';
import { Injectable,NotFoundException } from '@nestjs/common';
import { and,count,desc,eq,or,sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { citizens,departments,transactionTypes,transactions,users } from '../../database/schema/index.js';
import { requireAll } from '../../common/auth/admin-transaction.js';
import { transactionReadScope } from '../../common/auth/scope.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import type { PageQueryDto } from '../../common/http/page-query.dto.js';
import { paginated } from '../../common/http/api-response.js';
@Injectable()
export class CitizenHistoryService{
  constructor(private readonly database:DatabaseService){}
  async list(actor:StaffPrincipal,id:string,q:PageQueryDto){
    return this.database.db.transaction(async tx=>{
      actor=await loadTransactionActor(tx,actor);requireAll(actor,'citizen.manage');
    const search=q.search?.trim(),where=and(eq(transactions.citizenId,id),transactionReadScope(actor),search?or(sql`strpos(${transactions.trackingNo},${search})>0`,sql`strpos(${transactions.subject},${search})>0`):undefined);
      const [citizen]=await tx.select({id:citizens.id}).from(citizens).where(eq(citizens.id,id)).limit(1);
      if(!citizen)throw new NotFoundException();
      const [{total}]=await tx.select({total:count()}).from(transactions).where(where);
      const data=await tx.select({id:transactions.id,trackingNo:transactions.trackingNo,citizen:{id:citizens.id,fullName:citizens.fullName},type:{id:transactionTypes.id,name:transactionTypes.name},subject:transactions.subject,status:transactions.status,currentDepartment:{id:departments.id,name:departments.name},currentUser:{id:users.id,name:users.name},createdAt:transactions.createdAt,closedAt:transactions.closedAt,targetDays:transactions.targetDays,lastEventAt:transactions.lastEventAt}).from(transactions).innerJoin(citizens,eq(transactions.citizenId,citizens.id)).innerJoin(transactionTypes,eq(transactions.typeId,transactionTypes.id)).leftJoin(departments,eq(transactions.currentDepartmentId,departments.id)).leftJoin(users,eq(transactions.currentUserId,users.id)).where(where).orderBy(desc(transactions.createdAt),desc(transactions.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
}
