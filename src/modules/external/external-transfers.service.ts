import { createTransactionNotification } from '../notifications/notification-writer.js';
import { ForbiddenException,Injectable,NotFoundException } from '@nestjs/common';
import { and,count,desc,eq,isNull,sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { rawTimestamp } from '../../database/raw-timestamp.js';
import { auditLogs,departments,documentRequests,externalEntities,externalTransfers,statusIntervals,transactionEvents,transactions,users } from '../../database/schema/index.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import type { PageQueryDto } from '../../common/http/page-query.dto.js';
import { transactionReadScope,transactionCurrentScope } from '../../common/auth/scope.js';
import { loadTransactionActor } from '../transactions/transaction-actor.js';
import { detailQuery } from '../transactions/transaction-read.service.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { databaseConflict } from '../../common/errors/database-conflict.js';
import { paginated } from '../../common/http/api-response.js';
import type { SendExternalDto,ReturnExternalDto } from './dto/external.dto.js';
const selection={id:externalTransfers.id,transactionId:externalTransfers.transactionId,trackingNo:transactions.trackingNo,externalEntityId:externalTransfers.externalEntityId,entityName:externalEntities.name,reason:externalTransfers.reason,referenceNo:externalTransfers.referenceNo,location:externalTransfers.location,internalOwnerName:users.name,sentAt:externalTransfers.sentAt,returnedAt:externalTransfers.returnedAt,returnNote:externalTransfers.returnNote};
@Injectable()
export class ExternalTransfersService{
  constructor(private readonly database:DatabaseService){}
  async list(actor:StaffPrincipal,q:PageQueryDto,id?:string){
    return this.database.db.transaction(async tx=>{
      actor=await loadTransactionActor(tx,actor);
      if(id){const [visible]=await tx.select({id:transactions.id}).from(transactions).where(and(eq(transactions.id,id),transactionReadScope(actor))).limit(1);if(!visible)throw new NotFoundException()}
      const where=and(transactionReadScope(actor),id?eq(externalTransfers.transactionId,id):undefined,q.search?.trim()?sql`(strpos(${transactions.trackingNo},${q.search.trim()})>0 or strpos(${externalEntities.name},${q.search.trim()})>0)`:undefined);
      const [{total}]=await tx.select({total:count()}).from(externalTransfers).innerJoin(transactions,eq(transactions.id,externalTransfers.transactionId)).innerJoin(externalEntities,eq(externalEntities.id,externalTransfers.externalEntityId)).where(where);
      const data=await tx.select(selection).from(externalTransfers).innerJoin(transactions,eq(transactions.id,externalTransfers.transactionId)).innerJoin(externalEntities,eq(externalEntities.id,externalTransfers.externalEntityId)).innerJoin(users,eq(users.id,externalTransfers.internalOwnerId)).where(where).orderBy(desc(externalTransfers.sentAt),desc(externalTransfers.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async get(actor:StaffPrincipal,id:string){
    return this.database.db.transaction(async tx=>{
    actor=await loadTransactionActor(tx,actor);
    const [row]=await tx.select(selection).from(externalTransfers).innerJoin(transactions,eq(transactions.id,externalTransfers.transactionId)).innerJoin(externalEntities,eq(externalEntities.id,externalTransfers.externalEntityId)).innerJoin(users,eq(users.id,externalTransfers.internalOwnerId)).where(and(eq(externalTransfers.id,id),transactionReadScope(actor))).limit(1);
    if(!row)throw new NotFoundException();return row;
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async available(actor:StaffPrincipal,id:string){
    return this.database.db.transaction(async tx=>{
      actor=await loadTransactionActor(tx,actor);
      const [row]=await tx.select({status:transactions.status,holder:transactions.currentUserId}).from(transactions).where(and(eq(transactions.id,id),transactionReadScope(actor))).limit(1);
      if(!row)throw new NotFoundException();
      if(row.holder!==actor.id||!actor.permissions.some(p=>p.code==='transaction.send_external'))return {send:false,return:false};
      const [allowed]=await tx.select({id:transactions.id}).from(transactions).where(and(eq(transactions.id,id),transactionCurrentScope(actor,'transaction.send_external'))).limit(1);
      const [request]=await tx.select({id:documentRequests.id}).from(documentRequests).where(and(eq(documentRequests.transactionId,id),isNull(documentRequests.closedAt))).limit(1);
      return {send:!!allowed&&!request&&row.status==='IN_PROGRESS',return:!!allowed&&row.status==='AT_EXTERNAL'};
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async change(actor:StaffPrincipal,id:string,dto:SendExternalDto|ReturnExternalDto,send:boolean){
    try{return await this.database.db.transaction(async tx=>{
      await tx.execute(sql`select pg_advisory_xact_lock(873202601)`);
      const a=await loadTransactionActor(tx,actor);
      const [t]=await tx.select().from(transactions).where(and(eq(transactions.id,id),transactionReadScope(a),transactionCurrentScope(a,'transaction.send_external'))).for('update');
      if(!t)throw new NotFoundException();
      if(t.currentUserId!==a.id)throw new ForbiddenException();
      if(t.lastEventAt.getTime()!==new Date(dto.expectedLastEventAt).getTime())throw new ApiException('STALE_TRANSACTION');
      if(t.status!==(send?'IN_PROGRESS':'AT_EXTERNAL'))throw new ApiException('INVALID_TRANSITION');
      const [request]=await tx.select({id:documentRequests.id}).from(documentRequests).where(and(eq(documentRequests.transactionId,id),isNull(documentRequests.closedAt))).limit(1);
      if(send&&request)throw new ApiException('OPEN_DOCUMENT_REQUEST');
      const {rows:[{at:rawAt}]}=await tx.execute<{at:string}>(sql`select greatest(date_trunc('milliseconds',clock_timestamp()),date_trunc('milliseconds',(select last_event_at from transactions where id=${id}))+interval '1 millisecond') as at`);
      const at=rawTimestamp(rawAt);
      const status=send?'AT_EXTERNAL':'IN_PROGRESS';
      const [event]=await tx.insert(transactionEvents).values({transactionId:id,type:send?'SENT_EXTERNAL':'RETURNED_EXTERNAL',actorType:'USER',actorUserId:a.id,actorDepartmentId:a.departmentId,fromStatus:t.status,toStatus:status,fromDepartmentId:t.currentDepartmentId,fromUserId:t.currentUserId,occurredAt:at,note:'reason' in dto?dto.reason:dto.note??null}).returning({id:transactionEvents.id});
      if(send&&'externalEntityId' in dto){
        const [entity]=await tx.select({id:externalEntities.id}).from(externalEntities).where(and(eq(externalEntities.id,dto.externalEntityId),eq(externalEntities.isActive,true))).limit(1);
        if(!entity)throw new ApiException('INACTIVE_DESTINATION');
        await tx.insert(externalTransfers).values({transactionId:id,externalEntityId:entity.id,reason:dto.reason,referenceNo:dto.referenceNo??null,location:dto.location??null,internalOwnerId:a.id,sentAt:at,sentBy:a.id,sendEventId:event.id});
      }else if(!send){
        const [row]=await tx.update(externalTransfers).set({returnedAt:at,returnedBy:a.id,returnNote:'note' in dto?dto.note??null:null,returnEventId:event.id}).where(and(eq(externalTransfers.transactionId,id),eq(externalTransfers.internalOwnerId,a.id),isNull(externalTransfers.returnedAt))).returning({id:externalTransfers.id});
        if(!row)throw new ApiException('INVALID_TRANSITION');
      }else throw new ApiException('INVALID_TRANSITION');
      await tx.update(statusIntervals).set({endedAt:at,endEventId:event.id}).where(and(eq(statusIntervals.transactionId,id),isNull(statusIntervals.endedAt)));
      await tx.insert(statusIntervals).values({transactionId:id,status,startedAt:at,startEventId:event.id});
      // Preserve existing visit and assignment: internal responsibility remains.
      await tx.update(transactions).set({status,lastEventAt:at,updatedAt:at}).where(eq(transactions.id,id));
      const [head]=t.currentDepartmentId?await tx.select({id:departments.headUserId}).from(departments).where(eq(departments.id,t.currentDepartmentId)).limit(1):[];
      for(const recipient of new Set([head?.id,t.createdBy]))if(recipient&&recipient!==a.id)await createTransactionNotification(tx,{recipientUserId:recipient,type:send?'transaction.external_sent':'transaction.external_returned',transactionId:id,eventId:event.id,trackingNo:t.trackingNo});
      await tx.execute(sql`select pg_notify('masar_staff_updates', ${a.id})`);
      await tx.insert(auditLogs).values({actorId:a.id,action:send?'external.send':'external.return',entityType:'transaction',entityId:id});
      const [detail]=await detailQuery(tx,id);return detail;
    });}catch(e){databaseConflict(e)}
  }
}