import { loadTransactionActor } from '../transactions/transaction-actor.js';
import { lockAdmin } from '../../common/auth/admin-transaction.js';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { asc, count, eq, like, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { containsPattern } from '../../database/like-pattern.js';
import { citizens, auditLogs } from '../../database/schema/index.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { canViewCitizenPrivate } from '../../common/auth/scope.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { RequestValidationException } from '../../common/errors/validation-exception.js';
import { paginated } from '../../common/http/api-response.js';
import type { PageQueryDto } from '../../common/http/page-query.dto.js';
import type { CreateCitizenDto, UpdateCitizenDto } from './dto/citizen.dto.js';
import { normalizeDigits, normalizeName, normalizePhone } from './citizen-normalization.js';

const detail = { id:citizens.id,fullName:citizens.fullName,nationalId:citizens.nationalId,phone:citizens.phone,whatsappPhone:citizens.whatsappPhone,createdAt:citizens.createdAt,updatedAt:citizens.updatedAt };
type Row = Pick<typeof citizens.$inferSelect,'id'|'fullName'|'nationalId'|'phone'|'whatsappPhone'|'createdAt'|'updatedAt'>;
function safe(row:Row,staff:StaffPrincipal) {
  const full=canViewCitizenPrivate(staff);
  return {...row,nationalId:full?row.nationalId:null,phone:full?row.phone:null,whatsappPhone:full?row.whatsappPhone:null,createdAt:row.createdAt.toISOString(),updatedAt:row.updatedAt.toISOString()};
}
function ensure(staff:StaffPrincipal,write=false) {
  if(!staff.permissions.some(p=>p.code==='citizen.manage'&&p.scope==='ALL') || (write&&!canViewCitizenPrivate(staff)))throw new ForbiddenException();
}
function duplicate(error:unknown):never {
  const e=error as {code?:string;constraint?:string;cause?:{code?:string;constraint?:string}};
  const cause=e?.cause??e;
  if(cause?.code==='23505'&&cause.constraint?.includes('national_id'))throw new ApiException('DUPLICATE_NATIONAL_ID');
  throw error;
}
const blankName=()=>new RequestValidationException([{field:'fullName',message:'هذا الحقل مطلوب.'}]);
@Injectable()
export class CitizensService {
  constructor(private readonly database:DatabaseService){}
  async list(staff:StaffPrincipal,q:PageQueryDto) {
    const search=q.search?.trim();
    const normalized=normalizeName(search??'');
    return this.database.db.transaction(async tx=>{
      staff=await loadTransactionActor(tx,staff);ensure(staff);
    const condition=search ? or(normalized?like(citizens.fullNameNormalized,containsPattern(normalized)):sql`false`,...(canViewCitizenPrivate(staff)?[eq(citizens.nationalId,normalizeDigits(search)),eq(citizens.phone,normalizePhone(search)),eq(citizens.whatsappPhone,normalizePhone(search))]:[])):undefined;
      const [{total}]=await tx.select({total:count()}).from(citizens).where(condition);
      const rows=await tx.select(detail).from(citizens).where(condition).orderBy(asc(citizens.fullNameNormalized),asc(citizens.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(rows.map(r=>safe(r,staff)),q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async get(staff:StaffPrincipal,id:string) {
    return this.database.db.transaction(async tx=>{
      staff=await loadTransactionActor(tx,staff);ensure(staff);
    const [row]=await tx.select(detail).from(citizens).where(eq(citizens.id,id)).limit(1);
    if(!row)throw new NotFoundException();
    return safe(row,staff);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async create(staff:StaffPrincipal,dto:CreateCitizenDto) {
    ensure(staff,true);
    const fullNameNormalized=normalizeName(dto.fullName);
    if(!fullNameNormalized)throw blankName();
    try {
      return await this.database.db.transaction(async tx=>{
        await lockAdmin(tx,staff,'citizen.manage');staff=await loadTransactionActor(tx,staff);ensure(staff,true);
        const [row]=await tx.insert(citizens).values({fullName:dto.fullName,fullNameNormalized,nationalId:dto.nationalId,phone:dto.phone,whatsappPhone:dto.whatsappPhone??null,createdBy:staff.id}).returning(detail);
        await tx.insert(auditLogs).values({actorId:staff.id,action:'citizen.create',entityType:'citizen',entityId:row.id});
        return safe(row,staff);
      });
    }catch(e){duplicate(e)}
  }
  async update(staff:StaffPrincipal,id:string,dto:UpdateCitizenDto) {
    ensure(staff,true);
    const patch:Partial<typeof citizens.$inferInsert>={};
    if(dto.fullName!==undefined){patch.fullName=dto.fullName;patch.fullNameNormalized=normalizeName(dto.fullName);if(!patch.fullNameNormalized)throw blankName();}
    if(dto.nationalId!==undefined)patch.nationalId=dto.nationalId;
    if(dto.phone!==undefined)patch.phone=dto.phone;
    if(dto.whatsappPhone!==undefined)patch.whatsappPhone=dto.whatsappPhone;
    const fields=Object.keys(patch).filter(k=>k!=='fullNameNormalized');
    if(!fields.length)return this.get(staff,id);
    try {
      return await this.database.db.transaction(async tx=>{
        await lockAdmin(tx,staff,'citizen.manage');staff=await loadTransactionActor(tx,staff);ensure(staff,true);
        const [row]=await tx.update(citizens).set({...patch,updatedAt:new Date(),updatedBy:staff.id}).where(eq(citizens.id,id)).returning(detail);
        if(!row)throw new NotFoundException();
        await tx.insert(auditLogs).values({actorId:staff.id,action:'citizen.update',entityType:'citizen',entityId:id,after:{fields}});
        return safe(row,staff);
      });
    }catch(e){duplicate(e)}
  }
}
