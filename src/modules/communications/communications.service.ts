import { ForbiddenException,Injectable,NotFoundException } from '@nestjs/common';
import { and,count,desc,eq,sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../../database/database.service.js';
import { rawTimestamp } from '../../database/raw-timestamp.js';
import { auditLogs,citizens,communications,transactionEvents,transactions,users } from '../../database/schema/index.js';
import { communicationChannel } from '../../database/schema/enums.js';
import { transactionCurrentScope,transactionReadScope } from '../../common/auth/scope.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import type { PageQueryDto } from '../../common/http/page-query.dto.js';
import { paginated } from '../../common/http/api-response.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { databaseConflict } from '../../common/errors/database-conflict.js';
import { loadTransactionActor } from '../transactions/transaction-actor.js';
import type { CreateCommunicationDto } from './dto/create-communication.dto.js';
type CommunicationChannel=typeof communicationChannel.enumValues[number];
const validOutcomes:Record<CommunicationChannel,readonly string[]>={
  PHONE:['REACHED','NO_ANSWER','WRONG_NUMBER','OTHER'],
  WHATSAPP:['WHATSAPP_OPENED','MESSAGE_SENT','NO_ANSWER','WRONG_NUMBER','OTHER'],
  SMS:['MESSAGE_SENT','WRONG_NUMBER','OTHER'],
  IN_PERSON:['REACHED','NO_ANSWER','OTHER'],
  OTHER:['REACHED','NO_ANSWER','WRONG_NUMBER','MESSAGE_SENT','OTHER'],
};
@Injectable()
export class CommunicationsService{
  constructor(private readonly db:DatabaseService){}
  async list(a:StaffPrincipal,id:string,q:PageQueryDto){
    return this.db.db.transaction(async tx=>{
      a=await loadTransactionActor(tx,a);
      const [visible]=await tx.select({id:transactions.id}).from(transactions).where(and(eq(transactions.id,id),transactionReadScope(a))).limit(1);
      if(!visible)throw new NotFoundException();
      const [contactAccess]=a.permissions.some(g=>g.code==='communication.log')?await tx.select({id:transactions.id}).from(transactions).where(and(eq(transactions.id,id),transactionCurrentScope(a,'communication.log'))).limit(1):[];
      const showContact=!!contactAccess;
      const where=eq(communications.transactionId,id);
      const [{total}]=await tx.select({total:count()}).from(communications).where(where);
      const rows=await tx.select({id:communications.id,channel:communications.channel,outcome:communications.outcome,contactValue:communications.contactValue,note:communications.note,occurredAt:communications.occurredAt,actorName:users.name}).from(communications).innerJoin(users,eq(communications.actorUserId,users.id)).where(where).orderBy(desc(communications.occurredAt),desc(communications.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(rows.map(r=>({...r,contactValue:showContact?r.contactValue:null})),q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async actions(a:StaffPrincipal,id:string){
    return this.db.db.transaction(async tx=>{
      a=await loadTransactionActor(tx,a);
      const [r]=await tx.select({id:transactions.id,closedAt:transactions.closedAt,phone:citizens.phone,whatsappPhone:citizens.whatsappPhone}).from(transactions).innerJoin(citizens,eq(transactions.citizenId,citizens.id)).where(and(eq(transactions.id,id),transactionReadScope(a))).limit(1);
      if(!r)throw new NotFoundException();
      const hasGrant=a.permissions.some(g=>g.code==='communication.log');
      let canLog=false;
      if(hasGrant&&!r.closedAt){
        const [current]=await tx.select({id:transactions.id}).from(transactions).where(and(eq(transactions.id,id),transactionCurrentScope(a,'communication.log'))).limit(1);
        canLog=!!current;
      }
      return {canLog,contacts:{phone:canLog?r.phone:null,whatsapp:canLog?(r.whatsappPhone??r.phone):null}};
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async create(actor:StaffPrincipal,id:string,dto:CreateCommunicationDto){
    try{return await this.db.db.transaction(async tx=>{
      await tx.execute(sql`select pg_advisory_xact_lock(873202601)`);
      await tx.select({id:transactions.id}).from(transactions).where(eq(transactions.id,id)).for('update');
      const a=await loadTransactionActor(tx,actor);
      if(!a.permissions.some(g=>g.code==='communication.log'))throw new ForbiddenException();
      const [r]=await tx.select({status:transactions.status,closedAt:transactions.closedAt,phone:citizens.phone,whatsappPhone:citizens.whatsappPhone}).from(transactions).innerJoin(citizens,eq(transactions.citizenId,citizens.id)).where(and(eq(transactions.id,id),transactionReadScope(a),transactionCurrentScope(a,'communication.log'))).limit(1);
      if(!r)throw new NotFoundException();
      if(r.closedAt||['COMPLETED','REJECTED','CANCELLED'].includes(r.status))throw new ApiException('INVALID_TRANSITION');
      if(!validOutcomes[dto.channel].includes(dto.outcome))throw new ApiException('INVALID_COMMUNICATION_OUTCOME');
      const contactValue=dto.channel==='WHATSAPP'?(r.whatsappPhone??r.phone):['PHONE','SMS'].includes(dto.channel)?r.phone:null;
      const note=dto.note?.trim()||null,communicationId=randomUUID();
      const {rows:[{at:rawAt}]}=await tx.execute<{at:string}>(sql`select greatest(date_trunc('milliseconds',clock_timestamp()),date_trunc('milliseconds',(select last_event_at from transactions where id=${id}))+interval '1 millisecond') as at`);
      const at=rawTimestamp(rawAt);
      const [event]=await tx.insert(transactionEvents).values({transactionId:id,type:'COMMUNICATION_LOGGED',actorType:'USER',actorUserId:a.id,actorDepartmentId:a.departmentId,fromStatus:r.status,toStatus:r.status,occurredAt:at,details:{communicationId,channel:dto.channel,outcome:dto.outcome}}).returning({id:transactionEvents.id});
      await tx.insert(communications).values({id:communicationId,transactionId:id,actorUserId:a.id,channel:dto.channel,outcome:dto.outcome,contactValue,note,occurredAt:at,eventId:event.id});
      await tx.update(transactions).set({lastEventAt:at,updatedAt:at}).where(eq(transactions.id,id));
      await tx.insert(auditLogs).values({actorId:a.id,action:'communication.log',entityType:'communication',entityId:communicationId,after:{channel:dto.channel,outcome:dto.outcome,contactRecorded:Boolean(contactValue)}});
      return {id:communicationId,channel:dto.channel,outcome:dto.outcome,contactValue,note,occurredAt:at,actorName:a.name};
    });}catch(e){databaseConflict(e)}
  }
}
