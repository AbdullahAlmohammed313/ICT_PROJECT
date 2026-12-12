import { Injectable } from '@nestjs/common';
import { eq,sql } from 'drizzle-orm';
import { z } from 'zod';
import { DatabaseService } from '../../database/database.service.js';
import { auditLogs,settings,users } from '../../database/schema/index.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { lockAdmin,requireAll } from '../../common/auth/admin-transaction.js';
import { loadTransactionActor } from '../transactions/transaction-actor.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { databaseConflict } from '../../common/errors/database-conflict.js';
import type { UpdateSettingDto } from './dto/update-setting.dto.js';
const definitions=[
  {key:'daily_limit.per_owner',label:'الحد اليومي لصاحب المعاملة',description:'الحد الأقصى للمعاملات اليومية لصاحب المعاملة حسب توقيت دمشق.',min:1,max:1000000,unit:'معاملة / يوم'},
  {key:'daily_limit.per_submitter',label:'الحد اليومي لمقدم المعاملة',description:'الحد الأقصى للمعاملات اليومية لمقدم المعاملة عند تسجيله بشكل منفصل.',min:1,max:1000000,unit:'معاملة / يوم'},
  {key:'access_token.tracking_ttl_days',label:'صلاحية رابط تتبع المعاملة',description:'عدد الأيام قبل انتهاء رمز QR. قيمة مطلوبة لإصدار روابط تتبع قابلة للاستخدام.',min:1,max:3650,unit:'يوم'},
  {key:'access_token.upload_ttl_days',label:'صلاحية رابط استكمال الوثائق',description:'عدد الأيام قبل انتهاء رابط رفع الوثائق الخاص بطلب واحد.',min:1,max:30,unit:'يوم'},
] as const;
type SettingKey=typeof definitions[number]['key'];
const definition=(key:string)=>definitions.find(d=>d.key===key);
const validate=(key:SettingKey,value:unknown)=>{const d=definition(key)!;return z.number().int().min(d.min).max(d.max).safeParse(value)};
@Injectable()
export class SettingsService{
  constructor(private readonly db:DatabaseService){}
  async list(actor:StaffPrincipal){
    return this.db.db.transaction(async tx=>{
      requireAll(await loadTransactionActor(tx,actor),'settings.manage');
      const rows=await tx.select({key:settings.key,value:settings.value,updatedAt:settings.updatedAt,updatedByName:users.name}).from(settings).leftJoin(users,eq(settings.updatedBy,users.id));
      const byKey=new Map<string,(typeof rows)[number]>(rows.map(r=>[r.key,r] as const));
      return {settings:definitions.map(d=>{const r=byKey.get(d.key);const valid=r?validate(d.key,r.value):null;return {...d,value:valid?.success?valid.data:null,configured:!!valid?.success,updatedAt:r?.updatedAt??null,updatedByName:r?.updatedByName??null}})};
    },{isolationLevel:'repeatable read',accessMode:'read only'});
  }
  async update(actor:StaffPrincipal,key:string,dto:UpdateSettingDto){
    const d=definition(key);
    if(!d)throw new ApiException('SETTING_NOT_FOUND');
    const parsed=validate(d.key,dto.value);
    if(!parsed.success)throw new ApiException('SETTING_VALUE_INVALID');
    try{return await this.db.db.transaction(async tx=>{
      await lockAdmin(tx,actor,'settings.manage');
      const live=await loadTransactionActor(tx,actor);
      requireAll(live,'settings.manage');
      const [before]=await tx.select({value:settings.value}).from(settings).where(eq(settings.key,key)).for('update');
      const [saved]=await tx.insert(settings).values({key,value:parsed.data,description:d.description,updatedBy:actor.id,updatedAt:sql`clock_timestamp()`}).onConflictDoUpdate({target:settings.key,set:{value:parsed.data,description:d.description,updatedBy:actor.id,updatedAt:sql`clock_timestamp()`}}).returning({key:settings.key,value:settings.value,updatedAt:settings.updatedAt});
      await tx.insert(auditLogs).values({actorId:actor.id,action:'setting.update',entityType:'setting',entityId:key,before:before?{value:before.value}:null,after:{value:parsed.data}});
      return {...d,value:saved.value as number,configured:true,updatedAt:saved.updatedAt,updatedByName:live.name};
    });}catch(e){databaseConflict(e)}
  }
}
