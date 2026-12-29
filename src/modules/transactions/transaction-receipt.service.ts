import { Injectable,NotFoundException } from '@nestjs/common';
import { and,eq,isNull,sql } from 'drizzle-orm';
import { randomBytes,createHash } from 'node:crypto';
import { DatabaseService } from '../../database/database.service.js';
import { rawTimestamp } from '../../database/raw-timestamp.js';
import { auditLogs,citizenAccessTokens,settings,transactionEvents,transactions,users } from '../../database/schema/index.js';
import { lockAdmin } from '../../common/auth/admin-transaction.js';
import { transactionReadScope } from '../../common/auth/scope.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { databaseConflict } from '../../common/errors/database-conflict.js';
import { loadTransactionActor } from './transaction-actor.js';
import { detailQuery } from './transaction-read.service.js';
import type { CommandDto,ReasonCommandDto } from './dto/transaction-command.dto.js';
@Injectable()
export class TransactionReceiptService{
  constructor(private readonly database:DatabaseService){}
  async change(actor:StaffPrincipal,id:string,input:CommandDto|ReasonCommandDto,issue:boolean){
    try{return await this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'access_token.issue');
      const live=await loadTransactionActor(tx,actor);
      const [t]=await tx.select().from(transactions).where(and(eq(transactions.id,id),transactionReadScope(live))).for('update');
      if(!t)throw new NotFoundException();
      if(new Date(input.expectedLastEventAt).getTime()!==t.lastEventAt.getTime())throw new ApiException('STALE_TRANSACTION');
      const [staff]=await tx.select({dept:users.departmentId}).from(users).where(eq(users.id,actor.id)).limit(1);
      const {rows:[{at:rawAt}]}=await tx.execute<{at:string}>(sql`select greatest(date_trunc('milliseconds',clock_timestamp()),date_trunc('milliseconds',(select last_event_at from transactions where id=${id}))+interval '1 millisecond') as at`);
      const at=rawTimestamp(rawAt);
      const existing=await tx.update(citizenAccessTokens).set({revokedAt:at,revokedBy:actor.id}).where(and(eq(citizenAccessTokens.transactionId,id),eq(citizenAccessTokens.purpose,'TRACKING'),isNull(citizenAccessTokens.revokedAt))).returning({id:citizenAccessTokens.id});
      if(!issue&&!existing.length)throw new ApiException('NO_ACTIVE_TRACKING_TOKEN');
      const common={transactionId:id,actorType:'USER' as const,actorUserId:actor.id,actorDepartmentId:staff.dept,occurredAt:at};
      if(existing.length)await tx.insert(transactionEvents).values({...common,type:'ACCESS_TOKEN_REVOKED',note:'reason' in input?input.reason:input.note??null});
      let receipt:{trackingToken:string;expiresAt:Date|null}|null=null;
      if(issue){
        const [policy]=await tx.select({value:settings.value}).from(settings).where(eq(settings.key,'access_token.tracking_ttl_days')).limit(1);
        const ttl=policy?.value;
        if(typeof ttl!=='number'||!Number.isSafeInteger(ttl)||ttl<1||ttl>3650)throw new ApiException('TRACKING_POLICY_REQUIRED');
        const raw=randomBytes(32),expiresAt=new Date(at.getTime()+ttl*86400000);
        await tx.insert(citizenAccessTokens).values({purpose:'TRACKING',transactionId:id,citizenId:t.citizenId,tokenHash:createHash('sha256').update(raw).digest(),issuedBy:actor.id,issuedAt:at,expiresAt});
        await tx.insert(transactionEvents).values({...common,type:'ACCESS_TOKEN_ISSUED'});
        receipt={trackingToken:raw.toString('base64url'),expiresAt};
      }
      await tx.update(transactions).set({lastEventAt:at,updatedAt:at}).where(eq(transactions.id,id));
      await tx.insert(auditLogs).values({actorId:actor.id,action:issue?'transaction.receipt.reissue':'transaction.tracking.revoke',entityType:'transaction',entityId:id});
      const [transaction]=await detailQuery(tx,id);
      return {transaction,receipt};
    });}catch(e){databaseConflict(e)}
  }
}
