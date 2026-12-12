import { Controller,Get,Header,HttpCode,Param,ParseUUIDPipe,Post,Query } from '@nestjs/common';
import { CurrentStaff,SessionOnly } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { success } from '../../common/http/api-response.js';
import { NotificationQueryDto } from './dto/notification-query.dto.js';
import { NotificationsService } from './notifications.service.js';
@Controller('notifications')
@SessionOnly()
export class NotificationsController{
  constructor(private readonly notifications:NotificationsService){}
  @Get() @Header('Cache-Control','no-store, private')
  list(@CurrentStaff() a:StaffPrincipal,@Query() q:NotificationQueryDto){return this.notifications.list(a,q)}
  @Get('unread-count') @Header('Cache-Control','no-store, private')
  async unreadCount(@CurrentStaff() a:StaffPrincipal){return success(await this.notifications.unreadCount(a))}
  @Post('read-all') @HttpCode(200) @Header('Cache-Control','no-store, private')
  async markAllRead(@CurrentStaff() a:StaffPrincipal){return success(await this.notifications.markAllRead(a),'تم تحديد الإشعارات كمقروءة.')}
  @Post(':id/read') @HttpCode(200) @Header('Cache-Control','no-store, private')
  async markRead(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.notifications.markRead(a,id),'تم تحديد الإشعار كمقروء.')}
}
