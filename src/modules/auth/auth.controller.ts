import { Body, Controller, Get, Header, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public, SessionOnly, CurrentStaff } from '../../common/auth/access.decorators.js';
import type { StaffSession } from '../../common/auth/principal.js';
import { success } from '../../common/http/api-response.js';
import { StaffAuthService } from './auth.service.js';
import { LoginDto } from './dto/login.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';

@Controller('auth')
export class StaffAuthController {
  constructor(private readonly auth: StaffAuthService) {}
  @Header('Cache-Control','no-store')
  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto,@Req() req: Request,@Res({passthrough:true}) res: Response) {
    return success(await this.auth.login(dto,req,res),'تم تسجيل الدخول بنجاح.');
  }
  @Header('Cache-Control','no-store')
  @SessionOnly()
  @Get('me')
  me(@CurrentStaff() staff: StaffSession) { return success(staff,'تم جلب بيانات الجلسة بنجاح.'); }
  @Header('Cache-Control','no-store')
  @SessionOnly()
  @Post('refresh')
  @HttpCode(200)
  refresh(@CurrentStaff() staff: StaffSession) { return success(staff,'تم التحقق من الجلسة وتجديدها عند الحاجة.'); }
  @Header('Cache-Control','no-store')
  @SessionOnly()
  @Get('profile')
  async profile(@CurrentStaff() staff: StaffSession){return success(await this.auth.profile(staff));}
  @Header('Cache-Control','no-store')
  @SessionOnly()
  @Post('change-password')
  @HttpCode(200)
  async changePassword(@CurrentStaff() staff:StaffSession,@Body() dto:ChangePasswordDto,@Req() req:Request,@Res({passthrough:true}) res:Response){
    return success(await this.auth.changePassword(staff,dto,req,res),'تم تغيير كلمة المرور. يرجى تسجيل الدخول مجدداً.');
  }
  @Header('Cache-Control','no-store')
  @SessionOnly()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request,@Res({passthrough:true}) res: Response,@CurrentStaff() staff: StaffSession): Promise<void> {
    await this.auth.logout(req,res,staff.id);
  }
}
