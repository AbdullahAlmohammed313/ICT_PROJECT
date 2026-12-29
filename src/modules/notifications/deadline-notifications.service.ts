import { Injectable,Logger,OnModuleInit,OnModuleDestroy } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { transactions } from '../../database/schema/index.js';
import { databaseNow,transactionTimeExpressions } from '../transactions/transaction-time-sql.js';
@Injectable()
export class DeadlineNotificationsService implements OnModuleInit,OnModuleDestroy{
 private readonly logger=new Logger(DeadlineNotificationsService.name);
 private timer?:ReturnType<typeof setInterval>;
 private running=false;
 constructor(private readonly database:DatabaseService){}
 onModuleInit(){this.timer=setInterval(()=>void this.scan(),60000);this.timer.unref();void this.scan()}
 onModuleDestroy(){clearInterval(this.timer)}
 async scan(){
  if(this.running)return;
  this.running=true;
  try{
   await this.database.db.transaction(async tx=>{
    const lock=await tx.execute<{locked:boolean}>(sql`select pg_try_advisory_xact_lock(873202602) as locked`);
    if(!lock.rows[0]?.locked)return;
    const {administrativeSeconds}=transactionTimeExpressions(databaseNow);
    const result=await tx.execute<{recipient:string}>(sql`
      with candidates as (
        select ${transactions.id} as id,${transactions.trackingNo} as tracking,
        ${administrativeSeconds} as elapsed,${transactions.targetDays}*86400 as target,
        ${transactions.currentUserId} as holder,d.head_user_id as head
        from transactions left join departments d on d.id=transactions.current_department_id
        where transactions.status not in ('COMPLETED','REJECTED','CANCELLED')
      ), pending as (
        select distinct c.id,c.tracking,r.recipient,
        case when c.elapsed>c.target then 'transaction.overdue' else 'transaction.deadline_warning' end as kind
        from candidates c cross join lateral (values (coalesce(c.holder,c.head)),(case when c.elapsed>c.target then c.head else null end)) r(recipient)
        join users u on u.id=r.recipient and not u.banned
        where c.elapsed>=c.target*0.8 and c.target>0
        union
        select t.id,t.tracking_no,coalesce(t.current_user_id,d.head_user_id),'transaction.receipt_delayed:'||e.id::text
        from transactions t left join departments d on d.id=t.current_department_id
        join lateral (select id,occurred_at from transaction_events where transaction_id=t.id and type in ('TRANSFERRED','REDIRECTED','ASSIGNED') order by id desc limit 1) e on true
        join users u on u.id=coalesce(t.current_user_id,d.head_user_id) and not u.banned
        where t.status='TRANSFERRED' and e.occurred_at<=clock_timestamp()-interval '24 hours'
      ), inserted as (
        insert into notifications(recipient_user_id,type,transaction_id,event_id,payload,dedupe_key)
        select recipient,split_part(kind,':',1),id,nullif(split_part(kind,':',2),'')::bigint,jsonb_build_object('trackingNo',tracking),case when strpos(kind,':')>0 then kind||':'||recipient::text else kind||':'||id::text||':'||recipient::text end
        from pending on conflict(dedupe_key) do nothing returning recipient_user_id
      ) select distinct recipient_user_id::text as recipient from inserted
    `);
    for(const row of result.rows)await tx.execute(sql`select pg_notify('masar_staff_updates', ${row.recipient})`);
   });
  }catch{this.logger.warn('Deadline notification scan failed')}finally{this.running=false}
 }
}