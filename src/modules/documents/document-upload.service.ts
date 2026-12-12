import { ForbiddenException,Injectable,NotFoundException,PayloadTooLargeException,UnsupportedMediaTypeException } from '@nestjs/common';
import { and,count,desc,eq,gt,isNull,sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { DatabaseService } from '../../database/database.service.js';
import { auditLogs,citizenAccessTokens,documentRequests,documentTypes,documentUploads,requestedDocuments,statusIntervals,transactionEvents,transactions } from '../../database/schema/index.js';
import type { PageQueryDto } from '../../common/http/page-query.dto.js';
import { paginated } from '../../common/http/api-response.js';
import type { AdminTx } from '../../common/auth/admin-transaction.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { transactionReadScope,transactionCurrentScope } from '../../common/auth/scope.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { databaseConflict } from '../../common/errors/database-conflict.js';
import { loadTransactionActor } from '../transactions/transaction-actor.js';
import { createTransactionNotification } from '../notifications/notification-writer.js';
import { PrivateDocumentStorageService,type IncomingFile,type StoredFile,MAX_UPLOAD_BYTES } from './private-document-storage.service.js';
import type { ReviewDocumentDto } from './dto/document-upload.dto.js';
type Actor={staff:StaffPrincipal}|{token:string};
const fields={id:documentUploads.id,itemId:requestedDocuments.id,title:requestedDocuments.titleSnapshot,originalFilename:documentUploads.originalFilename,mimeType:documentUploads.mimeType,sizeBytes:documentUploads.sizeBytes,source:documentUploads.source,scanStatus:documentUploads.scanStatus,reviewStatus:documentUploads.reviewStatus,uploadedAt:documentUploads.uploadedAt,reviewedAt:documentUploads.reviewedAt,rejectionReason:documentUploads.rejectionReason};
@Injectable()
export class DocumentUploadService{
  constructor(private readonly db:DatabaseService,private readonly storage:PrivateDocumentStorageService){}
  private hash(token:string){const raw=Buffer.from(token,'base64url');if(raw.length!==32||raw.toString('base64url')!==token)throw new ApiException('UPLOAD_LINK_INVALID');return createHash('sha256').update(raw).digest()}
  private async find(tx:AdminTx,itemId:string){
    const [r]=await tx.select({item:requestedDocuments,request:documentRequests,transaction:transactions,type:documentTypes}).from(requestedDocuments).innerJoin(documentRequests,eq(requestedDocuments.requestId,documentRequests.id)).innerJoin(transactions,eq(documentRequests.transactionId,transactions.id)).leftJoin(documentTypes,eq(requestedDocuments.documentTypeId,documentTypes.id)).where(eq(requestedDocuments.id,itemId)).limit(1);
    if(!r)throw new NotFoundException();return r;
  }
  private async authorize(tx:AdminTx,actor:Actor,itemId:string,lock=false){
    // Authorize capability before returning item-specific errors.
    let access:{id:string;requestId:string|null;transactionId:string;citizenId:string}|undefined;
    if('token' in actor){
      const [row]=await tx.select({id:citizenAccessTokens.id,requestId:citizenAccessTokens.documentRequestId,transactionId:citizenAccessTokens.transactionId,citizenId:citizenAccessTokens.citizenId}).from(citizenAccessTokens).where(and(eq(citizenAccessTokens.tokenHash,this.hash(actor.token)),eq(citizenAccessTokens.purpose,'UPLOAD'),isNull(citizenAccessTokens.revokedAt),gt(citizenAccessTokens.expiresAt,sql`clock_timestamp()`))).limit(1);
      if(!row)throw new ApiException('UPLOAD_LINK_INVALID');access=row;
    }
    let r=await this.find(tx,itemId).catch(e=>{if(access&&e instanceof NotFoundException)throw new ApiException('UPLOAD_LINK_INVALID');throw e});
    // Do not lock or disclose another request's item using a valid but unrelated token.
    if(access&&(access.requestId!==r.request.id||access.transactionId!==r.transaction.id||access.citizenId!==r.transaction.citizenId))throw new ApiException('UPLOAD_LINK_INVALID');
    let a:StaffPrincipal|undefined;
    if(lock){await tx.select({id:transactions.id}).from(transactions).where(eq(transactions.id,r.transaction.id)).for('update');r=await this.find(tx,itemId)}
    if(access){
      if(access.requestId!==r.request.id||access.transactionId!==r.transaction.id||access.citizenId!==r.transaction.citizenId)throw new ApiException('UPLOAD_LINK_INVALID');
      if(lock){const [updated]=await tx.update(citizenAccessTokens).set({lastUsedAt:sql`clock_timestamp()`,useCount:sql`${citizenAccessTokens.useCount}+1`}).where(and(eq(citizenAccessTokens.id,access.id),isNull(citizenAccessTokens.revokedAt),gt(citizenAccessTokens.expiresAt,sql`clock_timestamp()`))).returning({id:citizenAccessTokens.id});if(!updated)throw new ApiException('UPLOAD_LINK_INVALID')}
    }else if('staff' in actor){
      a=await loadTransactionActor(tx,actor.staff);
      const [allowed]=await tx.select({id:transactions.id}).from(transactions).where(and(eq(transactions.id,r.transaction.id),transactionReadScope(a),transactionCurrentScope(a,'document.request'),eq(transactions.currentUserId,a.id))).limit(1);
      if(!allowed)throw new ForbiddenException();
    }
    if(r.request.closedAt||r.transaction.status!=='WAITING_CITIZEN'||!['PENDING','REJECTED'].includes(r.item.status))throw new ApiException('INVALID_TRANSITION');
    if(!r.type)throw new ApiException('INVALID_DOCUMENT_REQUEST');
    return {...r,a,access,type:r.type};
  }
  private checkFile(file:StoredFile,type:{allowedMimeTypes:string[];maxSizeBytes:number}){
    if(file.sizeBytes>Math.min(type.maxSizeBytes,MAX_UPLOAD_BYTES))throw new PayloadTooLargeException();
    if(!type.allowedMimeTypes.includes(file.mimeType))throw new UnsupportedMediaTypeException();
  }
  async upload(actor:Actor,itemId:string,file:IncomingFile){
    const pre=await this.db.db.transaction(tx=>this.authorize(tx,actor,itemId),{isolationLevel:'repeatable read',accessMode:'read only'});
    if(!file?.buffer?.length)throw new UnsupportedMediaTypeException();
    if(file.size>Math.min(pre.type.maxSizeBytes,MAX_UPLOAD_BYTES))throw new PayloadTooLargeException();
    const stored=await this.storage.store(file);
    let committed=false;
    try{
      this.checkFile(stored,pre.type);
      const result=await this.db.db.transaction(async tx=>{
        await tx.execute(sql`select pg_advisory_xact_lock(873202601)`);
        const {item,request,transaction:t,type,a,access}=await this.authorize(tx,actor,itemId,true);
        this.checkFile(stored,type);
        const {rows:[{at}]}=await tx.execute<{at:Date}>(sql`select greatest(date_trunc('milliseconds',clock_timestamp()),date_trunc('milliseconds',(select last_event_at from transactions where id=${t.id}))+interval '1 millisecond') as at`);
        const [upload]=await tx.insert(documentUploads).values({requestedDocumentId:item.id,source:access?'CITIZEN_LINK':'STAFF',uploadedByUserId:a?.id??null,accessTokenId:access?.id??null,uploadedAt:at,storageKey:stored.key,originalFilename:stored.originalFilename,mimeType:stored.mimeType,sizeBytes:stored.sizeBytes,sha256:stored.sha256,scanStatus:'CLEAN'}).returning({id:documentUploads.id});
        await tx.update(requestedDocuments).set({status:'UPLOADED'}).where(eq(requestedDocuments.id,item.id));
        const items=await tx.select({mandatory:requestedDocuments.isMandatory,status:requestedDocuments.status}).from(requestedDocuments).where(eq(requestedDocuments.requestId,request.id));
        const ready=items.filter(i=>i.mandatory).every(i=>i.status==='UPLOADED'||i.status==='ACCEPTED');
        const status=ready?'DOCUMENTS_REVIEW':'WAITING_CITIZEN';
        const [e]=await tx.insert(transactionEvents).values({transactionId:t.id,type:'DOCUMENT_UPLOADED',actorType:access?'CITIZEN':'USER',actorUserId:a?.id??null,actorDepartmentId:a?.departmentId??null,actorAccessTokenId:access?.id??null,fromStatus:t.status,toStatus:status,occurredAt:at,details:{documentRequestId:request.id,documentUploadId:upload.id}}).returning({id:transactionEvents.id});
        if(ready&&access)await createTransactionNotification(tx,{recipientUserId:t.currentUserId,type:'documents.review_required',transactionId:t.id,eventId:e.id,trackingNo:t.trackingNo});
        if(ready){await tx.update(statusIntervals).set({endedAt:at,endEventId:e.id}).where(and(eq(statusIntervals.transactionId,t.id),isNull(statusIntervals.endedAt)));await tx.insert(statusIntervals).values({transactionId:t.id,status,startedAt:at,startEventId:e.id})}
        await tx.update(documentRequests).set({status:ready?'SUBMITTED':'PARTIALLY_SUBMITTED'}).where(eq(documentRequests.id,request.id));
        await tx.update(transactions).set({status,lastEventAt:at,updatedAt:at}).where(eq(transactions.id,t.id));
        if(a)await tx.insert(auditLogs).values({actorId:a.id,action:'document.upload',entityType:'document-upload',entityId:upload.id});
        return {id:upload.id};
      });
      committed=true;return result;
    }catch(e){databaseConflict(e)}finally{if(!committed){
      // If commit outcome is ambiguous, do not remove a file referenced by DB.
      // Retain on DB failure; reconcile orphans with privileged maintenance.
      try{const [row]=await this.db.db.select({id:documentUploads.id}).from(documentUploads).where(eq(documentUploads.storageKey,stored.key)).limit(1);if(!row)await this.storage.discard(stored.key)}catch{/* fail safe */}
    }}
  }
  async list(a:StaffPrincipal,requestId:string,q:PageQueryDto){
    return this.db.db.transaction(async tx=>{
      const live=await loadTransactionActor(tx,a);
      const [r]=await tx.select({id:documentRequests.id,transactionId:transactions.id,status:transactions.status,closedAt:documentRequests.closedAt}).from(documentRequests).innerJoin(transactions,eq(documentRequests.transactionId,transactions.id)).where(and(eq(documentRequests.id,requestId),transactionReadScope(live))).limit(1);
      if(!r)throw new NotFoundException();
      const where=and(eq(requestedDocuments.requestId,requestId),q.search?.trim()?sql`strpos(${requestedDocuments.titleSnapshot},${q.search.trim()})>0`:undefined);
      const [{total}]=await tx.select({total:count()}).from(documentUploads).innerJoin(requestedDocuments,eq(documentUploads.requestedDocumentId,requestedDocuments.id)).where(where);
      const data=await tx.select(fields).from(documentUploads).innerJoin(requestedDocuments,eq(documentUploads.requestedDocumentId,requestedDocuments.id)).where(where).orderBy(desc(documentUploads.uploadedAt),desc(documentUploads.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async download(a:StaffPrincipal,id:string){
    const u=await this.db.db.transaction(async tx=>{
    const live=await loadTransactionActor(tx,a);
    const [row]=await tx.select({key:documentUploads.storageKey,sha:documentUploads.sha256,mime:documentUploads.mimeType}).from(documentUploads).innerJoin(requestedDocuments,eq(documentUploads.requestedDocumentId,requestedDocuments.id)).innerJoin(documentRequests,eq(requestedDocuments.requestId,documentRequests.id)).innerJoin(transactions,eq(documentRequests.transactionId,transactions.id)).where(and(eq(documentUploads.id,id),eq(documentUploads.scanStatus,'CLEAN'),transactionReadScope(live),transactionCurrentScope(live,'document.review'))).limit(1);
    return row;
    },{isolationLevel:'repeatable read',accessMode:'read only'});
    if(!u)throw new NotFoundException();
    const bytes=await this.storage.read(u.key);
    if(createHash('sha256').update(bytes).digest('hex')!==u.sha)throw new ApiException('DOCUMENT_STORAGE_UNAVAILABLE');
    return {bytes,mime:u.mime};
  }
  async review(actor:StaffPrincipal,id:string,dto:ReviewDocumentDto){
    try{return await this.db.db.transaction(async tx=>{
      await tx.execute(sql`select pg_advisory_xact_lock(873202601)`);
      const a=await loadTransactionActor(tx,actor);
      const [u]=await tx.select().from(documentUploads).where(eq(documentUploads.id,id)).limit(1);
      if(!u)throw new NotFoundException();
      const r=await this.find(tx,u.requestedDocumentId);
      const [t]=await tx.select().from(transactions).where(and(eq(transactions.id,r.transaction.id),transactionReadScope(a),transactionCurrentScope(a,'document.review'))).for('update');
      if(!t)throw new NotFoundException();
      if(t.lastEventAt.getTime()!==new Date(dto.expectedLastEventAt).getTime())throw new ApiException('STALE_TRANSACTION');
      if(r.request.closedAt||t.status!=='DOCUMENTS_REVIEW'||r.item.status!=='UPLOADED'||u.scanStatus!=='CLEAN'||u.reviewStatus!=='PENDING')throw new ApiException('INVALID_TRANSITION');
      const [latest]=await tx.select({id:documentUploads.id}).from(documentUploads).where(eq(documentUploads.requestedDocumentId,r.item.id)).orderBy(desc(documentUploads.uploadedAt),desc(documentUploads.id)).limit(1);
      if(latest?.id!==id)throw new ApiException('INVALID_TRANSITION');
      const {rows:[{at}]}=await tx.execute<{at:Date}>(sql`select greatest(date_trunc('milliseconds',clock_timestamp()),date_trunc('milliseconds',(select last_event_at from transactions where id=${t.id}))+interval '1 millisecond') as at`);
      await tx.update(documentUploads).set({reviewStatus:dto.decision,reviewedBy:a.id,reviewedAt:at,rejectionReason:dto.decision==='REJECTED'?dto.reason:null}).where(eq(documentUploads.id,id));
      await tx.update(requestedDocuments).set({status:dto.decision}).where(eq(requestedDocuments.id,r.item.id));
      const items=await tx.select({mandatory:requestedDocuments.isMandatory,status:requestedDocuments.status}).from(requestedDocuments).where(eq(requestedDocuments.requestId,r.request.id));
      const pendingReview=items.some(i=>i.status==='UPLOADED');
      const complete=!pendingReview&&items.filter(i=>i.mandatory).every(i=>i.status==='ACCEPTED');
      const status=pendingReview?'DOCUMENTS_REVIEW':complete?'IN_PROGRESS':'WAITING_CITIZEN';
      const [event]=await tx.insert(transactionEvents).values({transactionId:t.id,type:'DOCUMENT_REVIEWED',actorType:'USER',actorUserId:a.id,actorDepartmentId:a.departmentId,fromStatus:t.status,toStatus:status,occurredAt:at,note:dto.decision==='REJECTED'?dto.reason:null,details:{documentRequestId:r.request.id,documentUploadId:id,decision:dto.decision}}).returning({id:transactionEvents.id});
      if(status!==t.status){await tx.update(statusIntervals).set({endedAt:at,endEventId:event.id}).where(and(eq(statusIntervals.transactionId,t.id),isNull(statusIntervals.endedAt)));await tx.insert(statusIntervals).values({transactionId:t.id,status,startedAt:at,startEventId:event.id})}
      await tx.update(documentRequests).set({status:complete?'COMPLETED':pendingReview?'SUBMITTED':'PARTIALLY_SUBMITTED',closedAt:complete?at:null,closedBy:complete?a.id:null}).where(eq(documentRequests.id,r.request.id));
      if(complete){
        const revoked=await tx.update(citizenAccessTokens).set({revokedAt:at,revokedBy:a.id}).where(and(eq(citizenAccessTokens.documentRequestId,r.request.id),eq(citizenAccessTokens.purpose,'UPLOAD'),isNull(citizenAccessTokens.revokedAt))).returning({id:citizenAccessTokens.id});
        if(revoked.length)await tx.insert(transactionEvents).values({transactionId:t.id,type:'ACCESS_TOKEN_REVOKED',actorType:'USER',actorUserId:a.id,actorDepartmentId:a.departmentId,occurredAt:at,details:{documentRequestId:r.request.id}});
      }
      await tx.update(transactions).set({status,lastEventAt:at,updatedAt:at}).where(eq(transactions.id,t.id));
      await tx.insert(auditLogs).values({actorId:a.id,action:'document.review.'+dto.decision.toLowerCase(),entityType:'document-upload',entityId:id});
      return {id};
    });}catch(e){databaseConflict(e)}
  }
}
