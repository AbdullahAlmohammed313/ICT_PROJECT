import { Injectable,NotFoundException } from '@nestjs/common';
import { and,asc,count,desc,eq,inArray,sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { rawTimestamp } from '../../database/raw-timestamp.js';
import { alias } from 'drizzle-orm/pg-core';
import { assignments,departments,departmentVisits,statusIntervals,transactionEvents,transactions,users } from '../../database/schema/index.js';
import { loadTransactionActor } from './transaction-actor.js';
import { computeDurations } from '../../database/projections/projection.js';
import type { AdminTx } from '../../common/auth/admin-transaction.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { transactionReadScope } from '../../common/auth/scope.js';
import { paginated } from '../../common/http/api-response.js';
import type { EventQueryDto } from './dto/event-query.dto.js';
import type { PageQueryDto } from '../../common/http/page-query.dto.js';
const actorUser=alias(users,'event_actor'),fromDept=alias(departments,'event_from_department'),toDept=alias(departments,'event_to_department'),fromUser=alias(users,'event_from_user'),toUser=alias(users,'event_to_user');
const seconds=(from:Date,to:Date)=>Math.max(0,Math.floor((to.getTime()-from.getTime())/1000));
@Injectable()
export class TransactionHistoryService{
  constructor(private readonly database:DatabaseService){}
  private async visible(tx:AdminTx,actor:StaffPrincipal,id:string){
    const [row]=await tx.select().from(transactions).where(and(eq(transactions.id,id),transactionReadScope(await loadTransactionActor(tx,actor)))).limit(1);
    if(!row)throw new NotFoundException();return row;
  }
  async events(actor:StaffPrincipal,id:string,q:EventQueryDto){
    return this.database.db.transaction(async tx=>{
      await this.visible(tx,actor,id);
      const where=and(eq(transactionEvents.transactionId,id),q.eventType?eq(transactionEvents.type,q.eventType):undefined,q.search?.trim()?sql`(strpos(coalesce(${transactionEvents.note},''),${q.search.trim()})>0 or strpos(lower(${transactionEvents.type}::text),lower(${q.search.trim()}))>0)`:undefined);
      const [{total}]=await tx.select({total:count()}).from(transactionEvents).where(where);
      const rows=await tx.select({id:sql<string>`${transactionEvents.id}::text`,type:transactionEvents.type,fromStatus:transactionEvents.fromStatus,toStatus:transactionEvents.toStatus,occurredAt:transactionEvents.occurredAt,note:transactionEvents.note,fromDepartmentId:transactionEvents.fromDepartmentId,toDepartmentId:transactionEvents.toDepartmentId,actorType:transactionEvents.actorType,actorName:actorUser.name,fromDepartmentName:fromDept.name,toDepartmentName:toDept.name,fromUserName:fromUser.name,toUserName:toUser.name}).from(transactionEvents).leftJoin(actorUser,eq(actorUser.id,transactionEvents.actorUserId)).leftJoin(fromDept,eq(fromDept.id,transactionEvents.fromDepartmentId)).leftJoin(toDept,eq(toDept.id,transactionEvents.toDepartmentId)).leftJoin(fromUser,eq(fromUser.id,transactionEvents.fromUserId)).leftJoin(toUser,eq(toUser.id,transactionEvents.toUserId)).where(where).orderBy(desc(transactionEvents.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(rows,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async assignmentList(actor:StaffPrincipal,id:string,q:PageQueryDto){
    return this.database.db.transaction(async tx=>{
      await this.visible(tx,actor,id);
      const where=and(eq(assignments.transactionId,id),q.search?.trim()?sql`strpos(${users.name},${q.search.trim()})>0`:undefined);
      const [{total}]=await tx.select({total:count()}).from(assignments).innerJoin(users,eq(users.id,assignments.userId)).where(where);
      const rows=await tx.select({id:sql<string>`${assignments.id}::text`,userId:assignments.userId,userName:users.name,departmentName:departments.name,assignedAt:assignments.assignedAt,receivedAt:assignments.receivedAt,endedAt:assignments.endedAt}).from(assignments).innerJoin(users,eq(users.id,assignments.userId)).innerJoin(departmentVisits,eq(departmentVisits.id,assignments.visitId)).innerJoin(departments,eq(departments.id,departmentVisits.departmentId)).where(where).orderBy(desc(assignments.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      const {rows:[{asOf:rawAsOf}]}=await tx.execute<{asOf:string}>(sql`select clock_timestamp() as "asOf"`);
      const asOf=rawTimestamp(rawAsOf);
      return paginated(rows.map(r=>({...r,receiptWaitSeconds:seconds(r.assignedAt,r.receivedAt??r.endedAt??asOf),responsibilitySeconds:r.receivedAt?seconds(r.receivedAt,r.endedAt??asOf):0})),q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async time(actor:StaffPrincipal,id:string){
    return this.database.db.transaction(async tx=>{
      const t=await this.visible(tx,actor,id);
      const {rows:[{asOf:rawAsOf}]}=await tx.execute<{asOf:string}>(sql`select greatest(clock_timestamp(),(select last_event_at from transactions where id=${id})) as "asOf"`);
      const asOf=rawTimestamp(rawAsOf);
      const intervals=await tx.select({status:statusIntervals.status,startedAt:statusIntervals.startedAt,endedAt:statusIntervals.endedAt}).from(statusIntervals).where(eq(statusIntervals.transactionId,id)).orderBy(asc(statusIntervals.id));
      return {asOf,...computeDurations({...t,intervals},asOf),reviewSeconds:intervals.filter(i=>i.status==='DOCUMENTS_REVIEW'||i.status==='REOPENED_REVIEW').reduce((n,i)=>n+seconds(i.startedAt,i.endedAt??asOf),0)};
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async visits(actor:StaffPrincipal,id:string,q:PageQueryDto){
    return this.database.db.transaction(async tx=>{
      await this.visible(tx,actor,id);
      const {rows:[{asOf:rawAsOf}]}=await tx.execute<{asOf:string}>(sql`select greatest(clock_timestamp(),(select last_event_at from transactions where id=${id})) as "asOf"`);
      const asOf=rawTimestamp(rawAsOf);
      const where=and(eq(departmentVisits.transactionId,id),q.search?.trim()?sql`strpos(${departments.name},${q.search.trim()})>0`:undefined);
      const [{total}]=await tx.select({total:count()}).from(departmentVisits).innerJoin(departments,eq(departments.id,departmentVisits.departmentId)).where(where);
      const visits=await tx.select({id:departmentVisits.id,departmentId:departmentVisits.departmentId,departmentName:departments.name,visitNo:departmentVisits.visitNo,arrivedAt:departmentVisits.arrivedAt,leftAt:departmentVisits.leftAt}).from(departmentVisits).innerJoin(departments,eq(departments.id,departmentVisits.departmentId)).where(where).orderBy(asc(departmentVisits.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      const holders=visits.length?await tx.select({visitId:assignments.visitId,assignedAt:assignments.assignedAt,receivedAt:assignments.receivedAt,endedAt:assignments.endedAt}).from(assignments).where(inArray(assignments.visitId,visits.map(v=>v.id))).orderBy(asc(assignments.id)):[];
      const stages=visits.map(v=>{const members=holders.filter(h=>h.visitId===v.id);const end=v.leftAt??asOf;return {departmentId:v.departmentId,departmentName:v.departmentName,visitNo:v.visitNo,arrivedAt:v.arrivedAt,leftAt:v.leftAt,departmentSeconds:seconds(v.arrivedAt,end),assignmentWaitSeconds:seconds(v.arrivedAt,members[0]?.assignedAt??end),receiptWaitSeconds:members.reduce((n,h)=>n+seconds(h.assignedAt,h.receivedAt??h.endedAt??asOf),0),responsibilitySeconds:members.reduce((n,h)=>n+(h.receivedAt?seconds(h.receivedAt,h.endedAt??asOf):0),0)}});

      return paginated(stages,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
}
