import { loadTransactionActor } from '../transactions/transaction-actor.js';
import { Injectable,NotFoundException } from '@nestjs/common';
import { and,asc,eq,inArray,sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { auditLogs,documentTypes,transactionTypes,typeRequirements } from '../../database/schema/index.js';
import { lockAdmin,requireAll } from '../../common/auth/admin-transaction.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { ApiException } from '../../common/errors/api-exception.js';
import type { RequirementDto } from './dto/requirement.dto.js';
const selection={documentTypeId:typeRequirements.documentTypeId,isMandatory:typeRequirements.isMandatory,notes:typeRequirements.notes,sortOrder:typeRequirements.sortOrder};
@Injectable()
export class RequirementsService {
  constructor(private readonly database:DatabaseService){}
  async list(actor:StaffPrincipal,id:string){
    return this.database.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'type.manage');
    const [type]=await tx.select({id:transactionTypes.id}).from(transactionTypes).where(eq(transactionTypes.id,id)).limit(1);
    if(!type)throw new NotFoundException();
    return tx.select(selection).from(typeRequirements).where(eq(typeRequirements.transactionTypeId,id)).orderBy(asc(typeRequirements.sortOrder),asc(typeRequirements.documentTypeId));
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async replace(actor:StaffPrincipal,id:string,items:RequirementDto[]){
    if(items.length>100||new Set(items.map(i=>i.documentTypeId)).size!==items.length)throw new ApiException('INVALID_REQUIREMENTS');
    return this.database.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'type.manage');
      const [type]=await tx.select({id:transactionTypes.id}).from(transactionTypes).where(eq(transactionTypes.id,id)).for('update');
      if(!type)throw new NotFoundException();
      const old=await tx.select(selection).from(typeRequirements).where(eq(typeRequirements.transactionTypeId,id));
      const ids=items.map(i=>i.documentTypeId);
      const documents=ids.length?await tx.select({id:documentTypes.id,active:documentTypes.isActive}).from(documentTypes).where(inArray(documentTypes.id,ids)):[];
      if(documents.length!==ids.length||documents.some(d=>!d.active))throw new ApiException('INACTIVE_DESTINATION');
      const remove=old.filter(o=>!ids.includes(o.documentTypeId)).map(o=>o.documentTypeId);
      // A narrow grant is required for removal; do not elevate or silently skip it.
      if(remove.length){
        const result=await tx.execute<{allowed:boolean}>(sql`select has_table_privilege(current_user, 'public.type_requirements', 'DELETE') as allowed`);
        if(!result.rows[0]?.allowed)throw new ApiException('REQUIREMENT_DELETE_UNAVAILABLE');
        await tx.delete(typeRequirements).where(and(eq(typeRequirements.transactionTypeId,id),inArray(typeRequirements.documentTypeId,remove)));
      }
      for(const item of items)await tx.insert(typeRequirements).values({transactionTypeId:id,documentTypeId:item.documentTypeId,isMandatory:item.isMandatory,notes:item.notes,sortOrder:item.sortOrder}).onConflictDoUpdate({target:[typeRequirements.transactionTypeId,typeRequirements.documentTypeId],set:{isMandatory:item.isMandatory,notes:item.notes,sortOrder:item.sortOrder}});
      await tx.insert(auditLogs).values({actorId:actor.id,action:'transaction-type.requirements',entityType:'transaction-type',entityId:id,before:old,after:items});
      return tx.select(selection).from(typeRequirements).where(eq(typeRequirements.transactionTypeId,id)).orderBy(asc(typeRequirements.sortOrder),asc(typeRequirements.documentTypeId));
    });
  }
}
