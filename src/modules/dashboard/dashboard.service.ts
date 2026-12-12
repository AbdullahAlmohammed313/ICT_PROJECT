import { Injectable,UnprocessableEntityException } from '@nestjs/common';
import { and,asc,count,countDistinct,desc,eq,gte,lt,notInArray,or,sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { departmentVisits,departments,transactionTypes,transactions } from '../../database/schema/index.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { transactionReadScope } from '../../common/auth/scope.js';
import type { DashboardQueryDto } from './dto/dashboard-query.dto.js';

const CLOSED=['COMPLETED','REJECTED','CANCELLED'] as const;
const TZ='Asia/Damascus';
const dateFormatter=new Intl.DateTimeFormat('en-US',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'});
function localDate(value:Date){
  const parts=Object.fromEntries(dateFormatter.formatToParts(value).map(p=>[p.type,p.value]));
  return parts.year+'-'+parts.month+'-'+parts.day;
}
function shiftDate(value:string,days:number){
  const date=new Date(value+'T00:00:00.000Z');date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10);
}
function validDate(value:string){const date=new Date(value+'T00:00:00.000Z');return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;}
@Injectable()
export class DashboardService{
  constructor(private readonly db:DatabaseService){}
  async summary(actor:StaffPrincipal,q:DashboardQueryDto){
    return this.db.db.transaction(async tx=>{
      const {rows:[{asOf}]}=await tx.execute<{asOf:Date}>(sql`select clock_timestamp() as "asOf"`);
      const today=localDate(asOf);
      const from=q.from??shiftDate(q.to??today,-29);
      const to=q.to??today;
      if(!validDate(from)||!validDate(to)||from>to||to>today||(Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000>365)throw new UnprocessableEntityException();
      const visible=transactionReadScope(actor,'dashboard.view');
      const notClosed=notInArray(transactions.status,[...CLOSED]);
      const dayStart=sql<Date>`(${today}::date::timestamp AT TIME ZONE 'Asia/Damascus')`;
      const dayEnd=sql<Date>`((${today}::date + 1)::timestamp AT TIME ZONE 'Asia/Damascus')`;
      const periodStart=sql<Date>`(${from}::date::timestamp AT TIME ZONE 'Asia/Damascus')`;
      const periodEnd=sql<Date>`((${to}::date + 1)::timestamp AT TIME ZONE 'Asia/Damascus')`;
      // Keep both clocks visible: active elapsed (elapsed minus prior closed intervals) and administrative time (active elapsed minus citizen-wait and external intervals). D1 still awaits formal approval.
      const endAt=sql<Date>`coalesce(${transactions.closedAt},${asOf})`;
      const activeElapsed=sql<number>`greatest(0,extract(epoch from (${endAt}-${transactions.createdAt}))::double precision - coalesce((select sum(greatest(0,extract(epoch from (least(si.ended_at,${endAt})-greatest(si.started_at,${transactions.createdAt})))::double precision)) from status_intervals si where si.transaction_id=${transactions.id} and si.status in ('COMPLETED','REJECTED','CANCELLED') and si.ended_at is not null and si.started_at<${endAt}),0))`;
      const excludedWait=sql<number>`coalesce((select sum(greatest(0,extract(epoch from (least(coalesce(si.ended_at,${endAt}),${endAt})-greatest(si.started_at,${transactions.createdAt})))::double precision)) from status_intervals si where si.transaction_id=${transactions.id} and si.status in ('WAITING_CITIZEN','AT_EXTERNAL') and si.started_at<${endAt}),0)`;
      const adminElapsed=sql<number>`greatest(0,${activeElapsed}-${excludedWait})`;
      const [totals]=await tx.select({
        incomingToday:count(sql`case when ${transactions.createdAt}>=${dayStart} and ${transactions.createdAt}<${dayEnd} then 1 end`),
        inProgress:count(sql`case when ${transactions.status}='IN_PROGRESS' then 1 end`),
        completedToday:count(sql`case when ${transactions.status}='COMPLETED' and ${transactions.closedAt}>=${dayStart} and ${transactions.closedAt}<${dayEnd} then 1 end`),
        overdue:count(sql`case when ${notClosed} and ${adminElapsed}>(${transactions.targetDays}*86400) then 1 end`),
        overdueByElapsed:count(sql`case when ${notClosed} and ${activeElapsed}>(${transactions.targetDays}*86400) then 1 end`),
        openTransactions:count(sql`case when ${notClosed} then 1 end`),
        incomingInPeriod:count(sql`case when ${transactions.createdAt}>=${periodStart} and ${transactions.createdAt}<${periodEnd} then 1 end`),
        averageCompletionSeconds:sql<number|null>`avg(${activeElapsed}) filter (where ${transactions.status}='COMPLETED' and ${transactions.closedAt}>=${periodStart} and ${transactions.closedAt}<${periodEnd})::double precision`,
        averageCompletionAdminSeconds:sql<number|null>`avg(${adminElapsed}) filter (where ${transactions.status}='COMPLETED' and ${transactions.closedAt}>=${periodStart} and ${transactions.closedAt}<${periodEnd})::double precision`,
      }).from(transactions).where(visible);
      const periodWhere=and(visible,gte(transactions.createdAt,periodStart),lt(transactions.createdAt,periodEnd));
      const byType=await tx.select({id:transactionTypes.id,name:transactionTypes.name,count:count()}).from(transactions).innerJoin(transactionTypes,eq(transactionTypes.id,transactions.typeId)).where(periodWhere).groupBy(transactionTypes.id,transactionTypes.name).orderBy(desc(count()),asc(transactionTypes.name)).limit(8);
      const departmentCount=countDistinct(departmentVisits.transactionId);
      const byDepartment=await tx.select({id:departments.id,name:departments.name,count:departmentCount}).from(departmentVisits).innerJoin(departments,eq(departmentVisits.departmentId,departments.id)).innerJoin(transactions,eq(departmentVisits.transactionId,transactions.id)).where(and(visible,gte(departmentVisits.arrivedAt,periodStart),lt(departmentVisits.arrivedAt,periodEnd))).groupBy(departments.id,departments.name).orderBy(desc(departmentCount),asc(departments.name)).limit(8);
      const selection={id:transactions.id,trackingNo:transactions.trackingNo,typeName:transactionTypes.name,status:transactions.status,currentDepartmentName:departments.name,createdAt:transactions.createdAt,lastEventAt:transactions.lastEventAt};
      const latestTransactions=await tx.select(selection).from(transactions).innerJoin(transactionTypes,eq(transactionTypes.id,transactions.typeId)).leftJoin(departments,eq(departments.id,sql`coalesce(${transactions.currentDepartmentId},${transactions.closedDepartmentId})`)).where(visible).orderBy(desc(transactions.lastEventAt),desc(transactions.id)).limit(8);
      const assignedToActor=or(eq(transactions.currentUserId,actor.id),sql`(${transactions.currentUserId} is null and exists(select 1 from departments head_dept where head_dept.id=${transactions.currentDepartmentId} and head_dept.head_user_id=${actor.id}))`);
      const myTasks=await tx.select(selection).from(transactions).innerJoin(transactionTypes,eq(transactionTypes.id,transactions.typeId)).leftJoin(departments,eq(departments.id,sql`coalesce(${transactions.currentDepartmentId},${transactions.closedDepartmentId})`)).where(and(visible,notClosed,assignedToActor)).orderBy(desc(transactions.lastEventAt),desc(transactions.id)).limit(8);
      return {
        generatedAt:asOf,
        period:{from,to,timeZone:TZ},
        metrics:{...totals,averageCompletionSeconds:totals.averageCompletionSeconds===null?null:Number(totals.averageCompletionSeconds),averageCompletionAdminSeconds:totals.averageCompletionAdminSeconds===null?null:Number(totals.averageCompletionAdminSeconds)},
        byType,byDepartment,latestTransactions,myTasks,
      };
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
}
