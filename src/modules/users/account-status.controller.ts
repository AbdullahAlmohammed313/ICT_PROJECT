import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { RequirePermission, CurrentStaff } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { success } from '../../common/http/api-response.js';
import { AccountStatusService } from './account-status.service.js';
import { DisableUserDto } from './dto/disable-user.dto.js';
@Controller('users')
@RequirePermission('user.manage')
export class AccountStatusController {
  constructor(private readonly service: AccountStatusService) {}
  @Post(':id/disable') @HttpCode(200)
  async disable(@Param('id',ParseUUIDPipe) id:string,@Body() dto:DisableUserDto,@CurrentStaff() actor:StaffPrincipal){
    return success(await this.service.setDisabled(actor,id,true,dto.reason),'تم تعطيل الحساب وإبطال جلساته.');
  }
  @Post(':id/reactivate') @HttpCode(200)
  async reactivate(@Param('id',ParseUUIDPipe) id:string,@CurrentStaff() actor:StaffPrincipal){
    return success(await this.service.setDisabled(actor,id,false),'تم تفعيل الحساب بنجاح.');
  }
}
