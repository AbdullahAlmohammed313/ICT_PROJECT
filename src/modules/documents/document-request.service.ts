import { ForbiddenException,Injectable,NotFoundException } from '@nestjs/common';
import { and,asc,count,desc,eq,inArray,isNull,sql } from 'drizzle-orm';
import { randomBytes,createHash } from 'node:crypto';
import { DatabaseService } from '../../database/database.service.js';
import { auditLogs,citizenAccessTokens,documentRequests,documentTypes,requestedDocuments,settings,statusIntervals,transactionEvents,transactionTypes,transactions,typeRequirements } from '../../database/schema/index.js';
import { transactionReadScope,transactionCurrentScope } from '../../common/auth/scope.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import type { AdminTx } from '../../common/auth/admin-transaction.js';
import type { PageQueryDto } from '../../common/http/page-query.dto.js';
import { paginated } from '../../common/http/api-response.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { databaseConflict } from '../../common/errors/database-conflict.js';
import { loadTransactionActor } from '../transactions/transaction-actor.js';
import type { VersionDto } from '../transactions/dto/transaction-command.dto.js';
import type { CreateDocumentRequestDto,DocumentRequestReasonDto } from './dto/document-request.dto.js';
const requestFields={id:documentRequests.id,transactionId:documentRequests.transactionId,trackingNo:transactions.trackingNo,status:documentRequests.status,message:documentRequests.message,requestedAt:documentRequests.requestedAt,dueAt:documentRequests.dueAt,closedAt:documentRequests.closedAt};
const itemFields={id:requestedDocuments.id,documentTypeId:requestedDocuments.documentTypeId,title:requestedDocuments.titleSnapshot,mandatory:requestedDocuments.isMandatory,status:requestedDocuments.status};
@Injectable()
export class DocumentRequestService{
  constructor(private readonly database:DatabaseService){}
  async list(a:StaffPrincipal,q:PageQueryDto,id?:string,reviewOnly=false){
    return this.database.db.transaction(async tx=>{
      a=await loadTransactionActor(tx,a);
      if(id){const [visible]=await tx.select({id:transactions.id}).from(transactions).where(and(eq(transactions.id,id),transactionReadScope(a))).limit(1);if(!visible)throw new NotFoundException()}
      const where=and(transactionReadScope(a),reviewOnly?and(transactionCurrentScope(a,'document.review'),eq(transactions.status,'DOCUMENTS_REVIEW'),isNull(documentRequests.closedAt)):undefined,id?eq(documentRequests.transactionId,id):undefined,q.search?.trim()?sql`strpos(${transactions.trackingNo},${q.search.trim()})>0`:undefined);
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
      const review=a.permissions.some(g=>g.code==='document.review');
      const [allowed]=review?await tx.select({id:transactions.id}).from(transactions).where(and(eq(transactions.id,r.transactionId),transactionCurrentScope(a,'document.review'))).limit(1):[];
      return {...r,items:items.map(i=>({...i,maxSizeBytes:i.maxSizeBytes===null?null:Math.min(i.maxSizeBytes,5242880)})),canManage:canManage&&!r.closedAt,canReview:!!allowed&&!r.closedAt&&r.transactionStatus==='DOCUMENTS_REVIEW',canDownload:!!allowed};
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  private async canManage(tx:AdminTx,a:StaffPrincipal,id:string){
    if(!a.permissions.some(g=>g.code==='document.request'))return false;
    const [r]=await tx.select({id:transactions.id}).from(transactions).where(and(eq(transactions.id,id),transactionCurrentScope(a,'document.request'),eq(transactions.currentUserId,a.id))).limit(1);
    return !!r;
  }
  async options(a:StaffPrincipal,id:string,q:PageQueryDto){
    return this.database.db.transaction(async tx=>{
      a=await loadTransactionActor(tx,a);
      const [t]=await tx.select({typeId:transactions.typeId,status:transactions.status}).from(transactions).where(and(eq(transactions.id,id),transactionReadScope(a))).limit(1);
      if(!t)throw new NotFoundException();
      if(!await this.canManage(tx,a,id)||t.status!=='IN_PROGRESS')throw new ForbiddenException();
      const where=and(eq(documentTypes.isActive,true),q.search?.trim()?sql`strpos(${documentTypes.name},${q.search.trim()})>0`:undefined);
      const [{total}]=await tx.select({total:count()}).from(documentTypes).where(where);
      const data=await tx.select({id:documentTypes.id,name:documentTypes.name,mandatory:sql<boolean>`coalesce(${typeRequirements.isMandatory},false)`,recommended:sql<boolean>`${typeRequirements.documentTypeId} is not null`}).from(documentTypes).leftJoin(typeRequirements,and(eq(typeRequirements.documentTypeId,documentTypes.id),eq(typeRequirements.transactionTypeId,t.typeId))).where(where).orderBy(sql`${typeRequirements.documentTypeId} is null`,asc(documentTypes.name),asc(documentTypes.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async actions(a:StaffPrincipal,id:string){
    return this.database.db.transaction(async tx=>{
      a=await loadTransactionActor(tx,a);
      const [t]=await tx.select({status:transactions.status}).from(transactions).where(and(eq(transactions.id,id),transactionReadScope(a))).limit(1);
      if(!t)throw new NotFoundException();
      const [open]=await tx.select({id:documentRequests.id}).from(documentRequests).where(and(eq(documentRequests.transactionId,id),isNull(documentRequests.closedAt))).limit(1);
      return {create:t.status==='IN_PROGRESS'&&!open&&await this.canManage(tx,a,id)};
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  private async lock(tx:AdminTx,actor:StaffPrincipal,id:string,version:VersionDto){
    await tx.execute(sql`select pg_advisory_xact_lock(873202601)`);
    const a=await loadTransactionActor(tx,actor);
    const [t]=await tx.select().from(transactions).where(and(eq(transactions.id,id),transactionReadScope(a),transactionCurrentScope(a,'document.request'))).for('update');
    if(!t)throw new NotFoundException();
    if(t.currentUserId!==a.id)throw new ForbiddenException();
    if(t.lastEventAt.getTime()!==new Date(version.expectedLastEventAt).getTime())throw new ApiException('STALE_TRANSACTION');
    const {rows:[{at}]}=await tx.execute<{at:Date}>(sql`select greatest(date_trunc('milliseconds',clock_timestamp()),date_trunc('milliseconds',(select last_event_at from transactions where id=${id}))+interval '1 millisecond') as at`);
    return {a,t,at};
  }
  async create(actor:StaffPrincipal,id:string,dto:CreateDocumentRequestDto){
    try{return await this.database.db.transaction(async tx=>{
      const {a,t,at}=await this.lock(tx,actor,id,dto);
      if(t.status!=='IN_PROGRESS')throw new ApiException('INVALID_TRANSITION');
      const [open]=await tx.select({id:documentRequests.id}).from(documentRequests).where(and(eq(documentRequests.transactionId,id),isNull(documentRequests.closedAt))).limit(1);
      if(open)throw new ApiException('OPEN_DOCUMENT_REQUEST');
      const ids=dto.items.map(i=>i.documentTypeId);
      if(new Set(ids).size!==ids.length||!dto.items.some(i=>i.isMandatory))throw new ApiException('INVALID_DOCUMENT_REQUEST');
      const types=await tx.select({id:documentTypes.id,name:documentTypes.name}).from(documentTypes).where(and(inArray(documentTypes.id,ids),eq(documentTypes.isActive,true)));
      if(types.length!==ids.length)throw new ApiException('INVALID_DOCUMENT_REQUEST');
      const dueAt=dto.dueAt?new Date(dto.dueAt):null;
      if(dueAt&&(!Number.isFinite(dueAt.getTime())||dueAt<=at))throw new ApiException('INVALID_DOCUMENT_REQUEST');
      const [r]=await tx.insert(documentRequests).values({transactionId:id,message:dto.message,requestedBy:a.id,requestedAt:at,dueAt}).returning({id:documentRequests.id});
      await tx.insert(requestedDocuments).values(dto.items.map(i=>({requestId:r.id,documentTypeId:i.documentTypeId,titleSnapshot:types.find(t=>t.id===i.documentTypeId)!.name,isMandatory:i.isMandatory})));
      const [event]=await tx.insert(transactionEvents).values({transactionId:id,type:'DOCUMENTS_REQUESTED',actorType:'USER',actorUserId:a.id,actorDepartmentId:a.departmentId,fromStatus:t.status,toStatus:'WAITING_CITIZEN',occurredAt:at,details:{documentRequestId:r.id}}).returning({id:transactionEvents.id});
      await tx.update(statusIntervals).set({endedAt:at,endEventId:event.id}).where(and(eq(statusIntervals.transactionId,id),isNull(statusIntervals.endedAt)));
      await tx.insert(statusIntervals).values({transactionId:id,status:'WAITING_CITIZEN',startedAt:at,startEventId:event.id});
      await tx.update(transactions).set({status:'WAITING_CITIZEN',lastEventAt:at,updatedAt:at}).where(eq(transactions.id,id));
      await tx.insert(auditLogs).values({actorId:a.id,action:'document.request.create',entityType:'document-request',entityId:r.id});
      return {id:r.id};
    });}catch(e){databaseConflict(e)}
  }
  async manage(actor:StaffPrincipal,requestId:string,dto:VersionDto|DocumentRequestReasonDto,action:'issue'|'revoke'|'cancel'){
    try{return await this.database.db.transaction(async tx=>{
      const [r]=await tx.select().from(documentRequests).where(eq(documentRequests.id,requestId)).limit(1);
      if(!r)throw new NotFoundException();
      const {a,t,at}=await this.lock(tx,actor,r.transactionId,dto);
      // Re-read after acquiring the shared transaction lock.
      const [current]=await tx.select().from(documentRequests).where(eq(documentRequests.id,requestId)).for('update');
      if(current.closedAt||!['WAITING_CITIZEN','DOCUMENTS_REVIEW'].includes(t.status))throw new ApiException('INVALID_TRANSITION');
      const common={transactionId:t.id,actorType:'USER' as const,actorUserId:a.id,actorDepartmentId:a.departmentId,occurredAt:at,details:{documentRequestId:requestId}};
      if(action==='issue'&&t.status!=='WAITING_CITIZEN')throw new ApiException('INVALID_TRANSITION');
      // document.request authorizes only a request-scoped upload capability;
      // access_token.issue remains reserved for transaction tracking receipts.
      const revoked=await tx.update(citizenAccessTokens).set({revokedAt:at,revokedBy:a.id}).where(and(eq(citizenAccessTokens.documentRequestId,requestId),eq(citizenAccessTokens.purpose,'UPLOAD'),isNull(citizenAccessTokens.revokedAt))).returning({id:citizenAccessTokens.id});
      if(revoked.length)await tx.insert(transactionEvents).values({...common,type:'ACCESS_TOKEN_REVOKED',note:'reason' in dto?dto.reason:null});
      if(action==='revoke'&&!revoked.length)throw new ApiException('UPLOAD_LINK_INVALID');
      let uploadLink:{token:string;expiresAt:Date}|null=null;
      if(action==='issue'){
        const [policy]=await tx.select({value:settings.value}).from(settings).where(eq(settings.key,'access_token.upload_ttl_days')).limit(1);
        const ttl=policy?.value;
        if(typeof ttl!=='number'||!Number.isSafeInteger(ttl)||ttl<1||ttl>30)throw new ApiException('UPLOAD_POLICY_REQUIRED');
        const raw=randomBytes(32),expiresAt=new Date(at.getTime()+ttl*86400000);
        await tx.insert(citizenAccessTokens).values({purpose:'UPLOAD',documentRequestId:requestId,transactionId:t.id,citizenId:t.citizenId,tokenHash:createHash('sha256').update(raw).digest(),issuedBy:a.id,issuedAt:at,expiresAt});
        await tx.insert(transactionEvents).values({...common,type:'ACCESS_TOKEN_ISSUED'});
        uploadLink={token:raw.toString('base64url'),expiresAt};
      }
      if(action==='cancel'){
        if(t.status!=='WAITING_CITIZEN'||!('reason' in dto))throw new ApiException('INVALID_TRANSITION');
        const [e]=await tx.insert(transactionEvents).values({...common,type:'STATUS_CHANGED',fromStatus:t.status,toStatus:'IN_PROGRESS',note:dto.reason}).returning({id:transactionEvents.id});
        await tx.update(documentRequests).set({status:'CANCELLED',closedAt:at,closedBy:a.id}).where(eq(documentRequests.id,requestId));
        await tx.update(statusIntervals).set({endedAt:at,endEventId:e.id}).where(and(eq(statusIntervals.transactionId,t.id),isNull(statusIntervals.endedAt)));
        await tx.insert(statusIntervals).values({transactionId:t.id,status:'IN_PROGRESS',startedAt:at,startEventId:e.id});
      }
      await tx.update(transactions).set({status:action==='cancel'?'IN_PROGRESS':t.status,lastEventAt:at,updatedAt:at}).where(eq(transactions.id,t.id));
      await tx.insert(auditLogs).values({actorId:a.id,action:'document.request.'+action,entityType:'document-request',entityId:requestId});
      return {id:requestId,uploadLink};
    });}catch(e){databaseConflict(e)}
  }
}
