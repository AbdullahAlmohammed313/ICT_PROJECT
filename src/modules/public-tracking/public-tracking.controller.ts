import { Body,Controller,Header,HttpCode,Post,Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../../common/auth/access.decorators.js';
import { success } from '../../common/http/api-response.js';
import { TrackingDto } from './dto/tracking.dto.js';
import { PublicRateLimitService } from './public-rate-limit.service.js';
import { PublicTrackingService } from './public-tracking.service.js';
@Controller('public')
export class PublicTrackingController{
  constructor(private readonly service:PublicTrackingService,private readonly limit:PublicRateLimitService){}
  @Public() @Post('tracking') @HttpCode(200)
  @Header('Cache-Control','no-store, private') @Header('Referrer-Policy','no-referrer')
  async track(@Req() req:Request,@Body() dto:TrackingDto){
    this.limit.check(req.ip??req.socket.remoteAddress??'unknown');
    return success(await this.service.track(dto.token),'تم جلب حالة المعاملة.');
  }
}
