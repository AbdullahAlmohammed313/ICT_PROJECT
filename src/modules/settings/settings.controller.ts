import { Body,Controller,Get,Header,Param,Patch } from '@nestjs/common';
import { CurrentStaff,RequirePermission } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { success } from '../../common/http/api-response.js';
import { UpdateSettingDto } from './dto/update-setting.dto.js';
import { SettingsService } from './settings.service.js';
@Controller('settings')
@RequirePermission('settings.manage')
export class SettingsController{
  constructor(private readonly settings:SettingsService){}
  @Get() @Header('Cache-Control','no-store, private')
  async list(@CurrentStaff() a:StaffPrincipal){return success(await this.settings.list(a))}
  @Patch(':key') @Header('Cache-Control','no-store, private')
  async update(@CurrentStaff() a:StaffPrincipal,@Param('key') key:string,@Body() dto:UpdateSettingDto){return success(await this.settings.update(a,key,dto),'تم حفظ الإعداد.')}
}
