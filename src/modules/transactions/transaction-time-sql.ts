import { SQL,sql } from 'drizzle-orm';
import { transactions } from '../../database/schema/transactions.js';
type ExcludedStatus='WAITING_CITIZEN'|'AT_EXTERNAL';
/** Database clock for callers that have no `asOf` value; constant within one transaction. */
export const databaseNow=sql`transaction_timestamp()`;
/** Shared ERD/computeDurations clock expressions. All intervals are clipped to the current transaction lifetime. */
export function transactionTimeExpressions(asOf:Date|SQL){
  const now=asOf instanceof SQL?asOf:sql`${asOf.toISOString()}::timestamptz`;
  const endAt=sql<Date>`coalesce(${transactions.closedAt},greatest(${now},${transactions.lastEventAt}))`;
  const closedPeriods=sql<number>`coalesce((select sum(greatest(0,floor(extract(epoch from (least(si.ended_at,${endAt})-greatest(si.started_at,${transactions.createdAt}))))::double precision)) from status_intervals si where si.transaction_id=${transactions.id} and si.status in ('COMPLETED','REJECTED','CANCELLED') and si.ended_at is not null and si.started_at<${endAt}),0)`;
  const totalElapsedSeconds=sql<number>`greatest(0,floor(extract(epoch from (${endAt}-${transactions.createdAt})))::double precision-${closedPeriods})`;
  const intervalSeconds=(status:ExcludedStatus)=>{
    const statusSql=status==='WAITING_CITIZEN'?sql.raw("'WAITING_CITIZEN'"):sql.raw("'AT_EXTERNAL'");
    return sql<number>`coalesce((select sum(greatest(0,floor(extract(epoch from (least(coalesce(si.ended_at,${endAt}),${endAt})-greatest(si.started_at,${transactions.createdAt}))))::double precision)) from status_intervals si where si.transaction_id=${transactions.id} and si.status=${statusSql} and si.started_at<${endAt}),0)`;
  };
  const citizenWaitSeconds=intervalSeconds('WAITING_CITIZEN');
  const externalSeconds=intervalSeconds('AT_EXTERNAL');
  const administrativeSeconds=sql<number>`greatest(0,${totalElapsedSeconds}-${citizenWaitSeconds}-${externalSeconds})`;
  return {totalElapsedSeconds,citizenWaitSeconds,externalSeconds,administrativeSeconds};
}
