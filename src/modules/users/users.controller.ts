import { Body,Controller,Get,Param,ParseUUIDPipe,Patch,Post,Query,HttpCode } from '@nestjs/common';
import { CurrentStaff,RequirePermission } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { UserQueryDto } from './dto/user-query.dto.js';
import { success } from '../../common/http/api-response.js';
import { UsersService } from './users.service.js';
import { CreateUserDto,UpdateUserDto,ResetPasswordDto } from './dto/user.dto.js';
@Controller('users')
@RequirePermission('user.manage')
export class UsersController {
  constructor(private readonly service:UsersService){}
  @Get() list(@CurrentStaff() a:StaffPrincipal,@Query() q:UserQueryDto){return this.service.list(a,q)}
  @Get(':id') async get(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.service.get(a,id))}
  @Post() async create(@CurrentStaff() a:StaffPrincipal,@Body() dto:CreateUserDto){return success(await this.service.create(a,dto),'تم إنشاء حساب الموظف.')}
  @Patch(':id') async update(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:UpdateUserDto){return success(await this.service.update(a,id,dto),'تم تحديث حساب الموظف.')}
  @Post(':id/reset-password') @HttpCode(200)
  async reset(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:ResetPasswordDto){return success(await this.service.resetPassword(a,id,dto.password),'تم تعيين كلمة المرور وإبطال الجلسات السابقة.')}
}
