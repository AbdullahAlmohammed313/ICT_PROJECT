import { Public } from '../../common/auth/access.decorators.js';
import { Controller, Get, Header, ServiceUnavailableException } from '@nestjs/common';
import { success } from '../../common/http/api-response.js';
import { DatabaseService } from '../../database/database.service.js';

@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly database: DatabaseService) {}

  @Get('live')
  @Header('Cache-Control', 'no-store')
  live() { return success({ status: 'ok' as const }, 'الخدمة تعمل بشكل طبيعي.'); }

  @Get('ready')
  @Header('Cache-Control', 'no-store')
  async ready() {
    try { await this.database.ping(); }
    catch { throw new ServiceUnavailableException(); }
    return success({ status: 'ok' as const }, 'الخدمة تعمل بشكل طبيعي.');
  }
}
