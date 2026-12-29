import { loadTransactionActor } from '../transactions/transaction-actor.js';
import { requireAll } from '../../common/auth/admin-transaction.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { Injectable,NotFoundException } from '@nestjs/common';
import { and,count,desc,eq,gte,ilike,lt,or,isNotNull } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { containsPattern } from '../../database/like-pattern.js';
import { auditLogs,users } from '../../database/schema/index.js';
import { paginated } from '../../common/http/api-response.js';
import type { AuditQueryDto } from './dto/audit-query.dto.js';
import { ApiException } from '../../common/errors/api-exception.js';
const sensitiveKey=/(password|passphrase|token|secret|credential|authorization|cookie|session|national.?id|phone|whatsapp|email|contact.?value|storage.?key|file.?path|sha.?256|file.?content|buffer|private.?key|api.?key)/i;
const REDACTED='[محجوب]';
function redact(value:unknown,key=''):unknown{
  if(sensitiveKey.test(key))return REDACTED;
  if(typeof value==='string')return /^[A-Za-z0-9_-]{43}$/.test(value)||/[#?&](?:access_?token|refresh_?token|token)=/i.test(value)||/#[A-Za-z0-9_-]{43}(?:$|[?&])/i.test(value)?REDACTED:value;
  if(Array.isArray(value))return value.map(v=>redact(v));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value as Record<string,unknown>).map(([k,v])=>[k,redact(v,k)]));
  return value;
}
@Injectable()
export class AuditService{
  constructor(private readonly db:DatabaseService){}
  async list(actor:StaffPrincipal,q:AuditQueryDto){
    const from=q.from?new Date(q.from):undefined,to=q.to?new Date(q.to):undefined;
    if((from&&to&&from>=to)||!Number.isFinite(from?.getTime()??0)||!Number.isFinite(to?.getTime()??0))throw new ApiException('AUDIT_FILTER_INVALID');
    const search=q.search?.trim(),pattern=search?containsPattern(search):undefined;
    const where=and(isNotNull(auditLogs.actorId),q.actorId?eq(auditLogs.actorId,q.actorId):undefined,q.action?eq(auditLogs.action,q.action):undefined,q.entityType?eq(auditLogs.entityType,q.entityType):undefined,from?gte(auditLogs.createdAt,from):undefined,to?lt(auditLogs.createdAt,to):undefined,pattern?or(ilike(auditLogs.action,pattern),ilike(auditLogs.entityType,pattern),ilike(auditLogs.entityId,pattern),ilike(users.name,pattern)):undefined);
    return this.db.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'audit.view');
      const [{total}]=await tx.select({total:count()}).from(auditLogs).leftJoin(users,eq(auditLogs.actorId,users.id)).where(where);
      const rows=await tx.select({id:auditLogs.id,actorId:auditLogs.actorId,actorName:users.name,action:auditLogs.action,entityType:auditLogs.entityType,entityId:auditLogs.entityId,ipAddress:auditLogs.ipAddress,userAgent:auditLogs.userAgent,createdAt:auditLogs.createdAt}).from(auditLogs).leftJoin(users,eq(auditLogs.actorId,users.id)).where(where).orderBy(desc(auditLogs.createdAt),desc(auditLogs.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(rows.map(r=>({...r,entityId:redact(r.entityId) as string|null})),q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async detail(actor:StaffPrincipal,id:number){
    return this.db.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'audit.view');
    const [row]=await tx.select({id:auditLogs.id,actorId:auditLogs.actorId,actorName:users.name,action:auditLogs.action,entityType:auditLogs.entityType,entityId:auditLogs.entityId,ipAddress:auditLogs.ipAddress,userAgent:auditLogs.userAgent,before:auditLogs.before,after:auditLogs.after,createdAt:auditLogs.createdAt}).from(auditLogs).leftJoin(users,eq(auditLogs.actorId,users.id)).where(and(eq(auditLogs.id,id),isNotNull(auditLogs.actorId))).limit(1);
    if(!row)throw new NotFoundException();
    return {...row,entityId:redact(row.entityId,'entityId'),before:redact(row.before),after:redact(row.after)};
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
}