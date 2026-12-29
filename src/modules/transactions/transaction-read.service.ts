import { databaseNow,transactionTimeExpressions } from './transaction-time-sql.js';
import { Injectable,NotFoundException } from '@nestjs/common';
import { and,asc,count,desc,eq,gte,lt,or,sql,type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { citizens,departments,transactionTypes,transactions,users } from '../../database/schema/index.js';
import { transactionReadScope,canViewCitizenPrivate } from '../../common/auth/scope.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import type { AdminTx } from '../../common/auth/admin-transaction.js';
import { RequestValidationException } from '../../common/errors/validation-exception.js';
import { paginated } from '../../common/http/api-response.js';
import type { TransactionQueryDto } from './dto/transaction-query.dto.js';
import { loadTransactionActor } from './transaction-actor.js';
import { normalizeDigits,normalizeName,normalizePhone } from '../citizens/citizen-normalization.js';
const summary={id:transactions.id,trackingNo:transactions.trackingNo,citizen:{id:citizens.id,fullName:citizens.fullName},type:{id:transactionTypes.id,name:transactionTypes.name},subject:transactions.subject,status:transactions.status,currentDepartment:{id:departments.id,name:departments.name},currentUser:{id:users.id,name:users.name},createdAt:transactions.createdAt,closedAt:transactions.closedAt,targetDays:transactions.targetDays,lastEventAt:transactions.lastEventAt};
const detail={...summary,description:transactions.description,submitterCitizenId:transactions.submitterCitizenId,reopenCount:transactions.reopenCount,closeReason:transactions.closeReason};
export const detailQuery=(db:AdminTx,id:string,scope?:SQL)=>db.select(detail).from(transactions).innerJoin(citizens,eq(citizens.id,transactions.citizenId)).innerJoin(transactionTypes,eq(transactionTypes.id,transactions.typeId)).leftJoin(departments,eq(departments.id,transactions.currentDepartmentId)).leftJoin(users,eq(users.id,transactions.currentUserId)).where(and(eq(transactions.id,id),scope)).limit(1);
@Injectable()
export class TransactionReadService{
  constructor(private readonly database:DatabaseService){}
  async list(actor:StaffPrincipal,q:TransactionQueryDto,mode:'all'|'inbox'|'mine'='all'){
    const search=q.search?.trim();const from=q.createdFrom?new Date(q.createdFrom):null,to=q.createdTo?new Date(q.createdTo):null;
    const invalid=(raw:string|undefined,date:Date|null)=>!!raw&&(!/(?:Z|[+-]\d{2}:\d{2})$/i.test(raw)||!Number.isFinite(date?.getTime()));
    const dateErrors=[...(invalid(q.createdFrom,from)?['createdFrom']:[]),...(invalid(q.createdTo,to)?['createdTo']:[])];
    if(!dateErrors.length&&from&&to&&from>=to)dateErrors.push('createdTo');
    if(dateErrors.length)throw new RequestValidationException(dateErrors.map(field=>({field,message:'التاريخ أو الفترة الزمنية غير صالحة.'})));
    const normalizedSearch=search?normalizeName(search):'';
    return this.database.db.transaction(async tx=>{
    const live=await loadTransactionActor(tx,actor);
    const holder=or(eq(transactions.currentUserId,actor.id),sql`(${transactions.currentUserId} is null and exists(select 1 from ${departments} where ${departments.id}=${transactions.currentDepartmentId} and ${departments.headUserId}=${actor.id}))`);
    const {administrativeSeconds}=transactionTimeExpressions(databaseNow);
    const where=and(transactionReadScope(live),
      q.overdueClock==='admin'?and(holder,sql`${transactions.status} not in ('COMPLETED','REJECTED','CANCELLED')`,sql`${administrativeSeconds}>${transactions.targetDays}*86400`):undefined,
      mode==='inbox'?and(eq(transactions.status,'TRANSFERRED'),holder):mode==='mine'?eq(transactions.currentUserId,actor.id):undefined,
      q.status?eq(transactions.status,q.status):undefined,q.typeId?eq(transactions.typeId,q.typeId):undefined,q.departmentId?eq(transactions.currentDepartmentId,q.departmentId):undefined,q.userId?eq(transactions.currentUserId,q.userId):undefined,from?gte(transactions.createdAt,from):undefined,to?lt(transactions.createdAt,to):undefined,
      search?or(sql`strpos(lower(${transactions.trackingNo}),lower(${search}))>0`,sql`strpos(${transactions.subject},${search})>0`,normalizedSearch?sql`strpos(${citizens.fullNameNormalized},${normalizedSearch})>0`:undefined,...(canViewCitizenPrivate(live)?[eq(citizens.nationalId,normalizeDigits(search)),eq(citizens.phone,normalizePhone(search)),eq(citizens.whatsappPhone,normalizePhone(search))]:[])):undefined);
    const order=q.sort==='createdAt'?asc(transactions.createdAt):q.sort==='trackingNo'?asc(transactions.trackingNo):q.sort==='-trackingNo'?desc(transactions.trackingNo):desc(transactions.createdAt);
      const [{total}]=await tx.select({total:count()}).from(transactions).innerJoin(citizens,eq(citizens.id,transactions.citizenId)).where(where);
      const data=await tx.select(summary).from(transactions).innerJoin(citizens,eq(citizens.id,transactions.citizenId)).innerJoin(transactionTypes,eq(transactionTypes.id,transactions.typeId)).leftJoin(departments,eq(departments.id,transactions.currentDepartmentId)).leftJoin(users,eq(users.id,transactions.currentUserId)).where(where).orderBy(order,asc(transactions.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async get(actor:StaffPrincipal,id:string){
    return this.database.db.transaction(async tx=>{
      const [row]=await detailQuery(tx,id,transactionReadScope(await loadTransactionActor(tx,actor)));
      if(!row)throw new NotFoundException();
      return row;
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
}