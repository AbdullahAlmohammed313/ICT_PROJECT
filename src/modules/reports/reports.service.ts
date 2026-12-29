import { Injectable } from '@nestjs/common';
import { ApiException } from '../../common/errors/api-exception.js';
import { sql,type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { rawTimestamp } from '../../database/raw-timestamp.js';
import { transactionReadScope,scopeFor,canViewCitizenPrivate } from '../../common/auth/scope.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { paginated } from '../../common/http/api-response.js';
import { loadTransactionActor } from '../transactions/transaction-actor.js';
import { reportVisitScope } from '../transactions/transaction-report-scope.js';
import { transactionTimeExpressions } from '../transactions/transaction-time-sql.js';
import type { ReportQueryDto } from './dto/report-query.dto.js';

const tz='Asia/Damascus';
function shift(d:string,n:number){const v=new Date(d+'T00:00:00Z');v.setUTCDate(v.getUTCDate()+n);return v.toISOString().slice(0,10);}
function valid(d:string){const v=new Date(d+'T00:00:00Z');return Number.isFinite(v.getTime())&&v.toISOString().slice(0,10)===d;}
const closed=sql`('COMPLETED','REJECTED','CANCELLED')`;
const seconds=(end:SQL,start:SQL)=>sql`greatest(0,floor(extract(epoch from (${end}-${start}))))::double precision`;
const num=sql`count(*)::double precision`;
type ReportRow=Record<string,unknown> & {key:string;label:string};
@Injectable()
export class ReportsService {
  constructor(private readonly db:DatabaseService){}
  async list(actor:StaffPrincipal,q:ReportQueryDto){
    if(q.kind!=='overdue'&&(q.overdueClock!==undefined||q.overdueState!==undefined))throw new ApiException('REPORT_FILTER_INVALID');
    if(q.entityId&&!['employees','departments','directorates','employee-detail','department-detail'].includes(q.kind))throw new ApiException('REPORT_FILTER_INVALID');
    if((q.transactionId||q.trackingNo)&&q.kind!=='movement')throw new ApiException('REPORT_FILTER_INVALID');
    if(['employee-detail','department-detail'].includes(q.kind)&&!q.entityId)throw new ApiException('REPORT_FILTER_INVALID');
    if(q.kind==='movement'&&!q.transactionId&&!q.trackingNo?.trim())throw new ApiException('REPORT_FILTER_INVALID');
    return this.db.db.transaction(async tx=>{
      actor=await loadTransactionActor(tx,actor);
      const permission=scopeFor(actor,'report.view');
      const {rows:[{asOf:rawAsOf,today}]}=await tx.execute<{asOf:string;today:string}>(sql`select t as "asOf",(t at time zone 'Asia/Damascus')::date::text as today from (select clock_timestamp() t) snapshot_clock`);
      const asOf=rawTimestamp(rawAsOf);
      const to=q.to??today;
      if(!valid(to))throw new ApiException('REPORT_FILTER_INVALID');
      const from=q.from??shift(to,-29);
      if(!valid(from)||from>to||to>today||(Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000>365)throw new ApiException('REPORT_FILTER_INVALID');
      const start=sql`(${from}::date::timestamp at time zone 'Asia/Damascus')`,end=sql`((${to}::date+1)::timestamp at time zone 'Asia/Damascus')`;
      const now=sql`${asOf.toISOString()}::timestamptz`;
      const period=(c:SQL)=>sql`${c}>=${start} and ${c}<${end}`;
      const time=transactionTimeExpressions(asOf);
      const clocks=['completed','overdue'].includes(q.kind)?sql`,${time.totalElapsedSeconds} as report_elapsed,${time.administrativeSeconds} as report_admin`:sql``;
      const cte=sql`with visible as (
        select transactions.* ${clocks} from transactions where ${transactionReadScope(actor,'report.view')}
        ${q.typeId?sql`and transactions.type_id=${q.typeId}::uuid`:sql``}
        ${q.departmentId?sql`and exists(select 1 from department_visits vf where vf.transaction_id=transactions.id and vf.department_id=${q.departmentId}::uuid)`:sql``}
        ${q.transactionId?sql`and transactions.id=${q.transactionId}::uuid`:sql``}
        ${q.trackingNo?.trim()?sql`and lower(transactions.tracking_no)=lower(${q.trackingNo.trim()})`:sql``}
      )`;
      const visitScope=reportVisitScope(actor,'report.view',sql`v.id`,sql`v.department_id`);
      const visitFilter=sql`${visitScope} ${q.departmentId?sql`and v.department_id=${q.departmentId}::uuid`:sql``}`;
      const ownAssignment=permission==='OWN'?sql`and a.user_id=${actor.id}::uuid`:sql``;
      const base=sql`from visible t join transaction_types tt on tt.id=t.type_id`;
      let query:SQL,order:SQL=sql`"count" desc,"key" asc`;
      switch(q.kind){
        case 'incoming':
          query=sql`select ((t.created_at at time zone 'Asia/Damascus')::date::text||':'||tt.id::text) as "key",(t.created_at at time zone 'Asia/Damascus')::date::text as label,tt.name as secondary,${num} as count ${base} where ${period(sql`t.created_at`)} group by 1,2,3`;order=sql`label desc,secondary asc,"key" asc`;break;
        case 'completed':
          query=sql`select (t.closed_at at time zone 'Asia/Damascus')::date::text as "key",(t.closed_at at time zone 'Asia/Damascus')::date::text as label,${num} as count,avg(t.report_elapsed)::double precision as "averageSeconds",avg(t.report_admin)::double precision as "averageAdminSeconds" from visible t where t.status='COMPLETED' and ${period(sql`t.closed_at`)} group by 1,2`;order=sql`label desc`;break;
        case 'overdue': {
          const completed=q.overdueState==='completed';
          const clock=q.overdueClock==='admin'?sql`t.report_admin`:sql`t.report_elapsed`;
          const cohort=completed?sql`t.status='COMPLETED' and ${period(sql`t.closed_at`)}`:sql`t.status not in ${closed} and ${period(sql`t.created_at`)}`;
          query=sql`select t.id::text as "key",t.tracking_no as label,tt.name as secondary,t.status::text as status,t.id::text as "transactionId",t.report_elapsed as "elapsedSeconds",t.report_admin as "adminSeconds",(t.target_days*86400::double precision) as "targetSeconds" ${base} where ${cohort} and ${clock}>t.target_days*86400::double precision`;order=q.overdueClock==='admin'?sql`("adminSeconds"-"targetSeconds") desc,"key" asc`:sql`("elapsedSeconds"-"targetSeconds") desc,"key" asc`;break;
        }
        case 'types':
          query=sql`select tt.id::text as "key",tt.name as label,${num} as count ${base} where ${period(sql`t.created_at`)} group by tt.id,tt.name`;break;
        case 'employees':
          query=sql`select u.id::text as "key",u.name as label,count(distinct a.transaction_id)::double precision as count,(count(*) filter(where a.received_at is not null))::double precision as "receivedAssignments",(count(*) filter(where a.ended_at is not null))::double precision as "endedAssignments",(count(*) filter(where a.ended_at is null))::double precision as "openAssignments",(count(distinct a.transaction_id) filter(where t.status='COMPLETED' and t.closed_by=u.id and a.ended_at=t.closed_at and a.received_at is not null))::double precision as completed,(avg(${seconds(sql`a.ended_at`,sql`a.received_at`)}) filter(where a.received_at is not null and a.ended_at is not null))::double precision as "averageSeconds" from assignments a join department_visits v on v.id=a.visit_id join visible t on t.id=a.transaction_id join users u on u.id=a.user_id where ${visitFilter} and ${period(sql`a.assigned_at`)} ${ownAssignment} ${q.entityId?sql`and u.id=${q.entityId}::uuid`:sql``} group by u.id,u.name`;break;
        case 'departments':
        case 'directorates': {
          const group=q.kind==='departments'?sql`d`:sql`dr`;
          query=sql`select ${group}.id::text as "key",${group}.name as label,count(distinct v.transaction_id)::double precision as count,(count(distinct v.transaction_id) filter(where t.status='COMPLETED' and t.closed_department_id=v.department_id and v.left_at=t.closed_at))::double precision as completed,(avg(${seconds(sql`v.left_at`,sql`v.arrived_at`)}) filter(where v.left_at is not null))::double precision as "averageSeconds" from department_visits v join visible t on t.id=v.transaction_id join departments d on d.id=v.department_id join directorates dr on dr.id=d.directorate_id where ${visitFilter} and ${period(sql`v.arrived_at`)} ${q.entityId?sql`and ${group}.id=${q.entityId}::uuid`:sql``} group by ${group}.id,${group}.name`;break;
        }
        case 'employee-detail':
          query=sql`select a.id::text as "key",t.tracking_no as label,d.name as secondary,t.id::text as "transactionId",t.status::text as status,a.assigned_at as "occurredAt",case when a.received_at is null then null else ${seconds(sql`coalesce(a.ended_at,${now})`,sql`a.received_at`)} end as "elapsedSeconds" from assignments a join department_visits v on v.id=a.visit_id join visible t on t.id=a.transaction_id join departments d on d.id=v.department_id where ${visitFilter} and a.user_id=${q.entityId}::uuid and ${period(sql`a.assigned_at`)} ${ownAssignment}`;order=sql`"occurredAt" desc,"key" asc`;break;
        case 'department-detail':
          query=sql`select v.id::text as "key",t.tracking_no as label,tt.name as secondary,t.id::text as "transactionId",t.status::text as status,v.arrived_at as "occurredAt",${seconds(sql`coalesce(v.left_at,${now})`,sql`v.arrived_at`)} as "elapsedSeconds" from department_visits v join visible t on t.id=v.transaction_id join transaction_types tt on tt.id=t.type_id where ${visitFilter} and v.department_id=${q.entityId}::uuid and ${period(sql`v.arrived_at`)}`;order=sql`"occurredAt" desc,"key" asc`;break;
        case 'citizens':
        case 'daily-citizens': {
          const day=sql`(t.created_at at time zone 'Asia/Damascus')::date::text`,daily=q.kind==='daily-citizens';
          const privateView=canViewCitizenPrivate(actor);
          const citizenKey=privateView?sql`c.id::text`:sql`md5(c.id::text||':'||${actor.id}::text)`;
          const name=privateView?sql`c.full_name`:sql`'مواطن — '||left(${citizenKey},12)`;
          query=sql`select ${daily?sql`(${citizenKey}||':'||${day})`:citizenKey} as "key",${name} as label,${daily?sql`${day} as secondary,`:sql``}${num} as count from visible t join citizens c on c.id=t.citizen_id where ${period(sql`t.created_at`)} group by 1,2${daily?sql`,3`:sql``}`;break;
        }
        case 'timing':
          query=sql`select si.status::text as "key",si.status::text as label,${num} as count,avg(${seconds(sql`least(coalesce(si.ended_at,${now}),${end})`,sql`greatest(si.started_at,${start})`)})::double precision as "averageSeconds" from status_intervals si join visible t on t.id=si.transaction_id where si.status not in ${closed} and si.started_at<${end} and coalesce(si.ended_at,${now})>${start} group by si.status`;order=sql`"averageSeconds" desc,"key" asc`;break;
        case 'external':
          query=sql`select e.id::text as "key",e.name as label,${num} as count,(count(*) filter(where et.returned_at is not null))::double precision as completed,(avg(${seconds(sql`et.returned_at`,sql`et.sent_at`)}) filter(where et.returned_at is not null))::double precision as "averageSeconds" from external_transfers et join visible t on t.id=et.transaction_id join external_entities e on e.id=et.external_entity_id where ${period(sql`et.sent_at`)} group by e.id,e.name`;break;
        case 'missing':
          query=sql`select r.id::text as "key",t.tracking_no as label,r.status::text as status,t.id::text as "transactionId",(count(rd.id) filter(where rd.is_mandatory and rd.status<>'ACCEPTED'))::double precision as count from document_requests r join visible t on t.id=r.transaction_id left join requested_documents rd on rd.request_id=r.id where r.status not in ('COMPLETED','CANCELLED') and ${period(sql`r.requested_at`)} group by r.id,t.id,t.tracking_no,r.status`;break;
        case 'movement':
          query=sql`select e.id::text as "key",e.type::text as label,t.tracking_no as secondary,t.id::text as "transactionId",e.to_status::text as status,e.occurred_at as "occurredAt",fd.name as "fromName",td.name as "toName",(select greatest(0,floor(extract(epoch from (ne.occurred_at-e.occurred_at))))::double precision from transaction_events ne where ne.transaction_id=e.transaction_id and ne.id>e.id and ne.type in ('CREATED','TRANSFERRED','REDIRECTED','ASSIGNED','RECEIVED','REOPENED','STATUS_CHANGED','SENT_EXTERNAL','RETURNED_EXTERNAL','DOCUMENTS_REQUESTED','DOCUMENT_UPLOADED','DOCUMENT_REVIEWED') order by ne.id limit 1) as "elapsedSeconds" from transaction_events e join visible t on t.id=e.transaction_id left join departments fd on fd.id=e.from_department_id left join departments td on td.id=e.to_department_id where ${period(sql`e.occurred_at`)} and e.type in ('CREATED','TRANSFERRED','REDIRECTED','ASSIGNED','RECEIVED','REOPENED','STATUS_CHANGED','SENT_EXTERNAL','RETURNED_EXTERNAL','DOCUMENTS_REQUESTED','DOCUMENT_UPLOADED','DOCUMENT_REVIEWED')`;order=sql`"occurredAt" asc,"key"::bigint asc`;break;
        default:throw new ApiException('REPORT_FILTER_INVALID');
      }
      const {rows:[{total}]}=await tx.execute<{total:number}>(sql`${cte} select count(*)::double precision as total from (${query}) report_rows`);
      const page=Math.min(q.page,Math.max(1,Math.ceil(total/q.pageSize)));
      const {rows}=await tx.execute<ReportRow>(sql`${cte} select * from (${query}) report_rows order by ${order} limit ${q.pageSize} offset ${(page-1)*q.pageSize}`);
      const totalCount=['incoming','completed','types','citizens','daily-citizens'].includes(q.kind)?(await tx.execute<{totalCount:number}>(sql`${cte} select coalesce(sum("count"),0)::double precision as "totalCount" from (${query}) report_rows`)).rows[0].totalCount:null;
      // Raw rows carry PostgreSQL text timestamps; the contract is ISO 8601.
      const items=rows.map(r=>typeof r.occurredAt==='string'?{...r,occurredAt:rawTimestamp(r.occurredAt)}:r);
      return {...paginated(items,page,q.pageSize,total),totalCount,period:{from,to,timeZone:tz},generatedAt:asOf};
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
}
