import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and,asc,desc,eq,gt,inArray,isNull,sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DatabaseService } from '../../database/database.service.js';
import { citizenAccessTokens,departments,documentRequests,requestedDocuments,transactionEvents,transactions,transactionTypes } from '../../database/schema/index.js';
import { ApiException } from '../../common/errors/api-exception.js';
const eventDept=alias(departments,'public_event_department');
@Injectable()
export class PublicTrackingService{
  constructor(private readonly database:DatabaseService){}
  async track(token:string){
    const raw=Buffer.from(token,'base64url');
    if(raw.length!==32||raw.toString('base64url')!==token)throw new ApiException('TRACKING_LINK_INVALID');
    const hash=createHash('sha256').update(raw).digest();
    return this.database.db.transaction(async tx=>{
      // A finite configured expiry is required before enabling citizen access.
      // Lock/update token atomically, so a revoked token cannot be reused.
      const [access]=await tx.update(citizenAccessTokens).set({lastUsedAt:sql`clock_timestamp()`,useCount:sql`${citizenAccessTokens.useCount}+1`}).where(and(eq(citizenAccessTokens.tokenHash,hash),eq(citizenAccessTokens.purpose,'TRACKING'),isNull(citizenAccessTokens.revokedAt),gt(citizenAccessTokens.expiresAt,sql`clock_timestamp()`))).returning({transactionId:citizenAccessTokens.transactionId,citizenId:citizenAccessTokens.citizenId});
      if(!access)throw new ApiException('TRACKING_LINK_INVALID');
      const [t]=await tx.select({trackingNo:transactions.trackingNo,typeName:transactionTypes.name,status:transactions.status,currentDepartmentName:departments.name,createdAt:transactions.createdAt,lastEventAt:transactions.lastEventAt,closedAt:transactions.closedAt}).from(transactions).innerJoin(transactionTypes,eq(transactionTypes.id,transactions.typeId)).leftJoin(departments,eq(departments.id,transactions.currentDepartmentId)).where(and(eq(transactions.id,access.transactionId),eq(transactions.citizenId,access.citizenId))).limit(1);
      if(!t)throw new ApiException('TRACKING_LINK_INVALID');
      // Explicit allowlist: no free-form notes, names, IDs, contact data, staff
      // actions/credentials, external location, or internal document metadata.
      const history=await tx.select({type:transactionEvents.type,status:transactionEvents.toStatus,occurredAt:transactionEvents.occurredAt,departmentName:eventDept.name}).from(transactionEvents).leftJoin(eventDept,eq(eventDept.id,transactionEvents.toDepartmentId)).where(and(eq(transactionEvents.transactionId,access.transactionId),inArray(transactionEvents.type,['CREATED','TRANSFERRED','RECEIVED','STATUS_CHANGED','REOPENED','REDIRECTED','DOCUMENTS_REQUESTED','DOCUMENT_UPLOADED','DOCUMENT_REVIEWED','SENT_EXTERNAL','RETURNED_EXTERNAL']))).orderBy(desc(transactionEvents.id)).limit(101);
      const pending=await tx.select({title:requestedDocuments.titleSnapshot,mandatory:requestedDocuments.isMandatory,status:requestedDocuments.status}).from(requestedDocuments).innerJoin(documentRequests,eq(documentRequests.id,requestedDocuments.requestId)).where(and(eq(documentRequests.transactionId,access.transactionId),isNull(documentRequests.closedAt))).orderBy(asc(documentRequests.requestedAt),asc(requestedDocuments.id)).limit(101);
      return {...t,history:history.slice(0,100),historyTruncated:history.length>100,missingDocuments:pending.slice(0,100),missingTruncated:pending.length>100};
    });
  }
}
