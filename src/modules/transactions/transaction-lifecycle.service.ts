import { ForbiddenException,Injectable,NotFoundException } from '@nestjs/common';
import { and,asc,eq,isNull,sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { rawTimestamp } from '../../database/raw-timestamp.js';
import { assignments,auditLogs,departments,departmentVisits,directorates,documentRequests,roles,statusIntervals,transactionEvents,transactions,users } from '../../database/schema/index.js';
import type { TransactionStatus,TransactionEventType } from '../../database/schema/enums.js';
import type { AdminTx } from '../../common/auth/admin-transaction.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { transactionReadScope } from '../../common/auth/scope.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { databaseConflict } from '../../common/errors/database-conflict.js';
import { loadTransactionActor } from './transaction-actor.js';
import { eligibleRecipient,assignedRecipientPredicate } from './transaction-recipient.js';
import { detailQuery } from './transaction-read.service.js';
import { createTransactionNotification } from '../notifications/notification-writer.js';
import type { VersionDto } from './dto/transaction-command.dto.js';
export const actionPermissions={
  receive:'transaction.receive',assign:'transaction.assign',redirect:'transaction.redirect','finish-and-transfer':'transaction.transfer',return:'transaction.transfer','wait-citizen':'transaction.change_status',resume:'transaction.change_status',close:'transaction.complete',reject:'transaction.reject',cancel:'transaction.cancel',reopen:'transaction.reopen',notes:'transaction.add_note'
} as const;
export type Action=keyof typeof actionPermissions;
type Row=typeof transactions.$inferSelect;
type Input=VersionDto & {note?:string|null;userId?:string|null;departmentId?:string|null;reason?:string};
const closed=(s:TransactionStatus)=>['COMPLETED','REJECTED','CANCELLED'].includes(s);
const processing=(s:TransactionStatus)=>s==='IN_PROGRESS'||s==='REOPENED_REVIEW';
const invalid=()=>{throw new ApiException('INVALID_TRANSITION')};
@Injectable()
export class TransactionLifecycleService{
  constructor(private readonly database:DatabaseService){}
  private async authorize(tx:AdminTx,a:StaffPrincipal,t:Row,action:Action){
    const grant=a.permissions.find(g=>g.code===actionPermissions[action]);
    if(!grant)throw new ForbiddenException();
    const deptId=action==='reopen'?t.closedDepartmentId:t.currentDepartmentId;
    const [dept]=deptId?await tx.select().from(departments).where(eq(departments.id,deptId)).limit(1):[];
    const self=t.currentUserId===a.id;
    const head=!!dept&&dept.headUserId===a.id;
    const scoped=grant.scope==='ALL'||(grant.scope==='OWN'&&(self||(action==='receive'&&!t.currentUserId&&head)))||(grant.scope==='DEPARTMENT'&&deptId===a.departmentId&&!!deptId)||(grant.scope==='DIRECTORATE'&&!!dept&&dept.directorateId===a.directorateId);
    if(!scoped)throw new ForbiddenException();
    switch(action){
      case 'receive':if(t.status!=='TRANSFERRED'||!(self||(!t.currentUserId&&head)))invalid();break;
      case 'assign':if(t.status!=='TRANSFERRED'||t.currentUserId||!(head||grant.scope==='ALL'))invalid();break;
      case 'redirect':if(!['TRANSFERRED','IN_PROGRESS'].includes(t.status)||!['ALL','DIRECTORATE'].includes(grant.scope))invalid();break;
      case 'wait-citizen':if(t.status!=='IN_PROGRESS'||!self)invalid();break;
      case 'return':if(dept?.isSingleWindow)invalid();
      // fall through: returning is a transfer by the holder.
      case 'finish-and-transfer':case 'reject':
        if(!processing(t.status)||!self)invalid();break;
      case 'resume':if(!['WAITING_CITIZEN','REOPENED_REVIEW'].includes(t.status)||!self)invalid();break;
      case 'close':if(!processing(t.status)||!self||!dept?.isSingleWindow)invalid();break;
      case 'cancel':if(closed(t.status)||t.status==='AT_EXTERNAL'||grant.scope!=='ALL')invalid();break;
      case 'reopen':if(!closed(t.status)||!['ALL','DIRECTORATE','DEPARTMENT'].includes(grant.scope))invalid();break;
      case 'notes':if(closed(t.status)||(!self&&grant.scope!=='ALL'))invalid();break;
    }
    if(['resume','close','reject','cancel','finish-and-transfer','return','redirect'].includes(action)){
      const [request]=await tx.select({id:documentRequests.id}).from(documentRequests).where(and(eq(documentRequests.transactionId,t.id),isNull(documentRequests.closedAt))).limit(1);
      if(request)throw new ApiException('OPEN_DOCUMENT_REQUEST');
    }
  }
  private async destination(tx:AdminTx,departmentId:string,userId?:string|null,headRequired=false){
    const [d]=await tx.select({id:departments.id,head:departments.headUserId,directorate:departments.directorateId}).from(departments).innerJoin(directorates,eq(departments.directorateId,directorates.id)).where(and(eq(departments.id,departmentId),eq(departments.isActive,true),eq(directorates.isActive,true))).limit(1);
    if(!d)throw new ApiException('INACTIVE_DESTINATION');
    const target=userId??d.head;
    if(!target)throw new ApiException('INVALID_DEPARTMENT_HEAD');
    if(!await eligibleRecipient(tx,departmentId,target,!userId&&!headRequired))throw new ApiException('INACTIVE_DESTINATION');
    return {...d,userId:headRequired?target:userId??null};
  }
  async available(actor:StaffPrincipal,id:string){
    return this.database.db.transaction(async tx=>{
      const live=await loadTransactionActor(tx,actor);
      const [t]=await tx.select().from(transactions).where(and(eq(transactions.id,id),transactionReadScope(live))).limit(1);
      if(!t)throw new NotFoundException();
      const result:Action[]=[];
      for(const action of Object.keys(actionPermissions) as Action[]){
        try{await this.authorize(tx,live,t,action);result.push(action)}
        catch(e){if(!(e instanceof ForbiddenException)&&!(e instanceof ApiException))throw e}
      }
      return result;
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async run(actor:StaffPrincipal,id:string,action:Action,input:Input){
    try{return await this.database.db.transaction(async tx=>{
      await tx.execute(sql`select pg_advisory_xact_lock(873202601)`);
      const a=await loadTransactionActor(tx,actor);
      const [t]=await tx.select().from(transactions).where(and(eq(transactions.id,id),transactionReadScope(a))).for('update');
      if(!t)throw new NotFoundException();
      await this.authorize(tx,a,t,action);
      if(new Date(input.expectedLastEventAt).getTime()!==t.lastEventAt.getTime())throw new ApiException('STALE_TRANSACTION');
      // Strictly monotonic millisecond version, including commands in the same clock tick.
      const result=await tx.execute<{at:string}>(sql`select greatest(date_trunc('milliseconds',clock_timestamp()),date_trunc('milliseconds',(select last_event_at from transactions where id=${id}))+interval '1 millisecond') as at`);
      const at=rawTimestamp(result.rows[0].at);
      const event=async(type:TransactionEventType,toStatus:TransactionStatus|null,note:string|null=null,toDept:string|null=null,toUser:string|null=null)=>{
        const [e]=await tx.insert(transactionEvents).values({transactionId:id,type,actorType:'USER',actorUserId:a.id,actorDepartmentId:a.departmentId,occurredAt:at,fromStatus:toStatus?t.status:null,toStatus,fromDepartmentId:t.currentDepartmentId,fromUserId:t.currentUserId,toDepartmentId:toDept,toUserId:toUser,note}).returning({id:transactionEvents.id});return e.id;
      };
      const switchStatus=async(status:TransactionStatus,e:number)=>{
        if(status===t.status)return;
        await tx.update(statusIntervals).set({endedAt:at,endEventId:e}).where(and(eq(statusIntervals.transactionId,id),isNull(statusIntervals.endedAt)));
        await tx.insert(statusIntervals).values({transactionId:id,status,startedAt:at,startEventId:e});
      };
      const endAssignment=async(e:number)=>{await tx.update(assignments).set({endedAt:at,endEventId:e}).where(and(eq(assignments.transactionId,id),isNull(assignments.endedAt)))};
      const endVisit=async(e:number)=>{await tx.update(departmentVisits).set({leftAt:at,departureEventId:e}).where(and(eq(departmentVisits.transactionId,id),isNull(departmentVisits.leftAt)))};
      const visit=async(dept:string,e:number)=>{await tx.insert(departmentVisits).values({transactionId:id,departmentId:dept,arrivedAt:at,arrivalEventId:e})};
      const assign=async(user:string,e:number,received=false)=>{
        const [v]=await tx.select({id:departmentVisits.id}).from(departmentVisits).where(and(eq(departmentVisits.transactionId,id),isNull(departmentVisits.leftAt))).limit(1);
        await tx.insert(assignments).values({transactionId:id,visitId:v.id,userId:user,assignedAt:at,assignEventId:e,receivedAt:received?at:null,receiveEventId:received?e:null});
      };
      const notify=async(recipient:string|null|undefined,type:string,eventId:number)=>{
        if(recipient&&recipient!==a.id)await createTransactionNotification(tx,{recipientUserId:recipient,type,transactionId:id,eventId,trackingNo:t.trackingNo});
      };
      const note=input.note??null;
      let patch:Partial<typeof transactions.$inferInsert>={lastEventAt:at,updatedAt:at};
      if(action==='receive'){
        const e=await event('RECEIVED','IN_PROGRESS',note,t.currentDepartmentId,a.id);
        if(t.currentUserId)await tx.update(assignments).set({receivedAt:at,receiveEventId:e}).where(and(eq(assignments.transactionId,id),isNull(assignments.endedAt)));
        else await assign(a.id,e,true);
        const [sender]=await tx.select({id:transactionEvents.actorUserId}).from(transactionEvents).where(and(eq(transactionEvents.transactionId,id),sql`${transactionEvents.type} in ('TRANSFERRED','REDIRECTED','ASSIGNED')`)).orderBy(sql`${transactionEvents.id} desc`).limit(1);
        await notify(sender?.id,'transaction.received',e);
        await switchStatus('IN_PROGRESS',e);patch={...patch,status:'IN_PROGRESS',currentUserId:a.id};
      }else if(action==='assign'){
        const dest=await this.destination(tx,t.currentDepartmentId!,input.userId!);
        const e=await event('ASSIGNED','TRANSFERRED',note,dest.id,dest.userId);
        await createTransactionNotification(tx,{recipientUserId:dest.userId,type:'transaction.assigned',transactionId:id,eventId:e,trackingNo:t.trackingNo});
        await assign(dest.userId!,e);patch={...patch,currentUserId:dest.userId};
      }else if(['redirect','finish-and-transfer','return'].includes(action)){
        let dept=input.departmentId??undefined;
        if(action==='return'){const [window]=await tx.select({id:departments.id}).from(departments).innerJoin(directorates,eq(departments.directorateId,directorates.id)).where(and(eq(departments.isSingleWindow,true),eq(departments.isActive,true),eq(directorates.isActive,true))).limit(1);dept=window?.id}
        if(!dept)throw new ApiException('INACTIVE_DESTINATION');
        if(action==='return'&&dept===t.currentDepartmentId)invalid();
        if(action==='redirect'&&!note?.trim())throw new ApiException('REASON_REQUIRED');
        const dest=await this.destination(tx,dept,action==='return'?null:input.userId);
        if(action==='redirect'&&a.permissions.find(g=>g.code===actionPermissions.redirect)?.scope==='DIRECTORATE'&&dest.directorate!==a.directorateId)throw new ForbiddenException();
        if(dest.id===t.currentDepartmentId&&dest.userId===t.currentUserId)invalid();
        const e=await event(action==='redirect'?'REDIRECTED':'TRANSFERRED','TRANSFERRED',note,dest.id,dest.userId);
        await createTransactionNotification(tx,{recipientUserId:dest.userId??dest.head,type:action==='return'?'transaction.returned':dest.userId?'transaction.transferred':'transaction.awaiting_assignment',transactionId:id,eventId:e,trackingNo:t.trackingNo});
        await endAssignment(e);
        if(dest.id!==t.currentDepartmentId){await endVisit(e);await visit(dest.id,e)}
        if(dest.userId)await assign(dest.userId,e);
        await switchStatus('TRANSFERRED',e);patch={...patch,status:'TRANSFERRED',currentDepartmentId:dest.id,currentUserId:dest.userId};
      }else if(action==='reopen'){
        if(input.departmentId&&input.departmentId!==t.closedDepartmentId){
          let priorAvailable=false;
          try{await this.destination(tx,t.closedDepartmentId!,null,true);priorAvailable=true}catch(e){if(!(e instanceof ApiException))throw e}
          if(priorAvailable)throw new ApiException('REOPEN_ORIGINAL_DEPARTMENT');
        }
        const dest=await this.destination(tx,input.departmentId??t.closedDepartmentId!,null,true);
        const scope=a.permissions.find(g=>g.code===actionPermissions.reopen)!.scope;
        if((scope==='DEPARTMENT'&&dest.id!==a.departmentId)||(scope==='DIRECTORATE'&&dest.directorate!==a.directorateId))throw new ForbiddenException();
        const e=await event('REOPENED','REOPENED_REVIEW',input.reason!,dest.id,dest.userId);
        await createTransactionNotification(tx,{recipientUserId:dest.userId??dest.head,type:'transaction.reopened',transactionId:id,eventId:e,trackingNo:t.trackingNo});
        await visit(dest.id,e);await assign(dest.userId!,e,true);await switchStatus('REOPENED_REVIEW',e);
        patch={...patch,status:'REOPENED_REVIEW',currentDepartmentId:dest.id,currentUserId:dest.userId,closedAt:null,closedBy:null,closedDepartmentId:null,closeReason:null,reopenCount:t.reopenCount+1};
      }else if(action==='notes'){const e=await event('NOTE_ADDED',null,input.note!);await notify(t.currentUserId,'transaction.note_added',e)}
      else{
        const status:TransactionStatus=action==='wait-citizen'?'WAITING_CITIZEN':action==='resume'?'IN_PROGRESS':action==='close'?'COMPLETED':action==='reject'?'REJECTED':'CANCELLED';
        const reason=input.reason??note;
        const e=await event('STATUS_CHANGED',status,reason);
        await switchStatus(status,e);patch={...patch,status};
        if(closed(status)){
          const [head]=t.currentDepartmentId?await tx.select({id:departments.headUserId}).from(departments).where(eq(departments.id,t.currentDepartmentId)).limit(1):[];
          const kind=status==='COMPLETED'?'transaction.completed':status==='REJECTED'?'transaction.rejected':'transaction.cancelled';
          for(const recipient of new Set([t.createdBy,head?.id,t.currentUserId]))await notify(recipient,kind,e);
          await endAssignment(e);await endVisit(e);patch={...patch,currentDepartmentId:null,currentUserId:null,closedAt:at,closedBy:a.id,closedDepartmentId:t.currentDepartmentId,closeReason:status==='COMPLETED'?null:reason}}
      }
      await tx.update(transactions).set(patch).where(eq(transactions.id,id));
      for(const recipient of new Set([a.id,t.currentUserId,patch.currentUserId]))if(recipient)await tx.execute(sql`select pg_notify('masar_staff_updates', ${recipient})`);
      await tx.insert(auditLogs).values({actorId:a.id,action:'transaction.'+action,entityType:'transaction',entityId:id});
      const [detail]=await detailQuery(tx,id);
      return detail;
    });}catch(e){databaseConflict(e)}
  }
  async assignees(actor:StaffPrincipal,id:string,departmentId:string,requestedAction?:'assign'|'redirect'|'finish-and-transfer'){
    return this.database.db.transaction(async tx=>{
      const live=await loadTransactionActor(tx,actor);
      const [t]=await tx.select().from(transactions).where(and(eq(transactions.id,id),transactionReadScope(live))).limit(1);
      if(!t)throw new NotFoundException();
      const allowed=await Promise.all((['assign','redirect','finish-and-transfer'] as Action[]).filter(a=>!requestedAction||a===requestedAction).map(async action=>{try{await this.authorize(tx,live,t,action);return action}catch(e){if(e instanceof ForbiddenException||e instanceof ApiException)return null;throw e}}));
      const [destination]=await tx.select({directorateId:departments.directorateId}).from(departments).where(eq(departments.id,departmentId)).limit(1);
      const redirectScope=live.permissions.find(g=>g.code===actionPermissions.redirect)?.scope;
      if(!destination||!allowed.some(a=>a==='finish-and-transfer'||(a==='assign'&&departmentId===t.currentDepartmentId)||(a==='redirect'&&(redirectScope==='ALL'||destination.directorateId===live.directorateId))))throw new ForbiddenException();
      return tx.select({id:users.id,name:users.name,departmentId:users.departmentId}).from(users).innerJoin(roles,eq(users.role,roles.code)).innerJoin(departments,eq(users.departmentId,departments.id)).innerJoin(directorates,eq(departments.directorateId,directorates.id)).where(and(eq(users.departmentId,departmentId),eq(users.banned,false),eq(roles.isActive,true),eq(departments.isActive,true),eq(directorates.isActive,true),assignedRecipientPredicate())).orderBy(asc(users.name),asc(users.id)).limit(100);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
}