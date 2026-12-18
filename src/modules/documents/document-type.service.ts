import { loadTransactionActor } from '../transactions/transaction-actor.js';
import { Injectable,NotFoundException } from '@nestjs/common';
import { asc,count,eq,and,sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { documentTypes,auditLogs,typeRequirements, transactionTypes } from '../../database/schema/index.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { requireAll,lockAdmin,type AdminTx } from '../../common/auth/admin-transaction.js';
import { paginated } from '../../common/http/api-response.js';
import type { PageQueryDto } from '../../common/http/page-query.dto.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { databaseConflict } from '../../common/errors/database-conflict.js';
import type { CreateDocumentTypeDto,UpdateDocumentTypeDto } from './dto/document-type.dto.js';
const selection={id:documentTypes.id,name:documentTypes.name,description:documentTypes.description,allowedMimeTypes:documentTypes.allowedMimeTypes,maxSizeBytes:documentTypes.maxSizeBytes,isActive:documentTypes.isActive};
type Row=Pick<typeof documentTypes.$inferSelect, keyof typeof selection>;
@Injectable()
export class DocumentTypeService {
  constructor(private readonly database:DatabaseService){}
  async list(actor:StaffPrincipal,q:PageQueryDto){
    const where=q.search?.trim()?sql`strpos(lower(${documentTypes.name}),lower(${q.search.trim()}))>0`:undefined;
    return this.database.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'type.manage');
      const [{total}]=await tx.select({total:count()}).from(documentTypes).where(where);
      const data=await tx.select(selection).from(documentTypes).where(where).orderBy(asc(documentTypes.name),asc(documentTypes.id)).limit(q.pageSize).offset((q.page-1)*q.pageSize);
      return paginated(data,q.page,q.pageSize,total);
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async get(actor:StaffPrincipal,id:string){
    return this.database.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'type.manage');
    const [row]=await tx.select(selection).from(documentTypes).where(eq(documentTypes.id,id)).limit(1);
    if(!row)throw new NotFoundException();
    return row;
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  private async validate(tx:AdminTx, id:string, next:CreateDocumentTypeDto, old?:Row){
    if(old && !next.isActive){
      const [usage]=await tx.select({id:typeRequirements.transactionTypeId}).from(typeRequirements).innerJoin(transactionTypes,eq(typeRequirements.transactionTypeId,transactionTypes.id)).where(and(eq(typeRequirements.documentTypeId,id),eq(transactionTypes.isActive,true))).limit(1);
      if(usage)throw new ApiException('ACTIVE_DEPENDENCIES');
    }
  }
  async create(actor:StaffPrincipal,dto:CreateDocumentTypeDto){
    try{return await this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'type.manage');
      await this.validate(tx,'00000000-0000-0000-0000-000000000000',dto);
      const [row]=await tx.insert(documentTypes).values(dto).returning(selection);
      await tx.insert(auditLogs).values({actorId:actor.id,action:'document-type.create',entityType:'document-type',entityId:row.id});
      return row;
    });}catch(error){databaseConflict(error)}
  }
  async update(actor:StaffPrincipal,id:string,dto:UpdateDocumentTypeDto){
    try{return await this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'type.manage');
      const [old]=await tx.select(selection).from(documentTypes).where(eq(documentTypes.id,id)).for('update');
      if(!old)throw new NotFoundException();
      if(!Object.keys(dto).some(k=>dto[k as keyof UpdateDocumentTypeDto]!==undefined))return old;
      const patch={...(dto.name!==undefined?{name:dto.name}:{}),...(dto.description!==undefined?{description:dto.description}:{}),...(dto.allowedMimeTypes!==undefined?{allowedMimeTypes:dto.allowedMimeTypes}:{}),...(dto.maxSizeBytes!==undefined?{maxSizeBytes:dto.maxSizeBytes}:{}),...(dto.isActive!==undefined?{isActive:dto.isActive}:{})};
      await this.validate(tx,id,{...old,...patch},old);
      const [row]=await tx.update(documentTypes).set({...patch,updatedAt:new Date()}).where(eq(documentTypes.id,id)).returning(selection);
      await tx.insert(auditLogs).values({actorId:actor.id,action:'document-type.update',entityType:'document-type',entityId:id,before:old,after:row});
      return row;
    });}catch(error){databaseConflict(error)}
  }
}
