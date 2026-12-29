import { ForbiddenException,Injectable,NotFoundException } from '@nestjs/common';
import { and,asc,count,desc,eq,isNull,sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { rawTimestamp } from '../../database/raw-timestamp.js';
import { auditLogs,citizenAccessTokens,documentRequests,documentTypes,requestedDocuments,statusIntervals,transactionEvents,transactionTypes,transactions } from '../../database/schema/index.js';
import { transactionReadScope,transactionCurrentScope } from '../../common/auth/scope.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import type { AdminTx } from '../../common/auth/admin-transaction.js';
import type { PageQueryDto } from '../../common/http/page-query.dto.js';
import { paginated } from '../../common/http/api-response.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { databaseConflict } from '../../common/errors/database-conflict.js';
import { loadTransactionActor } from '../transactions/transaction-actor.js';
import type { VersionDto } from '../transactions/dto/transaction-command.dto.js';
import type { DocumentRequestReasonDto } from './dto/document-request.dto.js';
const requestFields={id:documentRequests.id,transactionId:documentRequests.transactionId,trackingNo:transactions.trackingNo,status:documentRequests.status,message:documentRequests.message,requestedAt:documentRequests.requestedAt,dueAt:documentRequests.dueAt,closedAt:documentRequests.closedAt};
const itemFields={id:requestedDocuments.id,documentTypeId:requestedDocuments.documentTypeId,title:requestedDocuments.titleSnapshot,mandatory:requestedDocuments.isMandatory,status:requestedDocuments.status};
@Injectable()
export class DocumentRequestService{
  constructor(private readonly database:DatabaseService){}
  async list(a:StaffPrincipal,q:PageQueryDto,id?:string){
    return this.database.db.transaction(async tx=>{
      a=await loadTransactionActor(tx,a);
      if(id){const [visible]=await tx.select({id:transactions.id}).from(transactions).where(and(eq(transactions.id,id),transactionReadScope(a))).limit(1);if(!visible)throw new NotFoundException()}
      const where=and(transactionReadScope(a),id?eq(documentRequests.transactionId,id):undefined,q.search?.trim()?sql`strpos(${transactions.trackingNo},${q.search.trim()})>0`:undefined);
      const [{total}]=await tx.select({total:count()}).from(documentRequests).innerJoin(transactions,eq(documentRequests.transactionId,transactions.id)).where(where);
      const data=await tx.select(requestFields).from(documentRequests).innerJoin(transactions,eq(documentRequests.transactionId,transactions.id)).where(where).orderBy(desc(documentRequests.requestedAt),desc(documentRequests.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async detail(a:StaffPrincipal,id:string){
    return this.database.db.transaction(async tx=>{
      a=await loadTransactionActor(tx,a);
      const [r]=await tx.select({...requestFields,lastEventAt:transactions.lastEventAt,transactionStatus:transactions.status,transactionTypeName:transactionTypes.name}).from(documentRequests).innerJoin(transactions,eq(documentRequests.transactionId,transactions.id)).innerJoin(transactionTypes,eq(transactions.typeId,transactionTypes.id)).where(and(eq(documentRequests.id,id),transactionReadScope(a))).limit(1);
      if(!r)throw new NotFoundException();
      const items=await tx.select({...itemFields,allowedMimeTypes:documentTypes.allowedMimeTypes,maxSizeBytes:documentTypes.maxSizeBytes}).from(requestedDocuments).leftJoin(documentTypes,eq(requestedDocuments.documentTypeId,documentTypes.id)).where(eq(requestedDocuments.requestId,id)).orderBy(asc(requestedDocuments.id));
      const canManage=await this.canManage(tx,a,r.transactionId);
      return {...r,items:items.map(i=>({...i,maxSizeBytes:null,allowedMimeTypes:null})),canManage:canManage&&!r.closedAt,canReview:false,canDownload:false};
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  private async canManage(tx:AdminTx,a:StaffPrincipal,id:string){
    if(!a.permissions.some(g=>g.code==='document.request'))return false;
    const [r]=await tx.select({id:transactions.id}).from(transactions).where(and(eq(transactions.id,id),transactionCurrentScope(a,'document.request'),eq(transactions.currentUserId,a.id))).limit(1);
    return !!r;
  }
  private async lock(tx:AdminTx,actor:StaffPrincipal,id:string,version:VersionDto){
    await tx.execute(sql`select pg_advisory_xact_lock(873202601)`);
    const a=await loadTransactionActor(tx,actor);
    const [t]=await tx.select().from(transactions).where(and(eq(transactions.id,id),transactionReadScope(a),transactionCurrentScope(a,'document.request'))).for('update');
    if(!t)throw new NotFoundException();
    if(t.currentUserId!==a.id)throw new ForbiddenException();
    if(t.lastEventAt.getTime()!==new Date(version.expectedLastEventAt).getTime())throw new ApiException('STALE_TRANSACTION');
    const {rows:[{at:rawAt}]}=await tx.execute<{at:string}>(sql`select greatest(date_trunc('milliseconds',clock_timestamp()),date_trunc('milliseconds',(select last_event_at from transactions where id=${id}))+interval '1 millisecond') as at`);
    const at=rawTimestamp(rawAt);
    return {a,t,at};
  }
  async cancel(actor:StaffPrincipal,requestId:string,dto:DocumentRequestReasonDto){
    try{return await this.database.db.transaction(async tx=>{
      const [r]=await tx.select().from(documentRequests).where(eq(documentRequests.id,requestId)).limit(1);
      if(!r)throw new NotFoundException();
      const {a,t,at}=await this.lock(tx,actor,r.transactionId,dto);
      const [current]=await tx.select().from(documentRequests).where(eq(documentRequests.id,requestId)).for('update');
      if(current.closedAt||!['WAITING_CITIZEN','DOCUMENTS_REVIEW'].includes(t.status))throw new ApiException('INVALID_TRANSITION');
      const revoked=await tx.update(citizenAccessTokens).set({revokedAt:at,revokedBy:a.id}).where(and(eq(citizenAccessTokens.documentRequestId,requestId),eq(citizenAccessTokens.purpose,'UPLOAD'),isNull(citizenAccessTokens.revokedAt))).returning({id:citizenAccessTokens.id});
      const common={transactionId:t.id,actorType:'USER' as const,actorUserId:a.id,actorDepartmentId:a.departmentId,occurredAt:at,details:{documentRequestId:requestId}};
      if(revoked.length)await tx.insert(transactionEvents).values({...common,type:'ACCESS_TOKEN_REVOKED',note:dto.reason});
      const [e]=await tx.insert(transactionEvents).values({...common,type:'STATUS_CHANGED',fromStatus:t.status,toStatus:'IN_PROGRESS',note:dto.reason}).returning({id:transactionEvents.id});
      await tx.update(documentRequests).set({status:'CANCELLED',closedAt:at,closedBy:a.id}).where(eq(documentRequests.id,requestId));
      await tx.update(statusIntervals).set({endedAt:at,endEventId:e.id}).where(and(eq(statusIntervals.transactionId,t.id),isNull(statusIntervals.endedAt)));
      await tx.insert(statusIntervals).values({transactionId:t.id,status:'IN_PROGRESS',startedAt:at,startEventId:e.id});
      await tx.update(transactions).set({status:'IN_PROGRESS',lastEventAt:at,updatedAt:at}).where(eq(transactions.id,t.id));
      await tx.insert(auditLogs).values({actorId:a.id,action:'document.request.cancel',entityType:'document-request',entityId:requestId});
      return {id:requestId,uploadLink:null};
    });}catch(e){databaseConflict(e)}
  }
}

