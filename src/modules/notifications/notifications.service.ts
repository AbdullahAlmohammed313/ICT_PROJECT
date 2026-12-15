import { loadTransactionActor } from '../transactions/transaction-actor.js';
import { Injectable,NotFoundException } from '@nestjs/common';
import { and,count,desc,eq,isNull,or,sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { notifications,transactions } from '../../database/schema/index.js';
import { transactionReadScope } from '../../common/auth/scope.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { paginated } from '../../common/http/api-response.js';
import type { NotificationQueryDto } from './dto/notification-query.dto.js';
// Recheck read scope on every request, including after role or department changes.
const visibleScope=(a:StaffPrincipal)=>a.permissions.some(g=>g.code==='transaction.view')
  ? or(isNull(notifications.transactionId),sql`exists (select 1 from ${transactions} where ${transactions.id}=${notifications.transactionId} and ${transactionReadScope(a)})`)
  : isNull(notifications.transactionId);
const safePayload=(value:unknown)=>{const p=value&&typeof value==='object'?value as Record<string,unknown>:{};return {trackingNo:typeof p.trackingNo==='string'?p.trackingNo:null}};
@Injectable()
export class NotificationsService{
  constructor(private readonly db:DatabaseService){}
  async list(a:StaffPrincipal,q:NotificationQueryDto){
    return this.db.db.transaction(async tx=>{
      a=await loadTransactionActor(tx,a);
      const where=and(eq(notifications.recipientUserId,a.id),q.unreadOnly?isNull(notifications.readAt):undefined,visibleScope(a));
      const [{total}]=await tx.select({total:count()}).from(notifications).where(where);
      const rows=await tx.select({id:notifications.id,type:notifications.type,transactionId:notifications.transactionId,eventId:notifications.eventId,payload:notifications.payload,createdAt:notifications.createdAt,readAt:notifications.readAt}).from(notifications).where(where).orderBy(desc(notifications.createdAt),desc(notifications.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(rows.map(r=>({...r,payload:safePayload(r.payload)})),q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async unreadCount(a:StaffPrincipal){
    return this.db.db.transaction(async tx=>{
    a=await loadTransactionActor(tx,a);
    const [{total}]=await tx.select({total:count()}).from(notifications).where(and(eq(notifications.recipientUserId,a.id),isNull(notifications.readAt),visibleScope(a)));
    return {unreadCount:total};
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async markRead(a:StaffPrincipal,id:string){
    return this.db.db.transaction(async tx=>{
    await tx.execute(sql`select pg_advisory_xact_lock(873202601)`);
    a=await loadTransactionActor(tx,a);
    const [updated]=await tx.update(notifications).set({readAt:sql`greatest(clock_timestamp(),${notifications.createdAt})`}).where(and(eq(notifications.id,id),eq(notifications.recipientUserId,a.id),isNull(notifications.readAt),visibleScope(a))).returning({id:notifications.id,readAt:notifications.readAt});
    if(updated){await tx.execute(sql`select pg_notify('masar_staff_updates', ${a.id})`);return updated;}
    const [existing]=await tx.select({id:notifications.id,readAt:notifications.readAt}).from(notifications).where(and(eq(notifications.id,id),eq(notifications.recipientUserId,a.id),visibleScope(a))).limit(1);
    if(!existing)throw new NotFoundException();
    return existing;
    });
  }
  async markAllRead(a:StaffPrincipal){
    return this.db.db.transaction(async tx=>{
    await tx.execute(sql`select pg_advisory_xact_lock(873202601)`);
    a=await loadTransactionActor(tx,a);
    const rows=await tx.update(notifications).set({readAt:sql`greatest(clock_timestamp(),${notifications.createdAt})`}).where(and(eq(notifications.recipientUserId,a.id),isNull(notifications.readAt),visibleScope(a))).returning({id:notifications.id});
    if(rows.length)await tx.execute(sql`select pg_notify('masar_staff_updates', ${a.id})`);
    return {updatedCount:rows.length};
    });
  }
}