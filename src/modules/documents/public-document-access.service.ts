import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and,asc,desc,eq,gt,inArray,isNull,sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { citizenAccessTokens,documentRequests,documentTypes,documentUploads,requestedDocuments,transactions } from '../../database/schema/index.js';
import { ApiException } from '../../common/errors/api-exception.js';
@Injectable()
export class PublicDocumentAccessService{
  constructor(private readonly database:DatabaseService){}
  async get(token:string){
    const raw=Buffer.from(token,'base64url');
    if(raw.length!==32||raw.toString('base64url')!==token)throw new ApiException('UPLOAD_LINK_INVALID');
    return this.database.db.transaction(async tx=>{
      const [access]=await tx.update(citizenAccessTokens).set({lastUsedAt:sql`clock_timestamp()`,useCount:sql`${citizenAccessTokens.useCount}+1`}).where(and(eq(citizenAccessTokens.tokenHash,createHash('sha256').update(raw).digest()),eq(citizenAccessTokens.purpose,'UPLOAD'),isNull(citizenAccessTokens.revokedAt),gt(citizenAccessTokens.expiresAt,sql`clock_timestamp()`))).returning({requestId:citizenAccessTokens.documentRequestId,transactionId:citizenAccessTokens.transactionId,citizenId:citizenAccessTokens.citizenId,expiresAt:citizenAccessTokens.expiresAt});
      if(!access?.requestId||!access.expiresAt)throw new ApiException('UPLOAD_LINK_INVALID');
      const [r]=await tx.select({trackingNo:transactions.trackingNo,message:documentRequests.message,status:documentRequests.status,dueAt:documentRequests.dueAt,transactionStatus:transactions.status}).from(documentRequests).innerJoin(transactions,eq(documentRequests.transactionId,transactions.id)).where(and(eq(documentRequests.id,access.requestId),eq(transactions.id,access.transactionId),eq(transactions.citizenId,access.citizenId),isNull(documentRequests.closedAt))).limit(1);
      if(!r)throw new ApiException('UPLOAD_LINK_INVALID');
      const items=await tx.select({id:requestedDocuments.id,title:requestedDocuments.titleSnapshot,mandatory:requestedDocuments.isMandatory,status:requestedDocuments.status,allowedMimeTypes:documentTypes.allowedMimeTypes,maxSizeBytes:documentTypes.maxSizeBytes}).from(requestedDocuments).leftJoin(documentTypes,eq(requestedDocuments.documentTypeId,documentTypes.id)).where(eq(requestedDocuments.requestId,access.requestId)).orderBy(asc(requestedDocuments.id)).limit(100);
      const rejected=items.filter(i=>i.status==='REJECTED').map(i=>i.id);
      const reasons=rejected.length?await tx.selectDistinctOn([documentUploads.requestedDocumentId],{itemId:documentUploads.requestedDocumentId,reason:documentUploads.rejectionReason}).from(documentUploads).where(and(inArray(documentUploads.requestedDocumentId,rejected),eq(documentUploads.reviewStatus,'REJECTED'))).orderBy(asc(documentUploads.requestedDocumentId),desc(documentUploads.uploadedAt),desc(documentUploads.id)):[];
      return {...r,expiresAt:access.expiresAt,items:items.map(i=>({...i,maxSizeBytes:i.maxSizeBytes===null?null:Math.min(i.maxSizeBytes,5242880),rejectionReason:reasons.find(r=>r.itemId===i.id)?.reason??null}))};
    });
  }
}
