import { Injectable,NotFoundException } from '@nestjs/common';
import { and,eq,inArray,sql } from 'drizzle-orm';
import { randomBytes,createHash } from 'node:crypto';
import { DatabaseService } from '../../database/database.service.js';
import { rawTimestamp } from '../../database/raw-timestamp.js';
import { assignments,auditLogs,citizenAccessTokens,citizens,dailyTransactionCounters,departments,departmentVisits,directorates,settings,statusIntervals,trackingCounters,transactionEvents,transactions,transactionTypes } from '../../database/schema/index.js';
import { lockAdmin } from '../../common/auth/admin-transaction.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { databaseConflict } from '../../common/errors/database-conflict.js';
import type { CreateTransactionDto } from './dto/create-transaction.dto.js';
import { loadTransactionActor } from './transaction-actor.js';
import { eligibleRecipient } from './transaction-recipient.js';
import { detailQuery } from './transaction-read.service.js';
import { createTransactionNotification } from '../notifications/notification-writer.js';

@Injectable()
export class TransactionCreateService{
  constructor(private readonly database:DatabaseService){}
  async create(actor:StaffPrincipal,dto:CreateTransactionDto){
    try{return await this.database.db.transaction(async tx=>{
      // Same lock as org/RBAC mutations; no partially updated placement or permissions.
      await lockAdmin(tx,actor,'transaction.create');
      const live=await loadTransactionActor(tx,actor);
      const staff={dept:live.departmentId,role:live.roleCode};
      const source=await tx.select({id:departments.id}).from(departments).innerJoin(directorates,eq(departments.directorateId,directorates.id)).where(and(eq(departments.isSingleWindow,true),eq(departments.isActive,true),eq(directorates.isActive,true))).limit(1);
      if(!source.length||!(staff.role==='ADMIN'||staff.dept===source[0].id))throw new ApiException('REGISTRATION_WINDOW_REQUIRED');
      const sourceId=source[0].id;
      const ids=[dto.citizenId,...(dto.submitterCitizenId?[dto.submitterCitizenId]:[])];
      if(new Set(ids).size!==ids.length)throw new ApiException('INVALID_SUBMITTER');
      const people=await tx.select({id:citizens.id}).from(citizens).where(inArray(citizens.id,ids));
      if(people.length!==ids.length)throw new NotFoundException();
      const [type]=await tx.select({id:transactionTypes.id,target:transactionTypes.targetDays,department:transactionTypes.initialDepartmentId,head:departments.headUserId,active:transactionTypes.isActive,deptActive:departments.isActive,dirActive:directorates.isActive}).from(transactionTypes).innerJoin(departments,eq(transactionTypes.initialDepartmentId,departments.id)).innerJoin(directorates,eq(departments.directorateId,directorates.id)).where(eq(transactionTypes.id,dto.typeId)).limit(1);
      if(!type?.active||!type.deptActive||!type.dirActive)throw new ApiException('INACTIVE_DESTINATION');
      const targetUser=dto.initialAssigneeId??type.head;
      if(!targetUser)throw new ApiException('INVALID_DEPARTMENT_HEAD');
      if(!await eligibleRecipient(tx,type.department,targetUser,!dto.initialAssigneeId))throw new ApiException('INACTIVE_DESTINATION');
      const policy=await tx.select().from(settings).where(inArray(settings.key,['daily_limit.per_owner','daily_limit.per_submitter','access_token.tracking_ttl_days']));
      const setting=(key:string)=>policy.find(s=>s.key===key)?.value;
      const positive=(key:string)=>{const v=setting(key);if(typeof v!=='number'||!Number.isSafeInteger(v)||v<1||v>1000000)throw new ApiException('DAILY_POLICY_REQUIRED');return v;};
      const ttl=setting('access_token.tracking_ttl_days');
      if(typeof ttl!=='number'||!Number.isSafeInteger(ttl)||ttl<1||ttl>3650)throw new ApiException('TRACKING_POLICY_REQUIRED');
      const ownerLimit=positive('daily_limit.per_owner');
      const submitterLimit=dto.submitterCitizenId?positive('daily_limit.per_submitter'):null;
      const time=await tx.execute<{at:string;year:number;day:string}>(sql`select t as at, extract(year from t at time zone 'Asia/Damascus')::int as year, (t at time zone 'Asia/Damascus')::date::text as day from (select date_trunc('milliseconds',clock_timestamp()) t) c`);
      const {year,day}=time.rows[0],at=rawTimestamp(time.rows[0].at);
      const counters=[{citizenId:dto.citizenId,role:'OWNER' as const,limit:ownerLimit},...(dto.submitterCitizenId&&submitterLimit!==null?[{citizenId:dto.submitterCitizenId,role:'SUBMITTER' as const,limit:submitterLimit}]:[])].sort((a,b)=>(a.citizenId+a.role).localeCompare(b.citizenId+b.role));
      let exceeded=false;
      for(const c of counters){
        const [row]=await tx.insert(dailyTransactionCounters).values({citizenId:c.citizenId,localDate:day,role:c.role,count:1}).onConflictDoUpdate({target:[dailyTransactionCounters.citizenId,dailyTransactionCounters.localDate,dailyTransactionCounters.role],set:{count:sql`${dailyTransactionCounters.count}+1`}}).returning({count:dailyTransactionCounters.count});
        // Fail closed on counter drift instead of silently permitting extra registrations.
        const person=c.role==='OWNER'?transactions.citizenId:transactions.submitterCitizenId;
        const {rows:[{actual}]}=await tx.execute<{actual:number}>(sql`select count(*)::integer as actual from transactions where ${person}=${c.citizenId}::uuid and ${transactions.createdAt}>=(${day}::date::timestamp at time zone 'Asia/Damascus') and ${transactions.createdAt}<((${day}::date+1)::timestamp at time zone 'Asia/Damascus')`);
        if(row.count!==actual+1)throw new ApiException('DAILY_COUNTER_INCONSISTENT');
        if(row.count>c.limit)exceeded=true;
      }
      const reason=dto.limitOverrideReason?.trim()||null;
      if(exceeded&&!reason)throw new ApiException('DAILY_LIMIT_REACHED');
      if(reason){if(!exceeded)throw new ApiException('OVERRIDE_NOT_REQUIRED');await lockAdmin(tx,actor,'daily_limit.override');}
      await lockAdmin(tx,actor,'access_token.issue');
      const [seq]=await tx.insert(trackingCounters).values({year,lastValue:1}).onConflictDoUpdate({target:trackingCounters.year,set:{lastValue:sql`${trackingCounters.lastValue}+1`}}).returning({value:trackingCounters.lastValue});
      const trackingNo='HMS-'+year+'-'+String(seq.value).padStart(6,'0');
      const [row]=await tx.insert(transactions).values({trackingNo,citizenId:dto.citizenId,submitterCitizenId:dto.submitterCitizenId??null,typeId:dto.typeId,subject:dto.subject,description:dto.description??null,targetDays:type.target,status:'TRANSFERRED',currentDepartmentId:type.department,currentUserId:dto.initialAssigneeId??null,lastEventAt:at,createdAt:at,createdBy:actor.id,createdDepartmentId:sourceId,limitOverrideBy:reason?actor.id:null,limitOverrideReason:reason}).returning({id:transactions.id});
      const common={transactionId:row.id,actorType:'USER' as const,actorUserId:actor.id,actorDepartmentId:staff.dept,occurredAt:at};
      const [created]=await tx.insert(transactionEvents).values({...common,type:'CREATED',toStatus:'NEW'}).returning({id:transactionEvents.id});
      const [transferred]=await tx.insert(transactionEvents).values({...common,type:'TRANSFERRED',fromStatus:'NEW',toStatus:'TRANSFERRED',fromDepartmentId:sourceId,toDepartmentId:type.department,toUserId:dto.initialAssigneeId??null}).returning({id:transactionEvents.id});
      await createTransactionNotification(tx,{recipientUserId:dto.initialAssigneeId??type.head,type:dto.initialAssigneeId?'transaction.assigned':'transaction.awaiting_assignment',transactionId:row.id,eventId:transferred.id,trackingNo});
      await tx.insert(statusIntervals).values([{transactionId:row.id,status:'NEW',startedAt:at,endedAt:at,startEventId:created.id,endEventId:transferred.id},{transactionId:row.id,status:'TRANSFERRED',startedAt:at,startEventId:transferred.id}]);
      const [visit]=await tx.insert(departmentVisits).values({transactionId:row.id,departmentId:type.department,arrivedAt:at,arrivalEventId:transferred.id}).returning({id:departmentVisits.id});
      if(dto.initialAssigneeId)await tx.insert(assignments).values({transactionId:row.id,visitId:visit.id,userId:dto.initialAssigneeId,assignedAt:at,assignEventId:transferred.id});
      if(reason)await tx.insert(transactionEvents).values({...common,type:'LIMIT_OVERRIDDEN',note:reason});
      const raw=randomBytes(32);
      const expiresAt=new Date(at.getTime()+ttl*86400000);
      await tx.insert(citizenAccessTokens).values({purpose:'TRACKING',transactionId:row.id,citizenId:dto.citizenId,tokenHash:createHash('sha256').update(raw).digest(),issuedBy:actor.id,issuedAt:at,expiresAt});
      await tx.insert(transactionEvents).values({...common,type:'ACCESS_TOKEN_ISSUED'});
      await tx.insert(auditLogs).values({actorId:actor.id,action:'transaction.create',entityType:'transaction',entityId:row.id});
      const [detail]=await detailQuery(tx,row.id);
      return {transaction:detail,receipt:{trackingToken:raw.toString('base64url'),expiresAt}};
    });}catch(e){databaseConflict(e)}
  }
}
